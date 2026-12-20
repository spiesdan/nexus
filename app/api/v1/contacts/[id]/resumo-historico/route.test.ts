/**
 * GET/POST /api/v1/contacts/[id]/resumo-historico — O-02 efêmero.
 * Prova: zero insert/update/upsert/delete/RPC, zero event_log/tabela nova,
 * log sem texto de resumo nem PII, flag default/desligada responde 403.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const requireRole = vi.hoisted(() => vi.fn());
const createClient = vi.hoisted(() => vi.fn());
const flags = vi.hoisted(() => vi.fn());
const fuso = vi.hoisted(() => vi.fn());
const logInfo = vi.hoisted(() => vi.fn());
const logWarn = vi.hoisted(() => vi.fn());

vi.mock("@/lib/auth/require-role", () => ({ requireRole }));
vi.mock("@/lib/supabase/server", () => ({ createClient }));
vi.mock("@/lib/ia-fase1/flags", () => ({ carregarFlagsIaFase1: flags }));
vi.mock("@/lib/comercial/fuso-da-organizacao", () => ({ fusoDaOrganizacaoNoBanco: fuso }));
vi.mock("@/lib/logger", () => ({
  logger: { info: logInfo, warn: logWarn, error: vi.fn(), debug: vi.fn() },
}));
vi.mock("@/lib/ai/embed", () => ({
  embedText: vi.fn(() => Promise.reject(new Error("provedor chamado"))),
}));

const ORG_ID = "11111111-1111-4111-8111-111111111111";
const CONTACT_ID = "33333333-3333-4333-8333-333333333333";
const USER_ID = "22222222-2222-4222-8222-222222222222";

type Chamada = { tabela: string; metodos: Array<[string, unknown[]]> };

function montarStub() {
  const chamadas: Chamada[] = [];
  const escritas: string[] = [];
  const dados: Record<string, unknown> = {
    contacts: { id: CONTACT_ID, display_name: "Cliente Sintético", name: "Cliente Sintético", last_activity_at: null },
    commercial_orders: [
      {
        id: "44444444-4444-4444-8444-444444444444",
        numero: 42,
        total_cents: 125000,
        status: "faturado",
        origem: "vendedor",
        created_at: "2026-12-10T12:00:00Z",
      },
    ],
    crm_lead_activities: [
      { id: "55555555-5555-4555-8555-555555555555", type: "message_inbound", performed_at: "2026-12-17T13:30:00Z" },
    ],
    conversations: [
      { id: "66666666-6666-4666-8666-666666666666", last_message_at: "2026-12-17T13:00:00Z", channel: "whatsapp" },
    ],
    lead_checkpoints: [
      {
        id: "77777777-7777-4777-8777-777777777777",
        declaracao: {
          intencoes: [{ o_que: "quer recompra", evidencia: "pediu" }],
          promessas: [{ o_que: "retornar com prazo", prazo: null }],
          nada_a_declarar: false,
        },
        next_action: "ligar",
        created_at: "2026-12-17T13:00:00Z",
      },
    ],
    demandas: [],
  };

  const client = {
    from(tabela: string) {
      const reg: Chamada = { tabela, metodos: [] };
      chamadas.push(reg);
      const builder = {
        select(...args: unknown[]) {
          reg.metodos.push(["select", args]);
          return builder;
        },
        eq(...args: unknown[]) {
          reg.metodos.push(["eq", args]);
          return builder;
        },
        is(...args: unknown[]) {
          reg.metodos.push(["is", args]);
          return builder;
        },
        order(...args: unknown[]) {
          reg.metodos.push(["order", args]);
          return builder;
        },
        limit(...args: unknown[]) {
          reg.metodos.push(["limit", args]);
          return builder;
        },
        maybeSingle() {
          return Promise.resolve({ data: tabela === "contacts" ? dados.contacts : null, error: null });
        },
        then(resolve: (v: unknown) => unknown, reject?: (e: unknown) => unknown) {
          return Promise.resolve({ data: dados[tabela] ?? [], error: null }).then(resolve, reject);
        },
      };
      return builder;
    },
    insert: () => {
      escritas.push("insert");
      throw new Error("insert proibido");
    },
    update: () => {
      escritas.push("update");
      throw new Error("update proibido");
    },
    upsert: () => {
      escritas.push("upsert");
      throw new Error("upsert proibido");
    },
    delete: () => {
      escritas.push("delete");
      throw new Error("delete proibido");
    },
    rpc: () => {
      escritas.push("rpc");
      throw new Error("rpc proibido");
    },
  };
  return { client, chamadas, escritas };
}

function getReq() {
  return new NextRequest(`http://localhost/api/v1/contacts/${CONTACT_ID}/resumo-historico`);
}
function postReq(body: unknown) {
  return new NextRequest(`http://localhost/api/v1/contacts/${CONTACT_ID}/resumo-historico`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}
const ctx = { params: Promise.resolve({ id: CONTACT_ID }) };

beforeEach(() => {
  vi.clearAllMocks();
  process.env.AI_QUERY_LOG_PEPPER = "p".repeat(44);
  process.env.INTERNAL_SECRET = "s".repeat(32);
  requireRole.mockResolvedValue({
    ok: true,
    org: { orgId: ORG_ID, name: "Org", role: "manager" },
    user: { id: USER_ID },
  });
  flags.mockResolvedValue({ o01: false, o02: true, o08: false });
  fuso.mockResolvedValue("America/Sao_Paulo");
});

describe("GET resumo-historico", () => {
  it("devolve os 5 blocos sem persistir nada e filtra organization_id em toda leitura", async () => {
    const { client, chamadas, escritas } = montarStub();
    createClient.mockResolvedValue(client);
    const { GET } = await import("./route");
    const res = await GET(getReq(), ctx);
    expect(res.status).toBe(200);
    const corpo = (await res.json()) as { data: { efemero: boolean; blocos: unknown[] } };
    expect(corpo.data.efemero).toBe(true);
    expect(corpo.data.blocos).toHaveLength(5);
    expect(escritas).toEqual([]);
    for (const c of chamadas) {
      expect(c.metodos.some(([m, a]) => m === "eq" && a[0] === "organization_id" && a[1] === ORG_ID)).toBe(true);
      expect(["lead_notes", "contact_field_proposals", "ai_chunks", "event_log", "knowledge_searches"]).not.toContain(c.tabela);
    }
    expect(logInfo).toHaveBeenCalledTimes(1);
    const [msg, meta] = logInfo.mock.calls[0] as [string, Record<string, unknown>];
    expect(msg).toBe("[ia.consulta]");
    expect(meta.consulta_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(meta.feature).toBe("o02");
    expect(JSON.stringify(logInfo.mock.calls)).not.toContain("Cliente Sintético");
    expect(JSON.stringify(logInfo.mock.calls)).not.toContain("retornar com prazo");
  });

  it("flag O-02 desligada responde 403 e não lê cliente", async () => {
    flags.mockResolvedValue({ o01: false, o02: false, o08: false });
    const { client, chamadas } = montarStub();
    createClient.mockResolvedValue(client);
    const { GET } = await import("./route");
    const res = await GET(getReq(), ctx);
    expect(res.status).toBe(403);
    expect(chamadas).toEqual([]);
  });

  it("contato de outra org (não encontrado) responde 404", async () => {
    const { client, chamadas } = montarStub();
    client.from = ((tabela: string) => {
      const reg = { tabela, metodos: [] as Array<[string, unknown[]]> };
      chamadas.push(reg);
      const b = {
        select: (...a: unknown[]) => (reg.metodos.push(["select", a]), b),
        eq: (...a: unknown[]) => (reg.metodos.push(["eq", a]), b),
        maybeSingle: async () => ({ data: null, error: null }),
      };
      return b;
    }) as never;
    createClient.mockResolvedValue(client);
    const { GET } = await import("./route");
    const res = await GET(getReq(), ctx);
    expect(res.status).toBe(404);
    expect(chamadas).toHaveLength(1);
  });
});

describe("POST resumo incorreto", () => {
  it("aceita só motivo fechado, não persiste e loga hash+motivo sem o id cru", async () => {
    const { client, escritas } = montarStub();
    createClient.mockResolvedValue(client);
    const { POST } = await import("./route");
    const res = await POST(postReq({ motivo: "dado_errado" }), ctx);
    expect(res.status).toBe(200);
    const corpo = (await res.json()) as { data: { persistido: boolean } };
    expect(corpo.data.persistido).toBe(false);
    expect(escritas).toEqual([]);
    expect(logInfo).toHaveBeenCalledTimes(1);
    const [msg, meta] = logInfo.mock.calls[0] as [string, Record<string, unknown>];
    expect(msg).toBe("[resumo-historico] resumo_incorreto");
    expect(meta.motivo).toBe("dado_errado");
    expect(String(meta.contact_id_hash)).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(logInfo.mock.calls)).not.toContain(CONTACT_ID);
  });

  it("motivo fora da lista ou texto livre é rejeitado em 422", async () => {
    const { client, chamadas } = montarStub();
    createClient.mockResolvedValue(client);
    const { POST } = await import("./route");
    const res = await POST(postReq({ motivo: "texto livre com CPF" }), ctx);
    expect(res.status).toBe(422);
    expect(chamadas).toEqual([]);
    expect(logInfo).not.toHaveBeenCalled();
  });
});
