/**
 * B-3 / P-2 — o worker que responde o cliente não pode mandar PII ao provedor
 * de embedding. `retrieveContext` chama `embedText` com `input.query` (a
 * mensagem recebida); a fronteira `embedText` redige antes do SDK e, se sobrar
 * resíduo, falha fechada e o worker segue sem RAG.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const aiMock = vi.hoisted(() => ({ embed: vi.fn(), generateText: vi.fn() }));
vi.mock("ai", async (importOriginal) => {
  const actual = await importOriginal<typeof import("ai")>();
  return {
    ...actual,
    embed: (args: unknown) => aiMock.embed(args),
    generateText: (...args: unknown[]) => aiMock.generateText(...args),
  };
});
vi.mock("@/lib/env", () => ({ env: {} }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/logger", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));
vi.mock("@/lib/ai/embeddings/chave", async () => {
  const real = await vi.importActual<typeof import("@/lib/ai/embeddings/chave")>(
    "@/lib/ai/embeddings/chave",
  );
  return {
    ...real,
    resolverChaveDeEmbedding: async () => ({
      apiKey: "sk-teste",
      baseUrl: null,
      viaGateway: false,
      origem: "credencial_da_organizacao",
      rotulo: "teste",
      avisos: [],
    }),
  };
});

const anonMock = vi.hoisted(() => ({
  detect: vi.fn(),
  realDetect: null as null | ((text: string) => string | null),
}));
vi.mock("@/lib/ai/anonymize", async () => {
  const real = await vi.importActual<typeof import("@/lib/ai/anonymize")>("@/lib/ai/anonymize");
  anonMock.realDetect = real.detectResidualPii;
  return { ...real, detectResidualPii: (text: string) => anonMock.detect(text) };
});

import { retrieveContext } from "@/workers/ai-response-worker";
import { createAdminClient } from "@/lib/supabase/admin";
import { logger } from "@/lib/logger";

const ORG_ID = "22222222-2222-4222-8222-222222222222";

const SENTINELAS = [
  "Joana",
  "529.982.247-25",
  "12.345.678/0001-95",
  "(11) 99999-9999",
  "joana@example.com",
  "12345-678",
];

const PERGUNTA =
  "Sou Joana, CPF 529.982.247-25, CNPJ 12.345.678/0001-95, " +
  "telefone (11) 99999-9999, joana@example.com, CEP 12345-678 — qual o prazo?";

function cadeia(resultado: { data: unknown; error: unknown }) {
  const self: Record<string, unknown> = {};
  for (const m of ["select", "eq", "not", "in", "order", "limit", "is", "update", "insert"]) {
    self[m] = () => self;
  }
  self.then = (resolve: (v: unknown) => void) => Promise.resolve(resultado).then(resolve);
  return self;
}

const rpc = vi.fn();
const from = vi.fn();

beforeEach(() => {
  aiMock.embed.mockReset();
  aiMock.embed.mockResolvedValue({
    embedding: Array.from({ length: 1536 }, (_, i) => i / 1536),
    usage: { tokens: 3 },
  });
  anonMock.detect.mockReset();
  anonMock.detect.mockImplementation((text: string) => anonMock.realDetect!(text));
  rpc.mockReset();
  rpc.mockResolvedValue({ data: [], error: null });
  from.mockReset();
  from.mockImplementation(() => cadeia({ data: [{ id: "fonte-1" }], error: null }));
  vi.mocked(createAdminClient).mockReturnValue({ from, rpc } as never);
  vi.mocked(logger.warn).mockReset();
});

describe("ai-response-worker — retrieveContext (B-3 / P-2)", () => {
  it("redige a mensagem recebida (input.query) antes de chamar o provedor", async () => {
    const out = await retrieveContext({ organizationId: ORG_ID, kbVersionId: null, query: PERGUNTA });

    expect(out).toEqual([]);
    expect(aiMock.embed).toHaveBeenCalledTimes(1);
    const arg = aiMock.embed.mock.calls[0]?.[0] as { value: string };
    for (const sentinela of SENTINELAS) {
      expect(arg.value, `sentinela vazou: ${sentinela}`).not.toContain(sentinela);
    }
    expect(arg.value).toContain("[NOME]");
    expect(arg.value).toContain("[CPF]");
    expect(arg.value).toContain("[CNPJ]");
    expect(arg.value).toContain("[TELEFONE]");
    expect(arg.value).toContain("[EMAIL]");
    expect(arg.value).toContain("[CEP]");
    expect(rpc).toHaveBeenCalledWith(
      "fn_buscar_trechos_das_fontes",
      expect.objectContaining({ p_organization_id: ORG_ID }),
    );
  });

  it("falha fechada: resíduo de PII não chama o provedor e o worker segue sem RAG", async () => {
    anonMock.detect.mockImplementation(() => "cpf");

    const out = await retrieveContext({ organizationId: ORG_ID, kbVersionId: null, query: PERGUNTA });

    expect(out).toEqual([]);
    expect(aiMock.embed).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalled();
    const logado = JSON.stringify(vi.mocked(logger.warn).mock.calls);
    for (const sentinela of SENTINELAS) {
      expect(logado).not.toContain(sentinela);
    }
  });
});
