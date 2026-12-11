import { describe, expect, it } from "vitest";

import {
  criarControleDeConsultas,
  decidirRetry,
  esperaAntesDaTentativa,
  INTERVALO_POR_CHAVE_MS,
  LIMITE_POR_ORG_POR_MINUTO,
} from "./politica-de-retry";

describe("política de retry do sidecar", () => {
  it("resposta da SEFAZ não retenta, inclusive 656", () => {
    expect(decidirRetry({ corpo: { cstat: "656" }, status: 200, falhaDeTransporte: false })).toBe("parar");
    expect(decidirRetry({ corpo: { cstat: "217" }, status: 422, falhaDeTransporte: false })).toBe("parar");
    expect(decidirRetry({ corpo: { ok: false }, status: 500, falhaDeTransporte: false })).toBe("retentar");
    expect(decidirRetry({ corpo: null, status: null, falhaDeTransporte: true })).toBe("retentar");
  });

  it("o backoff nunca passa de 2 s", () => {
    expect(esperaAntesDaTentativa(1, () => 0)).toBe(250);
    expect(esperaAntesDaTentativa(2, () => 0)).toBe(500);
    expect(esperaAntesDaTentativa(20, () => 0.99)).toBeLessThanOrEqual(2_100);
  });

  it("teto por chave: a segunda consulta em menos de 30 s é bloqueada", () => {
    const c = criarControleDeConsultas();
    expect(c.permitir("org", "chave", 1_000).ok).toBe(true);
    expect(c.permitir("org", "chave", 1_000 + INTERVALO_POR_CHAVE_MS - 1).ok).toBe(false);
    expect(c.permitir("org", "chave", 1_000 + INTERVALO_POR_CHAVE_MS).ok).toBe(true);
  });

  it("teto por organização: a décima primeira consulta no minuto é bloqueada", () => {
    const c = criarControleDeConsultas();
    for (let i = 0; i < LIMITE_POR_ORG_POR_MINUTO; i++) {
      expect(c.permitir("org", `chave-${i}`, 5_000).ok).toBe(true);
    }
    expect(c.permitir("org", "chave-nova", 5_000).ok).toBe(false);
  });

  it("disjuntor abre após 3 falhas de transporte e fecha no sucesso", () => {
    const c = criarControleDeConsultas();
    c.registrarFalhaDeTransporte("org", 10_000);
    c.registrarFalhaDeTransporte("org", 10_001);
    c.registrarFalhaDeTransporte("org", 10_002);
    expect(c.permitir("org", "chave", 10_003).ok).toBe(false);

    c.registrarSucesso("org");
    expect(c.permitir("org", "chave", 10_004).ok).toBe(true);
  });
});
