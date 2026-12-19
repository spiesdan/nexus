/**
 * P6a — tempos por etapa de `GET /api/v1/conversations`, atrás de flag.
 *
 * O que este teste trava:
 *  - flag desligada (default): zero log da instrumentação;
 *  - flag ligada: uma linha com request_id, rota fixa, total_ms e ms de cada
 *    etapa, todos números finitos e >= 0;
 *  - nenhum dado identificável (userId, orgId, e-mail, nome, telefone, ids,
 *    busca/query string, corpo ou token) entra no objeto logado;
 *  - a resposta (status e corpo) é idêntica com a flag ligada e desligada.
 */
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const loggerMock = vi.hoisted(() => ({
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
  debug: vi.fn(),
}));

vi.mock("@/lib/logger", () => ({ logger: loggerMock }));
vi.mock("@/lib/observabilidade/rotas", () => ({
  comMetricas: (_rota: string, handler: unknown) => handler,
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: vi.fn(async () => ({})),
}));
vi.mock("@/lib/auth/server", () => ({
  loadAuthUser: vi.fn(),
  resolveActiveOrg: vi.fn(),
}));
vi.mock("@/app/api/v1/conversations/_handler", () => ({
  listConversationsHandler: vi.fn(),
}));
vi.mock("@/lib/users/com-nome-do-atendente", () => ({
  comNomeDoAtendente: vi.fn(async (conversas: unknown[]) => conversas),
}));

import { loadAuthUser, resolveActiveOrg } from "@/lib/auth/server";
import { listConversationsHandler } from "@/app/api/v1/conversations/_handler";

const USER_ID = "user-id-SECRETO-123";
const USER_EMAIL = "pii.pessoa@example.com";
const USER_NAME = "Nome Secreto da Pessoa";
const ORG_ID = "org-id-SECRETO-456";
const CONV_ID = "conv-id-SECRETO-789";
const CONTACT_ID = "contact-id-SECRETO-000";
const PHONE = "+5511999998888";
const SEARCH = "termo-busca-secreto";
const CURSOR = "cursor-secreto-abc";
const TOKEN = "Bearer token-super-segredo";

const CONVERSAS = [
  {
    id: CONV_ID,
    organization_id: ORG_ID,
    contact_id: CONTACT_ID,
    status: "open",
    assigned_to_user_id: USER_ID,
    assigned_to_user_name: null,
    last_message_preview: "mensagem privada do corpo",
    contacts: {
      id: CONTACT_ID,
      name: USER_NAME,
      phone_number: PHONE,
    },
  },
];

function requisicao(): NextRequest {
  return new NextRequest(
    `http://x/api/v1/conversations?search=${encodeURIComponent(SEARCH)}`,
    { headers: { authorization: TOKEN } },
  );
}

const CHAVES_PERMITIDAS = [
  "auth_ms",
  "com_nome_ms",
  "handler_ms",
  "request_id",
  "resolve_org_ms",
  "rota",
  "serializacao_ms",
  "total_ms",
];

beforeEach(() => {
  vi.clearAllMocks();
  delete process.env.PERF_TIMING_CONVERSATIONS;
  vi.mocked(loadAuthUser).mockResolvedValue({
    id: USER_ID,
    email: USER_EMAIL,
    full_name: USER_NAME,
  } as never);
  vi.mocked(resolveActiveOrg).mockResolvedValue({
    orgId: ORG_ID,
    role: "agent",
    name: "Organização Secreta",
  } as never);
  vi.mocked(listConversationsHandler).mockResolvedValue({
    conversations: CONVERSAS as never,
    cursor: CURSOR,
    has_more: true,
  } as never);
});

afterEach(() => {
  delete process.env.PERF_TIMING_CONVERSATIONS;
});

describe("P6a — timing de /api/v1/conversations com flag desligada por padrão", () => {
  it("flag ausente/false: nenhuma chamada de log da instrumentação e resposta normal", async () => {
    process.env.PERF_TIMING_CONVERSATIONS = "false";
    const { GET } = await import("@/app/api/v1/conversations/route");
    const res = await GET(requisicao());
    expect(res.status).toBe(200);
    expect(loggerMock.info).not.toHaveBeenCalled();
    expect(loggerMock.warn).not.toHaveBeenCalled();
    expect(loggerMock.error).not.toHaveBeenCalled();
  });
});

describe("P6a — timing de /api/v1/conversations com flag ligada", () => {
  it("loga request_id, rota fixa, total_ms e ms por etapa — números finitos >= 0", async () => {
    process.env.PERF_TIMING_CONVERSATIONS = "true";
    const { GET } = await import("@/app/api/v1/conversations/route");
    const res = await GET(requisicao());
    expect(res.status).toBe(200);
    expect(loggerMock.info).toHaveBeenCalledTimes(1);

    const [mensagem, dados] = loggerMock.info.mock.calls[0] as [
      string,
      Record<string, unknown>,
    ];
    expect(mensagem).toBe("[perf.conversations] tempos por etapa");
    expect(dados.request_id).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
    );
    expect(dados.rota).toBe("/api/v1/conversations");
    for (const chave of [
      "total_ms",
      "auth_ms",
      "resolve_org_ms",
      "handler_ms",
      "com_nome_ms",
      "serializacao_ms",
    ]) {
      const valor = dados[chave];
      expect(typeof valor, chave).toBe("number");
      expect(Number.isFinite(valor), chave).toBe(true);
      expect(valor as number, chave).toBeGreaterThanOrEqual(0);
    }
  });

  it("PII/tenant/segredo NUNCA aparecem no objeto logado", async () => {
    process.env.PERF_TIMING_CONVERSATIONS = "true";
    const { GET } = await import("@/app/api/v1/conversations/route");
    await GET(requisicao());
    expect(loggerMock.info).toHaveBeenCalledTimes(1);
    const [, dados] = loggerMock.info.mock.calls[0] as [
      string,
      Record<string, unknown>,
    ];

    // Lista fechada de chaves: nenhum campo extra (id de conversa/contato etc.).
    expect(Object.keys(dados).sort()).toEqual(CHAVES_PERMITIDAS);

    const serializado = JSON.stringify(dados);
    for (const proibido of [
      USER_ID,
      USER_EMAIL,
      USER_NAME,
      ORG_ID,
      CONV_ID,
      CONTACT_ID,
      PHONE,
      SEARCH,
      CURSOR,
      TOKEN,
      "token-super-segredo",
      "mensagem privada",
      "Organização Secreta",
    ]) {
      expect(serializado, `vazou "${proibido}"`).not.toContain(proibido);
    }
  });

  it("a resposta (status e corpo) é a mesma com a flag desligada e ligada", async () => {
    const { GET } = await import("@/app/api/v1/conversations/route");

    delete process.env.PERF_TIMING_CONVERSATIONS;
    const semFlag = await GET(requisicao());
    const corpoSemFlag = await semFlag.json();

    process.env.PERF_TIMING_CONVERSATIONS = "true";
    const comFlag = await GET(requisicao());
    const corpoComFlag = await comFlag.json();

    expect(comFlag.status).toBe(semFlag.status);
    expect(corpoComFlag).toEqual(corpoSemFlag);
    expect(loggerMock.info).toHaveBeenCalledTimes(1);
  });
});
