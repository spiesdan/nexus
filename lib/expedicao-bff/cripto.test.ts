import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const ORG_A = "0e0398aa-0000-4000-8000-0000000000a1";
const ORG_B = "0e0398aa-0000-4000-8000-0000000000b1";
const CHAVE_V1 = Buffer.alloc(32, 1).toString("base64");
const CHAVE_V2 = Buffer.alloc(32, 2).toString("base64");

async function modulo() {
  return import("@/lib/expedicao-bff/cripto");
}

describe("cifra da ponte Expedição (AES-256-GCM, AAD=org_id)", () => {
  beforeEach(() => {
    vi.resetModules();
  });
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("cifra/decifra com ida e volta e AAD da MESMA org", async () => {
    vi.stubEnv("EXPEDICAO_CRED_AES_KEYS", JSON.stringify({ v1: CHAVE_V1 }));
    vi.stubEnv("EXPEDICAO_CRED_AES_KID", "v1");
    const { cifrarSegredo, decifrarSegredo, paraBytea, deBytea } = await modulo();

    const segredo = cifrarSegredo("flb_test_segredo-sintetico-0001", ORG_A);
    expect(segredo.kid).toBe("v1");
    expect(segredo.iv).toHaveLength(12);
    expect(segredo.tag).toHaveLength(16);
    expect(segredo.cifra.toString("utf8")).not.toContain("segredo-sintetico");

    const doBanco = deBytea({
      cifrado: paraBytea(segredo).cifrado,
      iv: paraBytea(segredo).iv,
      tag: paraBytea(segredo).tag,
      kid: segredo.kid,
    });
    expect(decifrarSegredo(doBanco, ORG_A)).toBe("flb_test_segredo-sintetico-0001");
  });

  it("AAD de OUTRA organização não decifra (cross-tenant falha fechado)", async () => {
    vi.stubEnv("EXPEDICAO_CRED_AES_KEYS", JSON.stringify({ v1: CHAVE_V1 }));
    const { cifrarSegredo, decifrarSegredo } = await modulo();

    const segredo = cifrarSegredo("segredo-da-org-a", ORG_A);
    expect(() => decifrarSegredo(segredo, ORG_B)).toThrow(
      expect.objectContaining({ name: "CifraInvalidaError" }),
    );
    try {
      decifrarSegredo(segredo, ORG_B);
    } catch (e) {
      expect((e as Error).name).toBe("CifraInvalidaError");
      expect((e as Error).message).not.toContain("segredo-da-org-a");
    }
  });

  it("ciphertext/tag adulterado ou kid desconhecido → CifraInvalidaError sem detalhe", async () => {
    vi.stubEnv("EXPEDICAO_CRED_AES_KEYS", JSON.stringify({ v1: CHAVE_V1 }));
    const { cifrarSegredo, decifrarSegredo } = await modulo();

    const segredo = cifrarSegredo("valor-original", ORG_A);
    const cifraAdulterada = Buffer.from(segredo.cifra);
    cifraAdulterada[0] = (cifraAdulterada[0] ?? 0) ^ 0xff;
    expect(() => decifrarSegredo({ ...segredo, cifra: cifraAdulterada }, ORG_A)).toThrow(
      expect.objectContaining({ name: "CifraInvalidaError" }),
    );
    expect(() => decifrarSegredo({ ...segredo, kid: "kid-que-nao-existe" }, ORG_A)).toThrow(
      expect.objectContaining({ name: "CifraInvalidaError" }),
    );
  });

  it("rotação: segredo gravado com kid antigo continua decifrando depois de trocar o ativo", async () => {
    vi.stubEnv("EXPEDICAO_CRED_AES_KEYS", JSON.stringify({ v1: CHAVE_V1, v2: CHAVE_V2 }));
    vi.stubEnv("EXPEDICAO_CRED_AES_KID", "v1");
    const antigo = await modulo();
    const segredoV1 = antigo.cifrarSegredo("valor-antes-da-rotacao", ORG_A);

    vi.resetModules();
    vi.stubEnv("EXPEDICAO_CRED_AES_KID", "v2");
    const novo = await modulo();
    const segredoV2 = novo.cifrarSegredo("valor-depois-da-rotacao", ORG_A);
    expect(segredoV1.kid).toBe("v1");
    expect(segredoV2.kid).toBe("v2");
    expect(novo.decifrarSegredo(segredoV1, ORG_A)).toBe("valor-antes-da-rotacao");
    expect(novo.decifrarSegredo(segredoV2, ORG_A)).toBe("valor-depois-da-rotacao");
  });

  it("sem chave configurada falha fechado (não grava plaintext nem cai em default)", async () => {
    vi.stubEnv("EXPEDICAO_CRED_AES_KEYS", "");
    const { cifrarSegredo, decifrarSegredo, cifraDisponivel } = await modulo();
    expect(cifraDisponivel()).toBe(false);
    expect(() => cifrarSegredo("x", ORG_A)).toThrow(
      expect.objectContaining({ name: "CriptoIndisponivelError" }),
    );
    expect(() =>
      decifrarSegredo({ cifra: Buffer.from("01234567"), iv: Buffer.alloc(12), tag: Buffer.alloc(16), kid: "v1" }, ORG_A),
    ).toThrow(expect.objectContaining({ name: "CriptoIndisponivelError" }));
  });

  it("chave com tamanho errado ou JSON inválido → CriptoIndisponivelError", async () => {
    vi.stubEnv("EXPEDICAO_CRED_AES_KEYS", "nao-e-json");
    const { cifrarSegredo } = await modulo();
    expect(() => cifrarSegredo("x", ORG_A)).toThrow(
      expect.objectContaining({ name: "CriptoIndisponivelError" }),
    );

    vi.resetModules();
    vi.stubEnv("EXPEDICAO_CRED_AES_KEYS", JSON.stringify({ v1: Buffer.alloc(16, 1).toString("base64") }));
    const curto = await modulo();
    expect(() => curto.cifrarSegredo("x", ORG_A)).toThrow(
      expect.objectContaining({ name: "CriptoIndisponivelError" }),
    );
  });

  it("AAD vazio é recusado — org nunca é opcional na cifra", async () => {
    vi.stubEnv("EXPEDICAO_CRED_AES_KEYS", JSON.stringify({ v1: CHAVE_V1 }));
    const { cifrarSegredo } = await modulo();
    expect(() => cifrarSegredo("x", "")).toThrow(
      expect.objectContaining({ name: "CriptoIndisponivelError" }),
    );
  });

  it("token de rota é opaco, aleatório e com 43 chars base64url", async () => {
    vi.stubEnv("EXPEDICAO_CRED_AES_KEYS", JSON.stringify({ v1: CHAVE_V1 }));
    const { gerarTokenRota, ultimos4 } = await modulo();
    const a = gerarTokenRota();
    const b = gerarTokenRota();
    expect(a).not.toBe(b);
    expect(a).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(ultimos4("flb_test_abcdef")).toBe("cdef");
    expect(ultimos4("abc")).toBe("abc");
  });
});
