/**
 * O que este teste protege, em duas frentes.
 *
 * **1. Sem gateway, o embedding não pode passar pelo gateway.**
 * O arquivo prometia esse caminho no cabeçalho desde que nasceu ("otherwise uses
 * the OpenAI provider directly") e não o tinha: passava a string
 * `openai/text-embedding-3-small` direto para `embed()`, e no AI SDK um id com
 * barra é resolvido pelo **gateway da Vercel mesmo sem chave** — entrando no
 * plano anônimo. O teto desse plano devolve `GatewayRateLimitError`, o `catch`
 * do `searchKnowledge` engole, e a busca na base volta vazia sem gravar nada.
 *
 * A asserção é sobre o TIPO do que chega em `embed({model})`: string significa
 * "deixa o gateway resolver"; objeto significa "provider explícito". É a única
 * diferença observável sem rede.
 *
 * **2. A chave vem da ORGANIZAÇÃO (0181).** Até aqui `embedText` lia só o
 * `process.env`, e o efeito era o pior possível para quem instala: cadastrar a
 * chave da OpenAI pela tela NÃO habilitava a base de conhecimento, enquanto duas
 * telas do produto prometiam que sim. Os casos abaixo cobrem os dois desfechos —
 * a chave da organização é usada, e a ausência dela vira erro TIPADO em vez de
 * uma falha genérica que a tela não sabe traduzir.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const embedSpy = vi.fn();
vi.mock("ai", () => ({
  embed: (args: unknown) => embedSpy(args),
}));

// `detectResidualPii` real por padrão; o caso de falha fechada o substitui por
// um retorno "cpf" para provar que o provedor não é chamado.
const anonMock = vi.hoisted(() => ({
  detect: vi.fn(),
  realDetect: null as null | ((text: string) => string | null),
}));
vi.mock("@/lib/ai/anonymize", async () => {
  const real = await vi.importActual<typeof import("@/lib/ai/anonymize")>("@/lib/ai/anonymize");
  anonMock.realDetect = real.detectResidualPii;
  return { ...real, detectResidualPii: (text: string) => anonMock.detect(text) };
});

let chaveMock: () => unknown;
vi.mock("@/lib/ai/embeddings/chave", async () => {
  const real =
    await vi.importActual<typeof import("@/lib/ai/embeddings/chave")>("@/lib/ai/embeddings/chave");
  return {
    ...real,
    // Mockado porque a resposta REAL depende de banco e de `.env.local`, e este
    // arquivo mede qual OBJETO DE MODELO chega em `embed()`. Sem isto ele só
    // passaria em máquina com credencial — refém de algo que não usa.
    resolverChaveDeEmbedding: async () => chaveMock(),
  };
});

import {
  embedText,
  PiiResidualNoEmbeddingError,
  SemChaveDeEmbeddingError,
} from "@/lib/ai/embed";

beforeEach(() => {
  embedSpy.mockReset();
  anonMock.detect.mockReset();
  anonMock.detect.mockImplementation((text: string) => anonMock.realDetect!(text));
  embedSpy.mockResolvedValue({
    // 1536 dimensões: `embedText` assere a dimensão a cada chamada, porque
    // divergir de modelo quebra o recall em SILÊNCIO.
    embedding: Array.from({ length: 1536 }, (_, i) => i / 1536),
    usage: { tokens: 7 },
  });
  chaveMock = () => ({
    apiKey: "sk-da-organizacao",
    baseUrl: null,
    viaGateway: false,
    origem: "credencial_da_organizacao",
    rotulo: "Chave principal",
    avisos: [],
  });
});

describe("embedText", () => {
  it("SEM gateway, usa o provider OpenAI explícito — nunca a string com barra", async () => {
    await embedText("oi", { organizationId: "org-1" });

    const arg = embedSpy.mock.calls[0]?.[0] as { model: unknown; headers?: unknown };
    // String aqui = o gateway resolve = plano anônimo = teto. É o defeito.
    expect(
      typeof arg.model,
      "modelo chegou como string: o gateway vai resolver e cair no plano anônimo",
    ).not.toBe("string");
    expect(arg.model).toBeTypeOf("object");
    // Sem gateway não há tenant para observar: headers não fazem sentido.
    expect(arg.headers).toBeUndefined();
  });

  it("COM gateway, mantém a string (é ele quem roteia) e anexa os headers do tenant", async () => {
    chaveMock = () => ({
      apiKey: null,
      baseUrl: null,
      viaGateway: true,
      origem: "gateway_da_instalacao",
      rotulo: null,
      avisos: [],
    });

    await embedText("oi", { organizationId: "org-1" });

    const arg = embedSpy.mock.calls[0]?.[0] as { model: unknown; headers?: Record<string, string> };
    expect(arg.model).toBe("openai/text-embedding-3-small");
    expect(arg.headers?.["X-AI-Gateway-Tenant-Id"]).toBe("org-1");
  });

  it("devolve a contagem de tokens que o SDK reporta", async () => {
    const r = await embedText("oi", { organizationId: "org-1" });
    expect(r.embedding).toHaveLength(1536);
    expect(r.promptTokens).toBe(7);
  });

  it("organização SEM chave nenhuma vira erro tipado, não uma falha genérica", async () => {
    chaveMock = () => null;

    await expect(embedText("oi", { organizationId: "org-1" })).rejects.toBeInstanceOf(
      SemChaveDeEmbeddingError,
    );
    // E não chega a chamar o SDK: falhar depois de gastar a chamada seria pior.
    expect(embedSpy).not.toHaveBeenCalled();
  });

  it("chave já resolvida NÃO é re-resolvida — indexar 200 trechos decifra a credencial uma vez", async () => {
    let resolucoes = 0;
    chaveMock = () => {
      resolucoes++;
      return {
        apiKey: "sk-x",
        baseUrl: null,
        viaGateway: false,
        origem: "credencial_da_organizacao",
        rotulo: "x",
        avisos: [],
      };
    };

    const chave = {
      apiKey: "sk-x",
      baseUrl: null,
      viaGateway: false,
      origem: "credencial_da_organizacao" as const,
      rotulo: "x",
      avisos: [],
    };
    await embedText("a", { organizationId: "org-1", chave });
    await embedText("b", { organizationId: "org-1", chave });

    expect(resolucoes, "a chave passada por parâmetro foi ignorada e re-resolvida").toBe(0);
    expect(embedSpy).toHaveBeenCalledTimes(2);
  });

  it("dimensão diferente do contrato é ERRO — recall quebrado em silêncio é pior", async () => {
    embedSpy.mockResolvedValue({ embedding: [0.1, 0.2], usage: { tokens: 1 } });

    await expect(embedText("oi", { organizationId: "org-1" })).rejects.toThrow(/1536/);
  });
});

describe("embedText — B-3 / P-2: redação antes do provedor", () => {
  it("redige CPF, CNPJ, telefone, e-mail, CEP e nome antes de chamar o provedor", async () => {
    const sentinelas = [
      "529.982.247-25",
      "52998224725",
      "12.345.678/0001-95",
      "12345678000195",
      "(11) 99999-9999",
      "joana@example.com",
      "12345-678",
      "Joana",
    ];
    const bruto =
      "Cliente Joana, CPF 529.982.247-25 (52998224725), CNPJ 12.345.678/0001-95 " +
      "(12345678000195), telefone (11) 99999-9999, e-mail joana@example.com, CEP 12345-678.";

    await embedText(bruto, { organizationId: "org-1" });

    expect(embedSpy).toHaveBeenCalledTimes(1);
    const arg = embedSpy.mock.calls[0]?.[0] as { value: string };
    for (const sentinela of sentinelas) {
      expect(arg.value, `sentinela vazou para o provedor: ${sentinela}`).not.toContain(sentinela);
    }
    expect(arg.value).toContain("[NOME]");
    expect(arg.value).toContain("[CPF]");
    expect(arg.value).toContain("[CNPJ]");
    expect(arg.value).toContain("[TELEFONE]");
    expect(arg.value).toContain("[EMAIL]");
    expect(arg.value).toContain("[CEP]");
  });

  it("falha fechada: resíduo detectado não chama o provedor nem resolve chave", async () => {
    anonMock.detect.mockImplementation(() => "cpf");

    await expect(
      embedText("CPF 529.982.247-25", { organizationId: "org-1" }),
    ).rejects.toBeInstanceOf(PiiResidualNoEmbeddingError);
    expect(embedSpy).not.toHaveBeenCalled();
  });

  it("mensagem do erro de resíduo não carrega o texto original", async () => {
    anonMock.detect.mockImplementation(() => "cpf");
    try {
      await embedText("segredo 529.982.247-25", { organizationId: "org-1" });
      throw new Error("deveria ter falhado");
    } catch (err) {
      expect(err).toBeInstanceOf(PiiResidualNoEmbeddingError);
      expect((err as Error).message).not.toContain("529.982.247-25");
      expect((err as Error).message).not.toContain("segredo");
    }
  });
});
