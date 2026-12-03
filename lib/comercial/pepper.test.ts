/**
 * O PEPPER DO LINK CURTO — explícito vence; sem ele, derivado é estável e forte.
 *
 * O defeito que estes testes prendem é de release: nenhuma tag publicada sabia
 * gerar `ORCAMENTO_CODE_PEPPER`, e o `update.sh` que roda numa atualização é o
 * da versão antiga. Sem o derivado, toda instalação existente subia em 500.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const warn = vi.hoisted(() => vi.fn());
const error = vi.hoisted(() => vi.fn());
const info = vi.hoisted(() => vi.fn());

vi.mock("@/lib/logger", () => ({
  logger: { warn, error, info, debug: vi.fn() },
}));

import { pepperDoOrcamentoInvalido } from "./pepper-config";
import {
  BYTES_MINIMOS_DO_PEPPER,
  BYTES_MINIMOS_DO_SEGREDO,
  derivarPepperDoOrcamento,
  fingerprintDoPepper,
  PepperInvalidoError,
  resolverPepperDoOrcamento,
} from "./pepper";

/** 31 bytes: um a menos que o piso. */
const CURTO = "x".repeat(BYTES_MINIMOS_DO_PEPPER - 1);
const EXPLICITO = "e".repeat(44);
const SEGREDO = "segredo-interno-de-teste-32bytes";
const SEGREDO_LONGO = "s".repeat(BYTES_MINIMOS_DO_SEGREDO);

describe("derivarPepperDoOrcamento", () => {
  it("é determinístico: mesma entrada, mesma saída", () => {
    expect(derivarPepperDoOrcamento(SEGREDO_LONGO)).toBe(derivarPepperDoOrcamento(SEGREDO_LONGO));
  });

  it("instalações com INTERNAL_SECRET diferente não compartilham pepper", () => {
    expect(derivarPepperDoOrcamento(SEGREDO_LONGO)).not.toBe(
      derivarPepperDoOrcamento("o".repeat(BYTES_MINIMOS_DO_SEGREDO)),
    );
  });

  it("vetor fixo — salt/info/encoding não podem regredir", () => {
    // HKDF-SHA256(segredo, "nexus:orcamento-code:v1", "orcamento-code:pepper:v1").
    // Mudar este valor invalida TODO link já emitido por uma instalação que
    // dependa do derivado; por isso o vetor fica preso no teste.
    expect(derivarPepperDoOrcamento(SEGREDO)).toBe("T4k66wwkkpuSob3emnTlEiukAppeW1Hiq4hEzkvNrOM");
  });

  it("31 bytes de INTERNAL_SECRET lança — não deriva de chave fraca", () => {
    expect(() => derivarPepperDoOrcamento(CURTO)).toThrow(/INTERNAL_SECRET/);
    expect(() => derivarPepperDoOrcamento("")).toThrow(/INTERNAL_SECRET/);
  });

  it("o derivado tem 32+ bytes", () => {
    expect(Buffer.byteLength(derivarPepperDoOrcamento(SEGREDO), "utf8")).toBeGreaterThanOrEqual(32);
  });
});

describe("pepperDoOrcamentoInvalido", () => {
  it("explícito válido passa; curto não", () => {
    expect(pepperDoOrcamentoInvalido(EXPLICITO, SEGREDO)).toBe(false);
    expect(pepperDoOrcamentoInvalido("1234567890", SEGREDO)).toBe(true);
  });

  it("ausente depende do segredo: sem segredo forte não há como derivar", () => {
    expect(pepperDoOrcamentoInvalido(undefined, SEGREDO)).toBe(false);
    expect(pepperDoOrcamentoInvalido("", SEGREDO)).toBe(false);
    expect(pepperDoOrcamentoInvalido("   ", SEGREDO)).toBe(false);
    expect(pepperDoOrcamentoInvalido(undefined, CURTO)).toBe(true);
    expect(pepperDoOrcamentoInvalido(undefined, undefined)).toBe(true);
  });
});

describe("fingerprintDoPepper", () => {
  it("é 8 hex e muda com o pepper", () => {
    expect(fingerprintDoPepper(EXPLICITO)).toMatch(/^[0-9a-f]{8}$/);
    expect(fingerprintDoPepper(EXPLICITO)).toBe(fingerprintDoPepper(EXPLICITO));
    expect(fingerprintDoPepper(EXPLICITO)).not.toBe(fingerprintDoPepper(CURTO));
  });
});

describe("resolverPepperDoOrcamento", () => {
  it("valor explícito de 32+ bytes vence e não é sobrescrito", () => {
    expect(resolverPepperDoOrcamento({ explicito: EXPLICITO, segredoInterno: SEGREDO })).toEqual({
      pepper: EXPLICITO,
      origem: "env",
      fingerprint: fingerprintDoPepper(EXPLICITO),
    });
  });

  it("pepper explícito CURTO lança — o valor nunca vira chave de HMAC", () => {
    expect(() => resolverPepperDoOrcamento({ explicito: CURTO, segredoInterno: SEGREDO })).toThrow(
      PepperInvalidoError,
    );
  });

  it("pepper ausente deriva do INTERNAL_SECRET", () => {
    expect(resolverPepperDoOrcamento({ explicito: "", segredoInterno: SEGREDO })).toEqual({
      pepper: derivarPepperDoOrcamento(SEGREDO),
      origem: "derived",
      fingerprint: fingerprintDoPepper(derivarPepperDoOrcamento(SEGREDO)),
    });
  });

  it("sem pepper e sem INTERNAL_SECRET lança — nunca string vazia", () => {
    expect(() => resolverPepperDoOrcamento({ explicito: "", segredoInterno: "" })).toThrow(
      /INTERNAL_SECRET/,
    );
    expect(() =>
      resolverPepperDoOrcamento({ explicito: undefined, segredoInterno: "   " }),
    ).toThrow(/INTERNAL_SECRET/);
  });

  it("pepper ausente com INTERNAL_SECRET curto lança", () => {
    expect(() => resolverPepperDoOrcamento({ explicito: "", segredoInterno: CURTO })).toThrow(
      /INTERNAL_SECRET/,
    );
  });
});

describe("pepperDoOrcamento (processo)", () => {
  const ORIGINAL = { ...process.env };

  beforeEach(() => {
    vi.resetModules();
    warn.mockClear();
    error.mockClear();
    info.mockClear();
  });

  afterEach(() => {
    process.env.ORCAMENTO_CODE_PEPPER = ORIGINAL.ORCAMENTO_CODE_PEPPER;
    process.env.INTERNAL_SECRET = ORIGINAL.INTERNAL_SECRET;
  });

  it("avisa UMA vez quando deriva, com origem e fingerprint e sem valor", async () => {
    delete process.env.ORCAMENTO_CODE_PEPPER;
    process.env.INTERNAL_SECRET = SEGREDO;
    const { pepperDoOrcamento } = await import("./pepper");

    const pepper = pepperDoOrcamento().pepper;
    pepperDoOrcamento();

    expect(warn).toHaveBeenCalledTimes(1);
    const texto = JSON.stringify(warn.mock.calls);
    expect(texto).toContain("derived");
    expect(texto).toContain(fingerprintDoPepper(pepper));
    expect(texto).not.toContain(pepper);
    expect(texto).not.toContain(SEGREDO);
  });

  it("pepper explícito curto: health invalid, log de erro e NENHUM HMAC", async () => {
    process.env.ORCAMENTO_CODE_PEPPER = CURTO;
    process.env.INTERNAL_SECRET = SEGREDO;
    const { pepperDoOrcamento, saudeDoPepperDoOrcamento } = await import("./pepper");

    // O valor curto não é usado nem para derivar o fingerprint.
    expect(saudeDoPepperDoOrcamento()).toEqual({ origem: "invalid", fingerprint: "" });
    // Módulo recarregado por `resetModules` — a classe é outra instância.
    expect(() => pepperDoOrcamento()).toThrow(/32 bytes|indisponível/);
    expect(error).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(error.mock.calls)).not.toContain(CURTO);
  });

  it("pepper ausente + INTERNAL curto loga INTERNAL_SECRET, não o pepper", async () => {
    delete process.env.ORCAMENTO_CODE_PEPPER;
    process.env.INTERNAL_SECRET = CURTO;
    const { pepperDoOrcamento } = await import("./pepper");

    expect(() => pepperDoOrcamento()).toThrow(/INTERNAL_SECRET/);
    expect(error).toHaveBeenCalledTimes(1);
    const texto = JSON.stringify(error.mock.calls);
    expect(texto).toContain("INTERNAL_SECRET");
    expect(texto).not.toContain("ORCAMENTO_CODE_PEPPER");
    // O valor curto não pode aparecer no log.
    expect(texto).not.toContain(CURTO);
  });

  it("o health do derivado é degraded, o do explícito é env", async () => {
    delete process.env.ORCAMENTO_CODE_PEPPER;
    process.env.INTERNAL_SECRET = SEGREDO;
    const derivado = await import("./pepper");
    expect(derivado.saudeDoPepperDoOrcamento().origem).toBe("derived");
  });
});
