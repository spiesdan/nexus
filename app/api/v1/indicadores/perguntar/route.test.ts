/**
 * O INDICADOR IA HONRA O PONTO — e sem binding nada muda.
 *
 * O cartão chamava `resolveLanguageModel(DEFAULT_BOT_MODEL)` direto, então a
 * tela de provedores podia mostrar a escolha e a chamada ignorava. É o mesmo
 * "botão que não controla nada" que o registro de pontos proíbe.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const resolver = vi.hoisted(() => vi.fn());
const generateObject = vi.hoisted(() => vi.fn());

vi.mock("@/lib/auth/require-role", () => ({
  requireRole: vi.fn(async () => ({
    ok: true,
    org: { orgId: "11111111-1111-4111-8111-111111111111", role: "viewer" },
    user: { id: "u1" },
  })),
}));
vi.mock("@/lib/ai/gateway-binding", () => ({ resolverModeloDoPonto: resolver }));
vi.mock("ai", () => ({ generateObject }));
vi.mock("@/lib/ai/gateway", () => ({
  DEFAULT_BOT_MODEL: "anthropic/claude-sonnet-5",
  gatewayHeaders: () => ({}),
}));
vi.mock("@/lib/comercial/contexto-indicadores", () => ({
  agregadosDoMes: async () => ({
    agregados: {
      vendidoMes: 0,
      qtdMes: 0,
      metaLoja: 0,
      ranking: [],
      carteira: 0,
      positivacao: {
        compraram: 0,
        base: 0,
        pct: 0,
        novos: 0,
        ativos: 0,
        inativosRecentes: 0,
        inativosAntigos: 0,
      },
      abc: [],
      faturado: 0,
      naoFaturado: 0,
    },
  }),
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    from: () => {
      const cadeia: Record<string, unknown> = {
        select: () => cadeia,
        eq: () => cadeia,
        maybeSingle: async () => ({ data: { timezone: null }, error: null }),
      };
      return cadeia;
    },
  }),
}));

const FAKE_MODEL = { __fake: "modelo-do-binding" };

function pedido(): NextRequest {
  return new NextRequest("http://x/api/v1/indicadores/perguntar", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ pergunta: "quanto vendi?" }),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("POST /api/v1/indicadores/perguntar", () => {
  it("com binding, usa o modelo do ponto e devolve a resposta", async () => {
    resolver.mockResolvedValue({
      model: FAKE_MODEL,
      modelId: "deepseek-v4.1-flash",
      origem: "binding",
    });
    generateObject.mockResolvedValue({ object: { resposta: "ok", grafico: null } });

    const { POST } = await import("./route");
    const res = await POST(pedido());

    expect(res.status).toBe(200);
    expect(resolver).toHaveBeenCalledWith(
      "indicadores",
      "11111111-1111-4111-8111-111111111111",
      "anthropic/claude-sonnet-5",
    );
    expect((generateObject.mock.calls[0]![0] as { model: unknown }).model).toBe(FAKE_MODEL);
  });

  it("sem IA configurada continua 503 honesto", async () => {
    resolver.mockResolvedValue(null);

    const { POST } = await import("./route");
    const res = await POST(pedido());

    expect(res.status).toBe(503);
    expect(generateObject).not.toHaveBeenCalled();
  });
});
