/**
 * P7a — o reconciliar de alertas não estoura a URL do PostgREST.
 *
 * Medido em produção em 18/12/2026: 24 erros `[alertas.reconciliar] leitura das
 * resolvidas falhou` com `URI too long` (414/PGRST103), a cada ~10 min em uma
 * org. O sítio era `.in("chave", chaves)` com todas as chaves candidatas e
 * `.in("id", ids)` em `resolverTudo`, sem fatias.
 *
 * O que este teste trava:
 *  - 350 chaves → 4 consultas de resolvidas com fatias [100, 100, 100, 50],
 *    cada uma com organização, `neq status aberto`, ordem `updated_at desc` e
 *    `limit` da fatia; a primeira ocorrência (mais recente) de cada chave vence;
 *  - 350 ids a resolver → 4 updates com `eq(organization_id)` e
 *    `eq(status, "aberto")`, contando os resolvidos por fatia;
 *  - falha de uma fatia é logada com a causa original (ex.: "URI too long") e
 *    não apaga os resultados das outras fatias.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const loggerMock = vi.hoisted(() => ({
  error: vi.fn(),
  warn: vi.fn(),
  info: vi.fn(),
  debug: vi.fn(),
}));

vi.mock("@/lib/logger", () => ({ logger: loggerMock }));

import {
  reconciliarAlertas,
  type AlertaParaSubir,
} from "@/lib/alertas/reconciliar";

const ORG = "org-1";

interface Linha {
  id: string;
  organization_id: string;
  chave: string;
  origem_tipo: string;
  status: string;
  titulo?: string;
  repeticoes?: number;
  reaberturas?: number;
  updated_at: string;
  [k: string]: unknown;
}

interface ConsultaSelect {
  eqs: Record<string, unknown>;
  neq: Record<string, unknown>;
  inInfo: { coluna: string; valores: string[] } | null;
  order: { coluna: string; ascending: boolean } | null;
  limit: number | undefined;
}

interface UpdateRegistro {
  payload: Record<string, unknown>;
  eqs: Record<string, unknown>;
  inInfo: { coluna: string; valores: string[] } | null;
}

function alerta(over: Partial<Linha> & { id: string; chave: string }): Linha {
  return {
    organization_id: ORG,
    origem_tipo: "nf_pendente",
    status: "aberto",
    titulo: "t",
    repeticoes: 1,
    reaberturas: 0,
    updated_at: "2026-12-18T00:00:00Z",
    ...over,
  };
}

function candidata(chave: string): AlertaParaSubir {
  return {
    chave,
    origemTipo: "nf_pendente",
    titulo: "t",
  } as AlertaParaSubir;
}

function criarAdmin(opcoes: {
  abertos?: Linha[];
  resolvidas?: Linha[];
  falharLeituraResolvidas?: (fatia: string[]) => boolean;
  falharUpdateIds?: (fatia: string[]) => boolean;
}) {
  const selects: ConsultaSelect[] = [];
  const updates: UpdateRegistro[] = [];
  const inserts: Record<string, unknown>[] = [];

  function from(_tabela: string) {
    let tipo: "select" | "update" | "insert" | null = null;
    let payload: Record<string, unknown> = {};
    const eqs: Record<string, unknown> = {};
    const neq: Record<string, unknown> = {};
    let inInfo: { coluna: string; valores: string[] } | null = null;
    let order: { coluna: string; ascending: boolean } | null = null;
    let limit: number | undefined;

    const executarSelect = () => {
      const registro: ConsultaSelect = {
        eqs: { ...eqs },
        neq: { ...neq },
        inInfo,
        order,
        limit,
      };
      selects.push(registro);
      if (!inInfo) return { data: [], error: null };

      if (inInfo.coluna === "origem_tipo") {
        let dados = [...(opcoes.abertos ?? [])];
        dados = dados.filter((l) =>
          Object.entries(eqs).every(
            ([c, v]) => (l as unknown as Record<string, unknown>)[c] === v,
          ),
        );
        dados = dados.filter((l) => inInfo!.valores.includes(String(l.origem_tipo)));
        return { data: dados, error: null };
      }

      if (inInfo.coluna === "chave") {
        if (opcoes.falharLeituraResolvidas?.(inInfo.valores)) {
          return { data: null, error: { message: "URI too long" } };
        }
        let dados = [...(opcoes.resolvidas ?? [])];
        dados = dados.filter((l) =>
          Object.entries(eqs).every(
            ([c, v]) => (l as unknown as Record<string, unknown>)[c] === v,
          ),
        );
        dados = dados.filter((l) =>
          Object.entries(neq).every(
            ([c, v]) => (l as unknown as Record<string, unknown>)[c] !== v,
          ),
        );
        dados = dados.filter((l) => inInfo!.valores.includes(l.chave));
        dados.sort((a, b) => b.updated_at.localeCompare(a.updated_at));
        if (limit !== undefined) dados = dados.slice(0, limit);
        return { data: dados, error: null };
      }

      return { data: [], error: null };
    };

    const q: Record<string, unknown> = {};
    q.select = () => {
      tipo = "select";
      return q;
    };
    q.update = (valores: Record<string, unknown>) => {
      tipo = "update";
      payload = valores;
      return q;
    };
    q.insert = (valores: Record<string, unknown>) => {
      inserts.push(valores);
      return Promise.resolve({ data: [valores], error: null });
    };
    q.eq = (coluna: string, valor: unknown) => {
      eqs[coluna] = valor;
      return q;
    };
    q.neq = (coluna: string, valor: unknown) => {
      neq[coluna] = valor;
      return q;
    };
    q.in = (coluna: string, valores: string[]) => {
      inInfo = { coluna, valores: [...valores] };
      return q;
    };
    q.order = (coluna: string, opts?: { ascending?: boolean }) => {
      order = { coluna, ascending: opts?.ascending !== false };
      return q;
    };
    q.limit = (n: number) => {
      limit = n;
      return q;
    };
    q.then = (onOk: unknown, onErr: unknown) => {
      if (tipo === "select") {
        return Promise.resolve(executarSelect()).then(onOk as never, onErr as never);
      }
      if (tipo === "update") {
        const registro: UpdateRegistro = {
          payload,
          eqs: { ...eqs },
          inInfo,
        };
        updates.push(registro);
        const falha = inInfo
          ? (opcoes.falharUpdateIds?.(inInfo.valores) ?? false)
          : false;
        return Promise.resolve({
          data: null,
          error: falha ? { message: "URI too long" } : null,
        }).then(onOk as never, onErr as never);
      }
      return Promise.resolve({ data: null, error: null }).then(
        onOk as never,
        onErr as never,
      );
    };
    return q;
  }

  return {
    admin: { from } as never,
    selects,
    updates,
    inserts,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("P7a — leitura das resolvidas em fatias de 100", () => {
  it("350 chaves → 4 consultas [100,100,100,50], mapa pela primeira ocorrência e sem duplicar", async () => {
    const chaves = Array.from({ length: 350 }, (_, i) => `k-${String(i).padStart(3, "0")}`);
    const resolvidas: Linha[] = [
      // Duas linhas para k-000: a mais recente (updated_at maior) vence.
      alerta({
        id: "res-k-000-antigo",
        chave: "k-000",
        status: "resolvido",
        updated_at: "2026-12-01T00:00:00Z",
        reaberturas: 1,
      }),
      alerta({
        id: "res-k-000-novo",
        chave: "k-000",
        status: "resolvido",
        updated_at: "2026-12-02T00:00:00Z",
        reaberturas: 2,
      }),
      alerta({
        id: "res-k-100",
        chave: "k-100",
        status: "resolvido",
        updated_at: "2026-12-03T00:00:00Z",
        reaberturas: 4,
      }),
      alerta({
        id: "res-k-349",
        chave: "k-349",
        status: "resolvido",
        updated_at: "2026-12-04T00:00:00Z",
        reaberturas: 0,
      }),
    ];
    const db = criarAdmin({ abertos: [], resolvidas });
    const r = await reconciliarAlertas(db.admin, ORG, chaves.map(candidata));

    const leiturasResolvidas = db.selects.filter((s) => s.inInfo?.coluna === "chave");
    expect(leiturasResolvidas).toHaveLength(4);
    expect(leiturasResolvidas.map((s) => s.inInfo!.valores.length)).toEqual([100, 100, 100, 50]);

    for (const s of leiturasResolvidas) {
      expect(s.eqs).toMatchObject({ organization_id: ORG });
      expect(s.neq).toMatchObject({ status: "aberto" });
      expect(s.order).toEqual({ coluna: "updated_at", ascending: false });
      expect(s.limit).toBe(s.inInfo!.valores.length);
    }

    // Só as 3 chaves com linha resolvida reabrem; as outras 347 inserem.
    const reaberturas = db.updates.filter((u) => u.payload.status === "aberto");
    expect(reaberturas).toHaveLength(3);
    const porId = new Map(reaberturas.map((u) => [u.eqs.id, u.payload]));
    expect(porId.get("res-k-000-novo")?.reaberturas).toBe(3);
    expect(porId.has("res-k-000-antigo")).toBe(false);
    expect(porId.get("res-k-100")?.reaberturas).toBe(5);
    expect(porId.get("res-k-349")?.reaberturas).toBe(1);
    expect(db.inserts).toHaveLength(347);
    expect(db.inserts.some((i) => i.chave === "k-000")).toBe(false);
    expect(r.atualizados).toBe(3);
    expect(loggerMock.error).not.toHaveBeenCalled();
  });

  it("falha em uma fatia é logada com a causa original e não apaga os resultados das outras", async () => {
    const chaves = Array.from({ length: 350 }, (_, i) => `k-${String(i).padStart(3, "0")}`);
    const resolvidas: Linha[] = [
      alerta({ id: "res-k-000", chave: "k-000", status: "resolvido" }),
      alerta({ id: "res-k-100", chave: "k-100", status: "resolvido" }),
      alerta({ id: "res-k-200", chave: "k-200", status: "resolvido" }),
      alerta({ id: "res-k-349", chave: "k-349", status: "resolvido" }),
    ];
    const db = criarAdmin({
      abertos: [],
      resolvidas,
      falharLeituraResolvidas: (fatia) => fatia.includes("k-100"),
    });
    const r = await reconciliarAlertas(db.admin, ORG, chaves.map(candidata));

    expect(loggerMock.error).toHaveBeenCalledTimes(1);
    expect(loggerMock.error).toHaveBeenCalledWith(
      "[alertas.reconciliar] leitura das resolvidas falhou",
      expect.objectContaining({
        error: "URI too long",
        organizationId: ORG,
        fatias_com_falha: 1,
      }),
    );
    const reaberturas = db.updates.filter((u) => u.payload.status === "aberto");
    const idsReabertos = reaberturas.map((u) => u.eqs.id).sort();
    expect(idsReabertos).toEqual(["res-k-000", "res-k-200", "res-k-349"]);
    // A chave da fatia que falhou não é tratada como resolvida: nasce alerta
    // novo em vez de reabrir a linha que não foi lida.
    expect(db.inserts.some((i) => i.chave === "k-100")).toBe(true);
    expect(r.atualizados).toBe(3);
  });
});

describe("P7a — resolver em fatias de 100", () => {
  it("350 ids → 4 updates [100,100,100,50], com organization_id e status aberto", async () => {
    const abertos: Linha[] = [
      alerta({ id: "live-1", chave: "k-live" }),
      ...Array.from({ length: 350 }, (_, i) =>
        alerta({ id: `stale-${String(i).padStart(3, "0")}`, chave: `stale-${String(i).padStart(3, "0")}` }),
      ),
    ];
    const db = criarAdmin({ abertos, resolvidas: [] });
    const r = await reconciliarAlertas(db.admin, ORG, [candidata("k-live")]);

    const updatesDeResolucao = db.updates.filter((u) => u.payload.status === "resolvido");
    expect(updatesDeResolucao).toHaveLength(4);
    expect(updatesDeResolucao.map((u) => u.inInfo?.valores.length)).toEqual([100, 100, 100, 50]);
    for (const u of updatesDeResolucao) {
      expect(u.inInfo?.coluna).toBe("id");
      expect(u.eqs).toMatchObject({ organization_id: ORG, status: "aberto" });
      expect(u.payload).toMatchObject({
        status: "resolvido",
        motivo_resolucao: "nao-confirmado",
        resolvido_em: expect.any(String),
        updated_at: expect.any(String),
      });
    }
    expect(r.resolvidos).toBe(350);
    expect(loggerMock.error).not.toHaveBeenCalled();
  });

  it("erro em uma fatia de update é logado e conta só os resolvidos das outras fatias", async () => {
    const abertos: Linha[] = [
      alerta({ id: "live-1", chave: "k-live" }),
      ...Array.from({ length: 350 }, (_, i) =>
        alerta({ id: `stale-${String(i).padStart(3, "0")}`, chave: `stale-${String(i).padStart(3, "0")}` }),
      ),
    ];
    const db = criarAdmin({
      abertos,
      resolvidas: [],
      falharUpdateIds: (fatia) => fatia.includes("stale-100"),
    });
    const r = await reconciliarAlertas(db.admin, ORG, [candidata("k-live")]);

    expect(r.resolvidos).toBe(250);
    expect(loggerMock.error).toHaveBeenCalledWith(
      "[alertas.resolver] update falhou",
      expect.objectContaining({
        error: "URI too long",
        organizationId: ORG,
        fatias_com_falha: 1,
      }),
    );
    const updatesDeResolucao = db.updates.filter((u) => u.payload.status === "resolvido");
    expect(updatesDeResolucao).toHaveLength(4);
    expect(
      updatesDeResolucao.every((u) =>
        u.eqs.status === "aberto" && u.eqs.organization_id === ORG,
      ),
    ).toBe(true);
  });
});
