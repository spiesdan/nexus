/**
 * `GET /api/v1/products?busca=` — O CATÁLOGO MAIOR QUE O CORTE DE 1.000 LINHAS.
 *
 * O defeito medido em 18/12/2026 na v5.3.0: 1.132 produtos ativos, os três
 * VERDINHA nas posições 1.128–1.130, e o PostgREST cortando toda leitura em
 * `PGRST_DB_MAX_ROWS=1000`. A rota pedia `.limit(2000)` do catálogo inteiro e
 * filtrava por palavra-chave em memória — o corte acontecia ANTES do filtro, e
 * `busca=verdinha` devolvia 0 itens.
 *
 * Aqui o dublê imita o PostgREST de verdade: aplica `.or(...)` com `ilike`
 * (incluindo `%` e `_`), ordena, corta em 1.000 linhas e só então devolve. O
 * teste abaixo falha se a rota voltar a pedir o pool inteiro sem filtrar no
 * banco: os 1.050 produtos "AAA..." enchem o corte e os VERDINHA somem.
 */
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { fail } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { ROLE_RANK, type AuthUser, type Role } from "@/lib/auth/types";
import { createClient } from "@/lib/supabase/server";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));

const ORG = "11111111-1111-4111-8111-111111111111";
const OUTRA_ORG = "22222222-2222-4222-8222-222222222222";
const TETO_DO_POSTGREST = 1000;

interface Linha {
  id: string;
  organization_id: string;
  codigo: string;
  nome: string;
  marca: string | null;
  categoria: string | null;
  ativo: boolean;
  preco_cents: number;
}

const FILLERS: Linha[] = Array.from({ length: 1050 }, (_, i) => ({
  id: `f-${i}`,
  organization_id: ORG,
  codigo: `A-${String(i).padStart(4, "0")}`,
  nome: `AAA PRODUTO ${String(i).padStart(4, "0")} 500ML`,
  marca: "MARCA",
  categoria: "GERAL",
  ativo: true,
  preco_cents: 1000 + i,
}));

// Os três VERDINHA reais (códigos 720, 721, 463), depois do corte alfabético.
const VERDINHAS: Linha[] = [
  {
    id: "v-720",
    organization_id: ORG,
    codigo: "720",
    nome: "VERDINHA 2,6KG",
    marca: null,
    categoria: "LAVANDERIA",
    ativo: true,
    preco_cents: 8000,
  },
  {
    id: "v-721",
    organization_id: ORG,
    codigo: "721",
    nome: "VERDINHA 750G",
    marca: null,
    categoria: "LAVANDERIA",
    ativo: true,
    preco_cents: 3000,
  },
  {
    id: "v-463",
    organization_id: ORG,
    codigo: "463",
    nome: "VERDINHA 750G REFIL",
    marca: null,
    categoria: "LAVANDERIA",
    ativo: true,
    preco_cents: 3500,
  },
];

function likeParaRegex(padrao: string): RegExp {
  let corpo = "";
  for (const ch of padrao) {
    if (ch === "%") corpo += ".*";
    else if (ch === "_") corpo += ".";
    else corpo += ch.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }
  return new RegExp(`^${corpo}$`, "i");
}

type Condicao = { campo: string; regex: RegExp };

function parseOr(expr: string): Condicao[] {
  return expr.split(",").map((item) => {
    const partes = item.split(".");
    const campo = partes[0] ?? "";
    const operador = partes[1] ?? "";
    const padrao = partes.slice(2).join(".");
    if (operador !== "ilike") throw new Error(`operador inesperado no or(): ${operador}`);
    return { campo, regex: likeParaRegex(padrao) };
  });
}

function bancoDosProdutos(linhas: Linha[]) {
  const filtrosOr: string[] = [];
  const limites: number[] = [];
  const chamadasExatas: Record<string, unknown>[] = [];

  function executarListagem(
    filtrosEq: Record<string, unknown>,
    orExpr: string | null,
    ordens: { coluna: string; ascending: boolean }[],
    limite: number,
  ) {
    let saida = linhas.filter((l) => {
      const okEq = Object.entries(filtrosEq).every(
        ([col, v]) => (l as unknown as Record<string, unknown>)[col] === v,
      );
      if (!okEq) return false;
      if (orExpr === null) return true;
      const condicoes = parseOr(orExpr);
      return condicoes.some((c) => {
        const valor = (l as unknown as Record<string, unknown>)[c.campo];
        return typeof valor === "string" && c.regex.test(valor);
      });
    });
    saida = [...saida].sort((a, b) => {
      for (const { coluna, ascending } of ordens) {
        const va = (a as unknown as Record<string, unknown>)[coluna];
        const vb = (b as unknown as Record<string, unknown>)[coluna];
        let cmp: number;
        if (typeof va === "boolean" && typeof vb === "boolean") {
          cmp = Number(va) - Number(vb);
        } else if (typeof va === "string" && typeof vb === "string") {
          cmp = va.localeCompare(vb, "pt-BR");
        } else {
          cmp = Number(va ?? 0) - Number(vb ?? 0);
        }
        if (cmp !== 0) return ascending ? cmp : -cmp;
      }
      return 0;
    });
    return saida.slice(0, Math.min(limite, TETO_DO_POSTGREST));
  }

  function cadeia() {
    const filtrosEq: Record<string, unknown> = {};
    let orExpr: string | null = null;
    const ordens: { coluna: string; ascending: boolean }[] = [];
    const q: Record<string, unknown> = {};
    q.select = () => q;
    q.eq = (col: string, valor: unknown) => {
      filtrosEq[col] = valor;
      return q;
    };
    q.or = (expr: string) => {
      filtrosOr.push(expr);
      orExpr = expr;
      return q;
    };
    q.order = (coluna: string, opts?: { ascending?: boolean }) => {
      ordens.push({ coluna, ascending: opts?.ascending !== false });
      return q;
    };
    q.limit = (n: number) => {
      limites.push(n);
      return Promise.resolve({
        data: executarListagem(filtrosEq, orExpr, ordens, n),
        error: null,
      });
    };
    q.maybeSingle = () => {
      chamadasExatas.push({ ...filtrosEq });
      const achado = linhas.find((l) =>
        Object.entries(filtrosEq).every(
          ([col, v]) => (l as unknown as Record<string, unknown>)[col] === v,
        ),
      );
      return Promise.resolve({ data: achado ?? null, error: null });
    };
    return q;
  }

  vi.mocked(createClient).mockResolvedValue({
    from: () => cadeia(),
  } as never);

  return { filtrosOr, limites, chamadasExatas };
}

function sessao() {
  const user = { id: "user-1" } as AuthUser;
  vi.mocked(requireRole).mockImplementation(async (min: Role) =>
    ROLE_RANK["viewer" as Role] >= ROLE_RANK[min]
      ? { ok: true, user, org: { orgId: ORG, name: "Org", role: "viewer" as Role } }
      : { ok: false, response: fail("forbidden_role", "x", 403, {}) },
  );
}

async function buscar(termo: string, limite = 12): Promise<Linha[]> {
  const { GET } = await import("@/app/api/v1/products/route");
  const req = new NextRequest(
    `http://x/api/v1/products?busca=${encodeURIComponent(termo)}&limite=${limite}`,
  );
  const res = await GET(req);
  expect(res.status).toBe(200);
  return ((await res.json()) as { data: Linha[] }).data;
}

beforeEach(() => {
  vi.clearAllMocks();
  sessao();
});

describe("GET /api/v1/products — busca com catálogo maior que o corte de 1.000", () => {
  it("'verdinha' acha os três VERDINHA além do corte, porque o filtro vai ao banco", async () => {
    const db = bancoDosProdutos([...FILLERS, ...VERDINHAS]);
    const r = await buscar("verdinha", 12);
    expect(r.map((p) => p.codigo).sort()).toEqual(["463", "720", "721"]);
    // O filtro de palavra-chave foi enviado ao banco (não é pool de 2.000).
    expect(db.filtrosOr).toHaveLength(1);
    expect(db.filtrosOr[0]).toContain("nome.ilike.%");
    expect(db.filtrosOr[0]).toContain("marca.ilike.%");
    expect(db.filtrosOr[0]).toContain("categoria.ilike.%");
    // O limite do seletor (12) não é o limite do pool: a leitura pede 2.000
    // linhas FILTRADAS e só depois o ranking corta.
    expect(db.limites).toContain(2000);
  });

  it("o limite pedido é aplicado DEPOIS do ranking", async () => {
    bancoDosProdutos([...FILLERS, ...VERDINHAS]);
    const r = await buscar("verdinha", 2);
    expect(r).toHaveLength(2);
    expect(r.every((p) => ["463", "720", "721"].includes(p.codigo))).toBe(true);
  });

  it("caixa, acento na consulta e ordem dos tokens não mudam os achados", async () => {
    bancoDosProdutos([...FILLERS, ...VERDINHAS]);
    const base = (await buscar("verdinha")).map((p) => p.codigo).sort();
    for (const termo of ["VERDINHA", "Verdinha", "verdínha"]) {
      const codigos = (await buscar(termo)).map((p) => p.codigo).sort();
      expect(codigos, `termo: ${termo}`).toEqual(base);
    }
    const a = (await buscar("verdinha 2,6kg")).map((p) => p.codigo);
    const b = (await buscar("2,6kg verdinha")).map((p) => p.codigo);
    expect(a).toEqual(b);
    expect(a).toContain("720");
    expect(a).not.toContain("721");
    const c = (await buscar("750g verdinha")).map((p) => p.codigo).sort();
    const d = (await buscar("verdinha 750g")).map((p) => p.codigo).sort();
    expect(c).toEqual(d);
    expect(c).toEqual(["463", "721"]);
  });

  it("caixa/acento no PRODUTO gravado também casa (PEÇA/ÁGUA acima do corte)", async () => {
    bancoDosProdutos([
      ...FILLERS,
      {
        id: "p-peca",
        organization_id: ORG,
        codigo: "999",
        nome: "PEÇA ESPECIAL 500ML",
        marca: null,
        categoria: "GERAL",
        ativo: true,
        preco_cents: 2500,
      },
      {
        id: "p-agua",
        organization_id: ORG,
        codigo: "998",
        nome: "ÁGUA SANITÁRIA 2L",
        marca: null,
        categoria: "GERAL",
        ativo: true,
        preco_cents: 1500,
      },
    ]);
    expect((await buscar("peca")).map((p) => p.id)).toContain("p-peca");
    expect((await buscar("água")).map((p) => p.id)).toContain("p-agua");
  });

  it("código exato/EAN além do corte vem no topo, sem duplicar, e não depende do pool", async () => {
    const ean = "7891234567895";
    const db = bancoDosProdutos([
      ...FILLERS,
      ...VERDINHAS,
      {
        id: "p-ean",
        organization_id: ORG,
        codigo: ean,
        nome: "Zzz produto bipado fora do corte",
        marca: "Marca X",
        categoria: "GERAL",
        ativo: true,
        preco_cents: 9999,
      },
      // Competidor com o mesmo número no nome: sem a faixa 0 (código exato)
      // ele ordena antes pelo nome e o EAN deixa de vir no topo.
      {
        id: "p-concorrente",
        organization_id: ORG,
        codigo: "X-720",
        nome: "AAA fita 720MM",
        marca: null,
        categoria: "GERAL",
        ativo: true,
        preco_cents: 1000,
      },
    ]);
    const rEan = await buscar(ean, 5);
    expect(rEan[0]?.id).toBe("p-ean");
    expect(rEan.filter((p) => p.id === "p-ean")).toHaveLength(1);
    // A leitura exata por chave é separada e filtra pela organização.
    expect(db.chamadasExatas[0]).toMatchObject({ organization_id: ORG, codigo: ean });
    // O filtro de texto do pool não inclui codigo para consulta numérica comum;
    // é a leitura exata separada que garante o EAN mesmo se o pool não casar.
    expect(db.filtrosOr[0]).not.toContain("codigo.ilike");

    const rCodigo = await buscar("720", 5);
    expect(rCodigo[0]?.codigo).toBe("720");
    expect(rCodigo.filter((p) => p.codigo === "720")).toHaveLength(1);
  });

  it("não vaza produto de outra organização pelo filtro no banco", async () => {
    bancoDosProdutos([
      ...FILLERS,
      ...VERDINHAS,
      {
        id: "v-outra-org",
        organization_id: OUTRA_ORG,
        codigo: "900",
        nome: "VERDINHA DE OUTRA ORG",
        marca: null,
        categoria: "LAVANDERIA",
        ativo: true,
        preco_cents: 1000,
      },
    ]);
    const r = await buscar("verdinha", 50);
    expect(r.every((p) => p.organization_id === ORG)).toBe(true);
    expect(r.some((p) => p.id === "v-outra-org")).toBe(false);
  });
});
