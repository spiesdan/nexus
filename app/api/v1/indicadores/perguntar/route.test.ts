/**
 * POST /api/v1/indicadores/perguntar — O-08 por catálogo fechado.
 * Sem provedor/modelo: se algo tentar chamar `generateObject`, `resolverModelo`
 * ou embedding, este teste falha. Log só hash HMAC + metadados whitelisted.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const requireRole = vi.hoisted(() => vi.fn());
const createClient = vi.hoisted(() => vi.fn());
const agregadosDoMes = vi.hoisted(() => vi.fn());
const flags = vi.hoisted(() => vi.fn());
const fuso = vi.hoisted(() => vi.fn());
const nomes = vi.hoisted(() => vi.fn());
const logInfo = vi.hoisted(() => vi.fn());
const generateObject = vi.hoisted(() => vi.fn(() => Promise.reject(new Error("provedor chamado"))));
const resolverModelo = vi.hoisted(() => vi.fn(() => Promise.reject(new Error("provider binding chamado"))));
const embedText = vi.hoisted(() => vi.fn(() => Promise.reject(new Error("embedding chamado"))));

vi.mock("@/lib/auth/require-role", () => ({ requireRole }));
vi.mock("@/lib/supabase/server", () => ({ createClient }));
vi.mock("@/lib/comercial/contexto-indicadores", () => ({ agregadosDoMes }));
vi.mock("@/lib/ia-fase1/flags", () => ({ carregarFlagsIaFase1: flags }));
vi.mock("@/lib/comercial/fuso-da-organizacao", () => ({ fusoDaOrganizacaoNoBanco: fuso }));
vi.mock("@/lib/users/nome-do-atendente", () => ({ nomesDosAtendentes: nomes }));
vi.mock("@/lib/logger", () => ({
  logger: { info: logInfo, warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));
vi.mock("ai", () => ({ generateObject }));
vi.mock("@/lib/ai/gateway-binding", () => ({ resolverModeloDoPonto: resolverModelo }));
vi.mock("@/lib/ai/embed", () => ({ embedText }));

const ORG_ID = "11111111-1111-4111-8111-111111111111";
const USER_ID = "22222222-2222-4222-8222-222222222222";

const AGREGADOS = {
  mes: "2026-11",
  vendidoMes: 125000,
  qtdMes: 5,
  serieDiaria: [],
  metaLoja: 200000,
  metasVendedores: {},
  ranking: [{ vendedorId: "v1", total: 125000, qtd: 5, ticket: 25000, clientes: 3 }],
  carteira: { ativos: 10, inativosRecentes: 2, inativosAntigos: 1, prospects: 7, cicloDias: 45 },
  positivacao: { compraram: 4, novos: 1, ativos: 2, inativosRecentes: 1, inativosAntigos: 0, base: 20, pct: 10, semHistorico: [] },
  abc: [{ faixa: "A", clientes: 1, cents: 125000 }],
  faturado: 100000,
  naoFaturado: 25000,
  seriesExtras: {},
};

function pedido(body: unknown): NextRequest {
  return new NextRequest("http://x/api/v1/indicadores/perguntar", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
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
  flags.mockResolvedValue({ o01: false, o02: false, o08: true });
  fuso.mockResolvedValue("America/Sao_Paulo");
  nomes.mockResolvedValue(new Map([["v1", "Vendedora Um"]]));
  agregadosDoMes.mockResolvedValue({
    agregados: AGREGADOS,
    totalContatos: 20,
    cortado: false,
  });
});

describe("POST /api/v1/indicadores/perguntar", () => {
  it("responde pelo catálogo, cita fonte/período e NÃO chama modelo/provedor", async () => {
    const { POST } = await import("./route");
    const res = await POST(pedido({ pergunta: "Quem vendeu mais este mês?", ano_mes: "2026-11" }));
    expect(res.status).toBe(200);
    const { data } = (await res.json()) as {
      data: { status: string; metrica: { id: string }; periodo: { rotulo: string }; resposta: string };
    };
    expect(data.status).toBe("respondida");
    expect(data.metrica.id).toBe("ranking_vendedores");
    expect(data.periodo.rotulo).toBe("11/2026");
    expect(data.resposta).toContain("Vendedora Um");
    expect(generateObject).not.toHaveBeenCalled();
    expect(resolverModelo).not.toHaveBeenCalled();
    expect(embedText).not.toHaveBeenCalled();
  });

  it("fora do catálogo responde 'não sei' e não estima", async () => {
    const { POST } = await import("./route");
    const res = await POST(pedido({ pergunta: "Qual produto mais vendeu?" }));
    expect(res.status).toBe(200);
    const { data } = (await res.json()) as { data: { status: string; resposta: string; metrica: null } };
    expect(data.status).toBe("fora_do_catalogo");
    expect(data.metrica).toBeNull();
    expect(data.resposta).toMatch(/^Não sei responder/);
  });

  it("flag O-08 desligada responde 403 antes de calcular", async () => {
    flags.mockResolvedValue({ o01: false, o02: false, o08: false });
    const { POST } = await import("./route");
    const res = await POST(pedido({ pergunta: "Quanto vendi?" }));
    expect(res.status).toBe(403);
    expect(agregadosDoMes).not.toHaveBeenCalled();
  });

  it("loga hash+metadados e nunca a pergunta com PII", async () => {
    const pergunta = "Quantos clientes Joana joana@example.com CPF 529.982.247-25 compraram?";
    const { POST } = await import("./route");
    const res = await POST(pedido({ pergunta, ano_mes: "2026-11" }));
    expect(res.status).toBe(200);
    expect(logInfo).toHaveBeenCalledTimes(1);
    const [msg, meta] = logInfo.mock.calls[0] as [string, Record<string, unknown>];
    expect(msg).toBe("[ia.consulta]");
    expect(meta.consulta_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(meta.feature).toBe("o08");
    expect(JSON.stringify(logInfo.mock.calls)).not.toContain("Joana");
    expect(JSON.stringify(logInfo.mock.calls)).not.toContain("joana@example.com");
    expect(JSON.stringify(logInfo.mock.calls)).not.toContain("529.982.247-25");
  });

  it("validação inválida responde 422 sem consultar dados", async () => {
    const { POST } = await import("./route");
    const res = await POST(pedido({ pergunta: "x" }));
    expect(res.status).toBe(422);
    expect(agregadosDoMes).not.toHaveBeenCalled();
  });
});
