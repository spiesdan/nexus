import { describe, expect, it } from "vitest";

import { eanValido, normalizarEan } from "./ean";

describe("EAN/GTIN — normalização e dígito verificador", () => {
  it("aceita GTIN-8, 12, 13 e 14 válidos", () => {
    for (const ean of [
      "96385074",
      "036000291452",
      "7891234567895",
      "10012345678902",
    ]) {
      expect(eanValido(ean), ean).toBe(true);
    }
  });

  it("recusa dígito verificador errado, tamanho inválido e letras", () => {
    for (const ean of [
      "96385075",
      "036000291453",
      "7891234567890",
      "10012345678903",
      "1234567",
      "123456789",
      "7891234567895x",
      "789 123abc",
      "",
    ]) {
      expect(eanValido(ean), ean).toBe(false);
    }
  });

  it("normaliza espaços, pontos e hífens para só dígitos", () => {
    expect(normalizarEan("789.1234.56789-5")).toBe("7891234567895");
    expect(eanValido("789-1234-567895")).toBe(true);
    expect(normalizarEan(" 963 850 74 ")).toBe("96385074");
  });
});
