/**
 * B-3 / P-2 — wrapper HTTP direto do edge (`embedQuery`) também redige antes
 * de chamar o provedor; resíduo detectado falha fechada sem fetch.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const fetchMock = vi.hoisted(() => vi.fn());
vi.mock("../egress", () => ({
  allowlistedFetch: (...args: unknown[]) => fetchMock(...args),
  buildAllowlist: () => ["https://api.openai.com"],
}));

const anonMock = vi.hoisted(() => ({
  detect: vi.fn(),
  realDetect: null as null | ((text: string) => string | null),
}));
vi.mock("@/lib/ai/anonymize", async () => {
  const real = await vi.importActual<typeof import("@/lib/ai/anonymize")>("@/lib/ai/anonymize");
  anonMock.realDetect = real.detectResidualPii;
  return { ...real, detectResidualPii: (text: string) => anonMock.detect(text) };
});

import { PiiResidualNoEmbeddingError } from "@/lib/ai/anonymize/embedding";
import { embedQuery } from "./embed";

const CFG = { apiKey: "sk-teste", model: "text-embedding-3-small", timeoutMs: 1000 };
const SENTINELAS = [
  "Joana",
  "529.982.247-25",
  "12.345.678/0001-95",
  "(11) 99999-9999",
  "joana@example.com",
  "12345-678",
];
const PERGUNTA =
  "Cliente Joana, CPF 529.982.247-25, CNPJ 12.345.678/0001-95, " +
  "telefone (11) 99999-9999, joana@example.com, CEP 12345-678.";

beforeEach(() => {
  fetchMock.mockReset();
  fetchMock.mockResolvedValue({
    ok: true,
    json: async () => ({
      data: [{ embedding: Array.from({ length: 1536 }, () => 0.1) }],
    }),
  });
  anonMock.detect.mockReset();
  anonMock.detect.mockImplementation((text: string) => anonMock.realDetect!(text));
});

describe("embedQuery (edge) — B-3 / P-2", () => {
  it("envia ao provedor o texto redigido, sem as sentinelas de PII", async () => {
    const vec = await embedQuery(CFG, PERGUNTA);

    expect(vec).toHaveLength(1536);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const init = fetchMock.mock.calls[0]?.[1] as { body: string };
    const body = JSON.parse(init.body) as { input: string };
    for (const sentinela of SENTINELAS) {
      expect(body.input, `sentinela vazou: ${sentinela}`).not.toContain(sentinela);
    }
    expect(body.input).toContain("[NOME]");
    expect(body.input).toContain("[CPF]");
    expect(body.input).toContain("[CNPJ]");
    expect(body.input).toContain("[TELEFONE]");
    expect(body.input).toContain("[EMAIL]");
    expect(body.input).toContain("[CEP]");
  });

  it("falha fechada: resíduo de PII não faz o fetch", async () => {
    anonMock.detect.mockImplementation(() => "cpf");

    await expect(embedQuery(CFG, "CPF 529.982.247-25")).rejects.toBeInstanceOf(
      PiiResidualNoEmbeddingError,
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
