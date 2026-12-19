/**
 * GET /api/v1/busca — O-01 textual com flag por tenant, sessão/RBAC e log
 * só em hash+metadados. Este teste falha se a rota tocar provedor/embedding.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const buscarTextual = vi.hoisted(() => vi.fn());
const carregarFlags = vi.hoisted(() => vi.fn());
const requireRole = vi.hoisted(() => vi.fn());
const createClient = vi.hoisted(() => vi.fn());
const logInfo = vi.hoisted(() => vi.fn());
const logWarn = vi.hoisted(() => vi.fn());
const embedText = vi.hoisted(() => vi.fn(() => Promise.reject(new Error("provedor chamado"))));

vi.mock("@/lib/busca/consultas", () => ({ buscarTextual }));
vi.mock("@/lib/ia-fase1/flags", () => ({ carregarFlagsIaFase1: carregarFlags }));
vi.mock("@/lib/auth/require-role", () => ({ requireRole }));
vi.mock("@/lib/supabase/server", () => ({ createClient }));
vi.mock("@/lib/logger", () => ({
  logger: { info: logInfo, warn: logWarn, error: vi.fn(), debug: vi.fn() },
}));
vi.mock("@/lib/ai/embed", () => ({ embedText }));

const ORG_ID = "11111111-1111-4111-8111-111111111111";
const USER_ID = "22222222-2222-4222-8222-222222222222";

function pedido(qs: string): NextRequest {
  return new NextRequest(`http://localhost/api/v1/busca?${qs}`);
}

beforeEach(() => {
  vi.clearAllMocks();
  process.env.AI_QUERY_LOG_PEPPER = "p".repeat(44);
  process.env.INTERNAL_SECRET = "s".repeat(32);
  requireRole.mockResolvedValue({
    ok: true,
    org: { orgId: ORG_ID, name: "Org", role: "manager" },
    user: { id: USER_ID },
  });
  createClient.mockResolvedValue({ from: vi.fn() });
  carregarFlags.mockResolvedValue({ o01: true, o02: false, o08: false });
  buscarTextual.mockResolvedValue({
    secoes: [
      {
        id: "pedidos",
        rotulo: "Pedidos",
        itens: [{ id: "p1", href: "/app/pedidos/p1", titulo: "PED-0001", subtitulo: "Ana" }],
      },
    ],
    falharam: [],
  });
});

describe("GET /api/v1/busca", () => {
  it("exige papél viewer revalidado e NÃO aceita organization_id da query", async () => {
    const { GET } = await import("./route");
    const res = await GET(
      pedido("q=estopa&organization_id=33333333-3333-4333-8333-333333333333"),
    );
    expect(res.status).toBe(200);
    expect(requireRole).toHaveBeenCalledWith("viewer", expect.objectContaining({ resource: "busca" }));
    expect(buscarTextual).toHaveBeenCalledWith(
      expect.anything(),
      ORG_ID,
      expect.objectContaining({ q: "estopa" }),
    );
  });

  it("flag O-01 desligada responde 403 e não consulta tabela nem loga", async () => {
    carregarFlags.mockResolvedValue({ o01: false, o02: false, o08: false });
    const { GET } = await import("./route");
    const res = await GET(pedido("q=estopa"));
    expect(res.status).toBe(403);
    expect(buscarTextual).not.toHaveBeenCalled();
    expect(logInfo).not.toHaveBeenCalled();
  });

  it("rejeita query inválida, intervalo invertido e acima do limite", async () => {
    const { GET } = await import("./route");
    expect((await GET(pedido("q=a"))).status).toBe(422);
    expect((await GET(pedido("q=estopa&entidade=nao_existe"))).status).toBe(422);
    expect((await GET(pedido("q=estopa&de=2026-12-18&ate=2026-12-01"))).status).toBe(422);
    expect((await GET(pedido("q=estopa&limite=21"))).status).toBe(422);
    expect(buscarTextual).not.toHaveBeenCalled();
  });

  it("loga hash+metadados whitelisted e nunca a pergunta/termo/PII", async () => {
    const termo = "Joana joana@example.com CPF 529.982.247-25 telefone 11 99999-9999";
    const { GET } = await import("./route");
    const res = await GET(
      pedido(
        `q=${encodeURIComponent(termo)}&entidade=clientes&de=2026-12-01&ate=2026-12-18&status=faturado&limite=7`,
      ),
    );
    expect(res.status).toBe(200);
    const corpo = (await res.json()) as { data: { secoes: unknown[] } };
    expect(corpo.data.secoes).toHaveLength(1);
    expect(logInfo).toHaveBeenCalledTimes(1);
    const [msg, ctx] = logInfo.mock.calls[0] as [string, Record<string, unknown>];
    expect(msg).toBe("[ia.consulta]");
    expect(ctx.consulta_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(ctx.organization_id).toBe(ORG_ID);
    expect(ctx.feature).toBe("o01");
    expect(ctx.filtros).toMatchObject({
      entidade: "clientes",
      de: "2026-12-01",
      ate: "2026-12-18",
      status: "faturado",
      limite: 7,
    });
    const bruto = JSON.stringify(logInfo.mock.calls);
    for (const sentinela of ["Joana", "joana@example.com", "529.982.247-25", "99999-9999"]) {
      expect(bruto).not.toContain(sentinela);
    }
    expect(embedText).not.toHaveBeenCalled();
  });

  it("nega quando requireRole recusa e não consulta dados", async () => {
    requireRole.mockResolvedValue({
      ok: false,
      response: new Response(JSON.stringify({ error: { code: "forbidden_role" } }), { status: 403 }),
    });
    const { GET } = await import("./route");
    const res = await GET(pedido("q=estopa"));
    expect(res.status).toBe(403);
    expect(buscarTextual).not.toHaveBeenCalled();
  });

  it("erro na consulta loga só nome fixo do erro, nunca a mensagem/termo (P-3)", async () => {
    buscarTextual.mockRejectedValueOnce(
      new Error("falha ao interpretar filtro: Joana joana@example.com CPF 529.982.247-25"),
    );
    const { GET } = await import("./route");
    const res = await GET(pedido("q=joana%40example.com"));
    expect(res.status).toBe(500);
    expect(logWarn).toHaveBeenCalledTimes(1);
    const [msg, ctx] = logWarn.mock.calls[0] as [string, Record<string, unknown>];
    expect(msg).toBe("[busca.textual] falha");
    expect(ctx.organization_id).toBe(ORG_ID);
    expect(ctx.motivo).toBe("Error");
    const bruto = JSON.stringify(logWarn.mock.calls);
    for (const sentinela of ["Joana", "joana@example.com", "529.982.247-25", "interpretar filtro"]) {
      expect(bruto).not.toContain(sentinela);
    }
  });
});
