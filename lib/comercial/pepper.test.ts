/**
 * O PEPPER DO LINK CURTO — explícito vence; sem ele, derivado é estável e forte.
 *
 * O defeito que estes testes prendem é de release: nenhuma tag publicada sabia
 * gerar `ORCAMENTO_CODE_PEPPER`, e o `update.sh` que roda numa atualização é o
 * da versão antiga. Sem o derivado, toda instalação existente subia em 500.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const warn = vi.hoisted(() => vi.fn());

vi.mock("@/lib/logger", () => ({
  logger: { warn, info: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

import {
  BYTES_MINIMOS_DO_PEPPER,
  derivarPepperDoOrcamento,
  origemDoPepperDoOrcamento,
  resolverPepperDoOrcamento,
} from "./pepper";

/** 31 bytes: um a menos que o piso. */
const CURTO = "x".repeat(BYTES_MINIMOS_DO_PEPPER - 1);
const EXPLICITO = "e".repeat(44);
const SEGREDO = "segredo-interno-de-teste";

describe("derivarPepperDoOrcamento", () => {
  it("é determinístico: mesma entrada, mesma saída", () => {
    expect(derivarPepperDoOrcamento(SEGREDO)).toBe(derivarPepperDoOrcamento(SEGREDO));
  });

  it("instalações com INTERNAL_SECRET diferente não compartilham pepper", () => {
    expect(derivarPepperDoOrcamento(SEGREDO)).not.toBe(derivarPepperDoOrcamento("outro-segredo"));
  });

  it("vetor fixo — salt/info/encoding não podem regredir", () => {
    // HKDF-SHA256(segredo, "nexus:orcamento-code:v1", "pepper") em base64url.
    // Mudar este valor invalida TODO link já emitido por uma instalação que
    // dependa do derivado; por isso o vetor fica preso no teste.
    expect(derivarPepperDoOrcamento(SEGREDO)).toBe("AyHarCbIq0umb945VUHphxWSuMRawJ9Vh_bdJUw2PLU");
  });

  it("o derivado tem 32+ bytes", () => {
    expect(Buffer.byteLength(derivarPepperDoOrcamento(SEGREDO), "utf8")).toBeGreaterThanOrEqual(32);
  });
});

describe("resolverPepperDoOrcamento", () => {
  it("valor explícito de 32+ bytes vence e não é sobrescrito", () => {
    expect(resolverPepperDoOrcamento({ explicito: EXPLICITO, segredoInterno: SEGREDO })).toEqual({
      pepper: EXPLICITO,
      origem: "env",
    });
  });

  it("31 bytes não serve: cai para o derivado", () => {
    expect(resolverPepperDoOrcamento({ explicito: CURTO, segredoInterno: SEGREDO })).toEqual({
      pepper: derivarPepperDoOrcamento(SEGREDO),
      origem: "derivado",
    });
  });

  it("sem explícito e sem segredo lança — nunca string vazia", () => {
    expect(() => resolverPepperDoOrcamento({ explicito: "", segredoInterno: "" })).toThrow(
      /INTERNAL_SECRET/,
    );
    expect(() =>
      resolverPepperDoOrcamento({ explicito: undefined, segredoInterno: "   " }),
    ).toThrow(/INTERNAL_SECRET/);
  });
});

describe("pepperDoOrcamento (processo)", () => {
  const ORIGINAL = { ...process.env };

  beforeEach(() => {
    vi.resetModules();
  });

  afterEach(() => {
    process.env.ORCAMENTO_CODE_PEPPER = ORIGINAL.ORCAMENTO_CODE_PEPPER;
    process.env.INTERNAL_SECRET = ORIGINAL.INTERNAL_SECRET;
    vi.restoreAllMocks();
  });

  it("avisa UMA vez no processo quando deriva, sem imprimir valor", async () => {
    delete process.env.ORCAMENTO_CODE_PEPPER;
    process.env.INTERNAL_SECRET = SEGREDO;
    warn.mockClear();

    const { pepperDoOrcamento } = await import("./pepper");
    pepperDoOrcamento();
    pepperDoOrcamento();

    const avisos = warn.mock.calls.filter(([msg]) => String(msg).includes("DERIVADO"));
    expect(avisos).toHaveLength(1);
    const texto = JSON.stringify(avisos);
    expect(texto).not.toContain(SEGREDO);
    expect(texto).not.toContain(derivarPepperDoOrcamento(SEGREDO));
  });

  it("origem reflete a env sem derivar", () => {
    process.env.ORCAMENTO_CODE_PEPPER = EXPLICITO;
    expect(origemDoPepperDoOrcamento()).toBe("env");
    process.env.ORCAMENTO_CODE_PEPPER = CURTO;
    expect(origemDoPepperDoOrcamento()).toBe("derivado");
  });
});
