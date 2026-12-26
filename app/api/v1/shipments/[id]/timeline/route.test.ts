/**
 * GET /api/v1/shipments/[id]/timeline — B1-2/F1 + C4/C7.
 *
 * Mede: viewer da org lê; carga de outra org → 404 sem dados nem chamada à
 * função; função NULL → 404; nenhuma tabela sem `organization_id`; event_log
 * filtrado por destinos da carga; sem escrita/service role; validação 422;
 * limite clampado antes da RPC; `fontes`/`ordem`/`limite` refletem no payload
 * e no `meta.tem_mais`.
 */
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { requireRole } from "@/lib/auth/require-role";
import { createClient } from "@/lib/supabase/server";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));

const ORG = "22222222-2222-4222-8222-222222222222";
const CARGA = "11111111-1111-4111-8111-111111111111";
const ITEM = "33333333-3333-4333-8333-333333333333";
const DEST = "44444444-4444-4444-8444-444444444444";
const PROVA = "55555555-5555-4555-8555-555555555555";
const FECH = "66666666-6666-4666-8666-666666666666";
const AVISO = "77777777-7777-4777-8777-777777777777";
const USER = "88888888-8888-4888-8888-888888888888";
const EVLOG = "99999999-9999-4999-8999-999999999999";

type Chamada = { tabela: string; metodo: string; args: unknown[] };

const CARGA_ROW = {
  id: CARGA,
  numero: 123,
  status: "em_rota",
  created_at: "2026-12-25T10:00:00.000Z",
  created_by: USER,
  started_at: "2026-12-25T11:00:00.000Z",
  started_by: USER,
  finished_at: null,
  rota_versao: 3,
  rota_versao_confirmada: 3,
  rota_confirmada_em: "2026-12-25T11:02:00.000Z",
};

const AUDITORIA = {
  eventos: [
    {
      id: "audit:c1",
      em: "2026-12-25T10:00:01.000Z",
      tipo: "shipment.created",
      fonte: "auditoria",
      ator: { user_id: USER, nome: "João" },
      resource: { tipo: "shipments", id: CARGA },
      local: null,
      evidencia: null,
      detalhes: { status: "montando", numero: 123 },
    },
    {
      id: "audit:g1",
      em: "2026-12-25T10:05:00.000Z",
      tipo: "shipment.google_check.registrado",
      fonte: "auditoria",
      ator: { user_id: USER, nome: "João" },
      resource: { tipo: "shipment_destination_google_checks", id: "check-1" },
      local: null,
      evidencia: null,
      detalhes: { status_antes: "pendente", status_depois: "confirmado", destination_id: DEST },
    },
  ],
  total: 2,
  primeiro_em: "2026-12-25T10:00:01.000Z",
};

interface CoberturaResposta {
  origens: string[];
  auditoria_disponivel: boolean;
  primeiro_evento_em: string | null;
  limitacoes: string[];
  truncada: boolean;
}

interface EventoResposta {
  id: string;
  em: string;
  tipo: string;
  fonte: string;
  resource: { tipo: string | null; id: string | null };
  detalhes: Record<string, unknown>;
}

function fake({
  carga = CARGA_ROW as Record<string, unknown> | null,
  erroCarga = null as unknown,
  porTabela = {} as Record<string, unknown>,
  rpc = { data: AUDITORIA as unknown, error: null as unknown },
} = {}) {
  const chamadas: Chamada[] = [];
  const cliente = {
    rpc(nome: string, args: unknown) {
      chamadas.push({ tabela: "rpc", metodo: nome, args: [args] });
      return Promise.resolve(rpc);
    },
    from(tabela: string) {
      const q: Record<string, unknown> = {};
      for (const metodo of ["select", "eq", "in", "order"]) {
        q[metodo] = (...args: unknown[]) => {
          chamadas.push({ tabela, metodo, args });
          return q;
        };
      }
      q.maybeSingle = () => {
        chamadas.push({ tabela, metodo: "maybeSingle", args: [] });
        return Promise.resolve({ data: tabela === "shipments" ? carga : null, error: erroCarga });
      };
      q.then = (resolve: (v: unknown) => unknown, reject?: (e: unknown) => unknown) => {
        const dados = (porTabela as Record<string, unknown>)[tabela] ?? [];
        return Promise.resolve({ data: dados, error: null }).then(resolve, reject);
      };
      return q;
    },
  };
  return { cliente, chamadas };
}

function tabelasPadrao() {
  return {
    shipment_orders: [
      {
        id: ITEM,
        order_id: "order-1",
        status: "na_carga",
        separado_em: "2026-12-25T10:10:00.000Z",
        separado_por: USER,
        entregue_em: null,
        entregue_lat: null,
        entregue_lng: null,
        motivo: null,
        destination_id: DEST,
      },
    ],
    shipment_proofs: [
      {
        id: PROVA,
        order_id: "order-1",
        created_at: "2026-12-25T12:00:00.000Z",
        created_by: USER,
      },
    ],
    shipment_closings: [
      {
        id: FECH,
        conferido_em: "2026-12-25T13:00:00.000Z",
        updated_at: "2026-12-25T13:00:00.000Z",
        conferente_user_id: USER,
      },
    ],
    shipment_notices: [
      {
        id: AVISO,
        order_id: "order-1",
        status: "enviado",
        sent_at: "2026-12-25T11:05:00.000Z",
      },
    ],
    shipment_destinations: [
      {
        id: DEST,
        entrada_confirmada_em: "2026-12-25T11:58:00.000Z",
        entrada_confirmada_por: USER,
      },
    ],
    event_log: [
      {
        id: EVLOG,
        created_at: "2026-12-25T10:30:00.000Z",
        event_type: "shipment.geocode_requested",
        entity_kind: "shipment_destination",
        entity_id: DEST,
        payload: { destination_id: DEST },
      },
    ],
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(requireRole).mockResolvedValue({
    ok: true,
    user: { id: "u1" },
    org: { orgId: ORG },
  } as never);
});

async function chamar(id: string, url = "") {
  const { GET } = await import("./route");
  return GET(new NextRequest(`http://localhost/api/v1/shipments/${id}/timeline${url}`), {
    params: Promise.resolve({ id }),
  });
}

describe("GET /api/v1/shipments/[id]/timeline — leitura viewer", () => {
  it("viewer lê a timeline com auditoria + estado + event_log, sem PII e só leitura", async () => {
    const { cliente, chamadas } = fake({ porTabela: tabelasPadrao() });
    vi.mocked(createClient).mockResolvedValue(cliente as never);

    const res = await chamar(CARGA);
    expect(res.status).toBe(200);
    expect(requireRole).toHaveBeenCalledWith(
      "viewer",
      expect.objectContaining({ resource: "shipments" }),
    );

    const corpo = (await res.json()) as {
      data: {
        shipment_id: string;
        cobertura: CoberturaResposta;
        eventos: EventoResposta[];
        lacunas: unknown[];
      };
      meta: Record<string, unknown>;
    };
    expect(corpo.data.shipment_id).toBe(CARGA);
    expect(corpo.data.cobertura.origens).toEqual(["auditoria", "event_log", "estado"]);
    expect(corpo.data.cobertura.auditoria_disponivel).toBe(true);
    expect(corpo.data.cobertura.primeiro_evento_em).toBe("2026-12-25T10:00:01.000Z");
    expect(corpo.data.lacunas).toEqual([]);
    expect(corpo.data.cobertura.limitacoes.join(" ")).toContain(
      "Eventos de itens removidos sem shipment_id",
    );
    expect(corpo.data.cobertura.limitacoes.join(" ")).toContain("event_log sem organization_id");
    expect(corpo.meta).toEqual({ tem_mais: false, limite: 100, ordem: "asc" });

    const fontes = new Set(corpo.data.eventos.map((e) => e.fonte));
    expect(fontes).toEqual(new Set(["auditoria", "estado", "event_log"]));
    const evLog = corpo.data.eventos.find((e) => e.fonte === "event_log");
    expect(evLog).toMatchObject({
      id: `event:${EVLOG}`,
      tipo: "geocodificacao_solicitada",
      resource: { tipo: "shipment_destinations", id: DEST },
    });
    const rotaConfirmada = corpo.data.eventos.find(
      (e) => e.tipo === "rota_confirmada_pelo_motorista",
    );
    expect(rotaConfirmada).toMatchObject({
      fonte: "estado",
      detalhes: { versao: 3 },
    });
    // A auditoria vem da função já whitelisted; o construtor re-projeta.
    const serializado = JSON.stringify(corpo);
    expect(serializado).not.toContain("actor_ip");
    expect(serializado).not.toContain("request_id");
    expect(serializado).not.toContain("segredo@x");

    // Organization explícito em TODA tabela e nenhuma escrita.
    const tabelas = [...new Set(chamadas.filter((c) => c.tabela !== "rpc").map((c) => c.tabela))];
    for (const tabela of tabelas) {
      expect(
        chamadas.some(
          (c) =>
            c.tabela === tabela &&
            c.metodo === "eq" &&
            c.args[0] === "organization_id" &&
            c.args[1] === ORG,
        ),
        `${tabela} sem filtro de organização`,
      ).toBe(true);
    }
    expect(tabelas).toEqual(
      expect.arrayContaining([
        "shipments",
        "shipment_orders",
        "shipment_proofs",
        "shipment_closings",
        "shipment_notices",
        "shipment_destinations",
        "event_log",
      ]),
    );
    expect(chamadas).toContainEqual({
      tabela: "rpc",
      metodo: "fn_expedicao_carga_timeline",
      args: [{ p_shipment: CARGA, p_limite: 100 }],
    });
    // event_log filtrado por destinos da carga.
    expect(chamadas).toContainEqual({
      tabela: "event_log",
      metodo: "in",
      args: ["entity_id", [DEST]],
    });
    expect(chamadas).toContainEqual({
      tabela: "event_log",
      metodo: "eq",
      args: ["event_type", "shipment.geocode_requested"],
    });
    const metodos = new Set(chamadas.filter((c) => c.tabela !== "rpc").map((c) => c.metodo));
    for (const escrita of ["insert", "update", "delete", "upsert"]) {
      expect(metodos.has(escrita)).toBe(false);
    }
  });

  it("carga de outra organização → 404 sem chamar a função nem expor dados", async () => {
    const { cliente, chamadas } = fake({ carga: null, porTabela: tabelasPadrao() });
    vi.mocked(createClient).mockResolvedValue(cliente as never);
    const res = await chamar(CARGA);
    expect(res.status).toBe(404);
    const corpo = (await res.json()) as { error: { code: string } };
    expect(corpo.error.code).toBe("not_found");
    expect(chamadas.some((c) => c.tabela === "rpc")).toBe(false);
    expect(chamadas.some((c) => c.tabela === "shipment_orders")).toBe(false);
  });

  it("função devolve NULL (fora da org do chamador) → 404 sem dados", async () => {
    const { cliente } = fake({
      porTabela: tabelasPadrao(),
      rpc: { data: null, error: null },
    });
    vi.mocked(createClient).mockResolvedValue(cliente as never);
    const res = await chamar(CARGA);
    expect(res.status).toBe(404);
  });

  it("id que não é UUID → 404 sem tocar banco", async () => {
    const { cliente } = fake({ porTabela: tabelasPadrao() });
    vi.mocked(createClient).mockResolvedValue(cliente as never);
    const res = await chamar("nao-e-uuid");
    expect(res.status).toBe(404);
    expect(createClient).not.toHaveBeenCalled();
  });

  it("erro da função → 500", async () => {
    const { cliente } = fake({
      porTabela: tabelasPadrao(),
      rpc: { data: null, error: { message: "boom" } },
    });
    vi.mocked(createClient).mockResolvedValue(cliente as never);
    const res = await chamar(CARGA);
    expect(res.status).toBe(500);
    const corpo = (await res.json()) as { error: { code: string } };
    expect(corpo.error.code).toBe("internal_error");
  });
});

describe("GET /api/v1/shipments/[id]/timeline — parâmetros, clamp e corte", () => {
  it.each([
    ["limite não numérico", "?limite=abc"],
    ["ordem inválida", "?ordem=aleatoria"],
    ["fonte inválida", "?fontes=auditoria,foo"],
  ])("%s → 422 validation_failed sem tocar banco", async (_nome, url) => {
    const { cliente } = fake({ porTabela: tabelasPadrao() });
    vi.mocked(createClient).mockResolvedValue(cliente as never);
    const res = await chamar(CARGA, url);
    expect(res.status).toBe(422);
    const corpo = (await res.json()) as { error: { code: string } };
    expect(corpo.error.code).toBe("validation_failed");
    expect(createClient).not.toHaveBeenCalled();
  });

  it("limite é clampado 1..200 antes da RPC", async () => {
    for (const [query, esperado] of [
      ["?limite=9999", 200],
      ["?limite=0", 1],
      ["?limite=-5", 1],
      ["", 100],
    ] as const) {
      vi.clearAllMocks();
      vi.mocked(requireRole).mockResolvedValue({
        ok: true,
        user: { id: "u1" },
        org: { orgId: ORG },
      } as never);
      const { cliente, chamadas } = fake({ porTabela: tabelasPadrao() });
      vi.mocked(createClient).mockResolvedValue(cliente as never);
      const res = await chamar(CARGA, query);
      expect(res.status).toBe(200);
      expect(chamadas).toContainEqual({
        tabela: "rpc",
        metodo: "fn_expedicao_carga_timeline",
        args: [{ p_shipment: CARGA, p_limite: esperado }],
      });
    }
  });

  it("destinos e event_log são consultados em lotes de até 100 itens", async () => {
    const destinos = Array.from({ length: 150 }, (_, i) => ({
      id: `00000000-0000-4000-8000-${String(i + 1).padStart(12, "0")}`,
      entrada_confirmada_em: null,
      entrada_confirmada_por: null,
    }));
    const itens = destinos.map((d, i) => ({
      id: `11111111-0000-4000-8000-${String(i + 1).padStart(12, "0")}`,
      order_id: "order-1",
      status: "na_carga",
      separado_em: null,
      separado_por: null,
      entregue_em: null,
      entregue_lat: null,
      entregue_lng: null,
      motivo: null,
      destination_id: d.id,
    }));
    const { cliente, chamadas } = fake({
      porTabela: {
        ...tabelasPadrao(),
        shipment_orders: itens,
        shipment_destinations: destinos,
        event_log: [],
      },
    });
    vi.mocked(createClient).mockResolvedValue(cliente as never);

    const res = await chamar(CARGA);
    expect(res.status).toBe(200);
    const lotesDestinos = chamadas.filter(
      (c) => c.tabela === "shipment_destinations" && c.metodo === "in",
    );
    const lotesEventLog = chamadas.filter(
      (c) => c.tabela === "event_log" && c.metodo === "in",
    );
    expect(lotesDestinos).toHaveLength(2);
    expect(lotesEventLog).toHaveLength(2);
    for (const chamada of [...lotesDestinos, ...lotesEventLog]) {
      expect((chamada.args[1] as string[]).length).toBeLessThanOrEqual(100);
    }
  });

  it("ordem desc, limite e fontes refletem no payload, no meta e no corte", async () => {
    const { cliente } = fake({ porTabela: tabelasPadrao() });
    vi.mocked(createClient).mockResolvedValue(cliente as never);
    const res = await chamar(CARGA, "?ordem=desc&limite=2&fontes=auditoria,estado");
    expect(res.status).toBe(200);
    const corpo = (await res.json()) as {
      data: { cobertura: CoberturaResposta; eventos: EventoResposta[] };
      meta: Record<string, unknown>;
    };
    expect(corpo.data.cobertura.origens).toEqual(["auditoria", "estado"]);
    expect(corpo.data.eventos).toHaveLength(2);
    expect(corpo.data.eventos.every((e) => e.fonte !== "event_log")).toBe(true);
    expect(corpo.data.eventos[0]!.em >= corpo.data.eventos[1]!.em).toBe(true);
    expect(corpo.meta).toEqual({ tem_mais: true, limite: 2, ordem: "desc" });
    expect(corpo.data.cobertura.truncada).toBe(true);
  });
});
