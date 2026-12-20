import { beforeEach, describe, expect, it, vi } from "vitest";

const embedSpy = vi.hoisted(() => vi.fn());
vi.mock("ai", () => ({ embed: (args: unknown) => embedSpy(args) }));
vi.mock("@/lib/env", () => ({ env: {} }));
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

import { PiiResidualNoEmbeddingError } from "@/lib/ai/embed";
import { buscarConhecimento } from "./busca";

const SENTINELAS = [
  "Joana",
  "529.982.247-25",
  "12.345.678/0001-95",
  "(11) 99999-9999",
  "joana@example.com",
  "12345-678",
];

beforeEach(() => {
  embedSpy.mockReset();
  embedSpy.mockResolvedValue({
    embedding: Array.from({ length: 1536 }, (_, i) => i / 1536),
    usage: { tokens: 3 },
  });
  anonMock.detect.mockReset();
  anonMock.detect.mockImplementation((text: string) => anonMock.realDetect!(text));
});

describe("buscarConhecimento — B-3 / P-2", () => {
  it("redige a pergunta crua antes de chamar o provedor de embedding", async () => {
    const rpc = vi.fn().mockResolvedValue({ data: [], error: null });
    const pergunta =
      "Cliente Joana, CPF 529.982.247-25, CNPJ 12.345.678/0001-95, " +
      "telefone (11) 99999-9999, joana@example.com, CEP 12345-678 — qual o prazo?";

    await buscarConhecimento(
      { rpc } as never,
      {
        organizationId: "org-1",
        knowledgeSourceIds: ["fonte-1"],
        pergunta,
        topK: 5,
        limiar: 0.5,
      },
    );

    expect(embedSpy).toHaveBeenCalledTimes(1);
    const arg = embedSpy.mock.calls[0]?.[0] as { value: string };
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
      expect.objectContaining({ p_organization_id: "org-1", p_source_ids: ["fonte-1"] }),
    );
  });

  it("falha fechada: resíduo de PII não chama o provedor nem a RPC", async () => {
    anonMock.detect.mockImplementation(() => "cpf");
    const rpc = vi.fn().mockResolvedValue({ data: [], error: null });

    await expect(
      buscarConhecimento(
        { rpc } as never,
        {
          organizationId: "org-1",
          knowledgeSourceIds: ["fonte-1"],
          pergunta: "CPF 529.982.247-25",
          topK: 5,
          limiar: 0.5,
        },
      ),
    ).rejects.toBeInstanceOf(PiiResidualNoEmbeddingError);

    expect(embedSpy).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalled();
  });
});
