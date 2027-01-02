import { describe, expect, it } from "vitest";

import { FUSO_PADRAO, fusoOuPadrao, fusoValido } from "./fusos";

describe("fusoOuPadrao", () => {
  it("mantém fuso IANA válido (preservando a grafia canônica)", () => {
    expect(fusoOuPadrao("America/Manaus")).toBe("America/Manaus");
    expect(fusoOuPadrao("  UTC  ")).toBe("UTC");
  });

  it("cai em FUSO_PADRAO para ausente, vazio, não-string ou inválido", () => {
    for (const valor of [undefined, null, "", "   ", 123, {}, "Asuncion", "America/Asunción"]) {
      expect(fusoOuPadrao(valor), String(valor)).toBe(FUSO_PADRAO);
    }
  });

  it("fusoValido pergunta ao runtime, não a uma lista fixa", () => {
    expect(fusoValido("America/Sao_Paulo")).toBe(true);
    expect(fusoValido("Nao/Existe")).toBe(false);
  });
});
