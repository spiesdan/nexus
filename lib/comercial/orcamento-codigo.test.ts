/**
 * O CÓDIGO CURTO — 12 chars Crockford, determinístico, parser estrito.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  classificarSegmento,
  codigoDoOrcamento,
  gerarSementeDoOrcamento,
  hashDoCodigo,
  normalizarCodigo,
  TAMANHO_DO_CODIGO,
} from "./orcamento-codigo";

const PEPPER = "x".repeat(44);
const PEDIDO = "11111111-1111-4111-8111-111111111111";

beforeAll(() => {
  process.env.ORCAMENTO_CODE_PEPPER = PEPPER;
});
afterAll(() => {
  delete process.env.ORCAMENTO_CODE_PEPPER;
});

const SEMENTE = "a".repeat(32);

describe("codigoDoOrcamento", () => {
  it("gera 12 chars Crockford e é determinístico por pedido+semente", () => {
    const a = codigoDoOrcamento(PEDIDO, SEMENTE);
    expect(a).toHaveLength(TAMANHO_DO_CODIGO);
    expect(a).toMatch(/^[0-9A-HJKMNP-TV-Z]{12}$/);
    expect(codigoDoOrcamento(PEDIDO, SEMENTE)).toBe(a);
    expect(codigoDoOrcamento(PEDIDO, "b".repeat(32))).not.toBe(a);
    expect(codigoDoOrcamento("outro-pedido", SEMENTE)).not.toBe(a);
  });

  it("a semente é aleatória, 32 hex, sem contador", () => {
    const a = gerarSementeDoOrcamento();
    expect(a).toMatch(/^[0-9a-f]{32}$/);
    expect(gerarSementeDoOrcamento()).not.toBe(a);
  });

  it("o path cabe em 16 chars e a URL de teste em 45", () => {
    const codigo = codigoDoOrcamento(PEDIDO, SEMENTE);
    expect(`/o/${codigo}`).toHaveLength(15);
    expect(`https://app.test/o/${codigo}`.length).toBeLessThanOrEqual(45);
  });

  it("sem pepper explícito, usa o pepper derivado do INTERNAL_SECRET (estável)", () => {
    const seguroAnterior = process.env.INTERNAL_SECRET;
    process.env.INTERNAL_SECRET = "s".repeat(32);
    delete process.env.ORCAMENTO_CODE_PEPPER;

    const derivado = codigoDoOrcamento(PEDIDO, SEMENTE);
    expect(codigoDoOrcamento(PEDIDO, SEMENTE)).toBe(derivado);

    // O explícito vence o derivado: o mesmo pedido muda de código.
    process.env.ORCAMENTO_CODE_PEPPER = PEPPER;
    expect(codigoDoOrcamento(PEDIDO, SEMENTE)).not.toBe(derivado);

    process.env.INTERNAL_SECRET = seguroAnterior;
  });

  it("pepper explícito curto NÃO gera código — nenhum HMAC com o valor curto", () => {
    const pepperAnterior = process.env.ORCAMENTO_CODE_PEPPER;
    process.env.ORCAMENTO_CODE_PEPPER = "curto";
    expect(() => codigoDoOrcamento(PEDIDO, SEMENTE)).toThrow(/32 bytes|indisponível/);
    process.env.ORCAMENTO_CODE_PEPPER = pepperAnterior;
  });

  it("sem pepper e sem INTERNAL_SECRET lança — nunca chave vazia", () => {
    const pepperAnterior = process.env.ORCAMENTO_CODE_PEPPER;
    const seguroAnterior = process.env.INTERNAL_SECRET;
    delete process.env.ORCAMENTO_CODE_PEPPER;
    delete process.env.INTERNAL_SECRET;

    expect(() => codigoDoOrcamento(PEDIDO, SEMENTE)).toThrow(/INTERNAL_SECRET/);

    process.env.ORCAMENTO_CODE_PEPPER = pepperAnterior;
    process.env.INTERNAL_SECRET = seguroAnterior;
  });
});

describe("hashDoCodigo", () => {
  it("é 64 hex e muda com o código", () => {
    const um = hashDoCodigo("ABCDEFGHJKMN");
    expect(um).toMatch(/^[0-9a-f]{64}$/);
    expect(hashDoCodigo("ABCDEFGHJKMN")).toBe(um);
    expect(hashDoCodigo("ABCDEFGHJKMP")).not.toBe(um);
  });

  it("canonicaliza aliases Crockford na derivação", () => {
    expect(normalizarCodigo("abcdifghjkmn")).toBe("ABCD1FGHJKMN");
    expect(hashDoCodigo("abcdifghjkmn")).toBe(hashDoCodigo("ABCD1FGHJKMN"));
  });
});

describe("classificarSegmento — um parser por formato, sem fallback", () => {
  it("v1. vai só para o v1", () => {
    expect(classificarSegmento("v1.eyJvIjoieCJ9.abc")).toEqual({
      tipo: "v1",
      valor: "v1.eyJvIjoieCJ9.abc",
    });
    expect(classificarSegmento("v1.")).toEqual({ tipo: "v1", valor: "v1." });
  });

  it("12 chars canônicos são código", () => {
    expect(classificarSegmento("ABCDEFGHJKMN")).toEqual({
      tipo: "codigo",
      codigo: "ABCDEFGHJKMN",
    });
  });

  it("formatos ambíguos ou tortos são inválidos", () => {
    for (const s of [
      "abcdefghjkmn", // minúsculas
      "ABCDEFGHIKMN", // I
      "ABCDEFGHLKMN", // L
      "ABCDEFGHOKMN", // O
      "ABCDEFGHUKMN", // U
      "ABCDEFGHJKM", // 11
      "ABCDEFGHJKMNX", // 13
      "ABCD-EFGHJKMN",
      "ABCD.EFGHJKMN",
      "ABCD EFGHJKMN",
      "v1.ABCDEFGHJKMN",
      "ｖ1.ABCDEFGHJKMN",
      "",
    ]) {
      if (s.startsWith("v1.")) {
        expect(classificarSegmento(s)?.tipo).toBe("v1");
      } else {
        expect(classificarSegmento(s), s).toBeNull();
      }
    }
  });
});
