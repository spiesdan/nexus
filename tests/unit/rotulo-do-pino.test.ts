import { describe, expect, it } from "vitest";

import {
  rotuloDaFonte,
  rotuloDaFonteEPrecisao,
  rotuloDaPrecisao,
} from "@/lib/rotas/rotulo-do-pino";

/**
 * "PORTA" É O QUE O PINO É; "6 m" É O QUANTO ELE SABE.
 *
 * A Carga 062 tinha o pino no lugar certo, mas a tela só dizia "Pino
 * confirmado". O vocabulário abaixo é o que a lista, o popup e o detalhe
 * mostram — e o que entra no nome acessível do pino. Aproximado continua
 * "Pino de rua/bairro/cidade"; sem coordenada fica para o bloco próprio.
 */
describe("rótulo da fonte do pino", () => {
  it("entrada, manual e cnefe são Porta", () => {
    expect(rotuloDaFonte("entrada")).toBe("Porta");
    expect(rotuloDaFonte("manual")).toBe("Porta");
    expect(rotuloDaFonte("cnefe")).toBe("Porta");
  });

  it("nominatim mantém o vocabulário de aproximação", () => {
    expect(rotuloDaFonte("nominatim:rua")).toBe("Pino de rua");
    expect(rotuloDaFonte("nominatim:bairro")).toBe("Pino de bairro");
    expect(rotuloDaFonte("nominatim:cidade")).toBe("Pino de cidade");
  });

  it("fonte desconhecida ou ausente não inventa rótulo", () => {
    expect(rotuloDaFonte(null)).toBeNull();
    expect(rotuloDaFonte(undefined)).toBeNull();
    expect(rotuloDaFonte("")).toBeNull();
    expect(rotuloDaFonte("nominatim:numero")).toBeNull();
    expect(rotuloDaFonte("outro")).toBeNull();
  });
});

describe("rótulo da precisão", () => {
  it("metros viram a leitura da operação", () => {
    expect(rotuloDaPrecisao(6)).toBe("6 m");
    expect(rotuloDaPrecisao(6.4)).toBe("6 m");
    expect(rotuloDaPrecisao(6.6)).toBe("7 m");
    expect(rotuloDaPrecisao(0.4)).toBe("1 m");
  });

  it("sem número não vira 0 m nem estimativa", () => {
    expect(rotuloDaPrecisao(null)).toBeNull();
    expect(rotuloDaPrecisao(undefined)).toBeNull();
    expect(rotuloDaPrecisao(0)).toBeNull();
    expect(rotuloDaPrecisao(-3)).toBeNull();
    expect(rotuloDaPrecisao(Number.NaN)).toBeNull();
    expect(rotuloDaPrecisao(Number.POSITIVE_INFINITY)).toBeNull();
  });

  it("a frase da parada junta o que existe, sem separador sobrando", () => {
    expect(rotuloDaFonteEPrecisao("entrada", 6)).toBe("Porta · 6 m");
    expect(rotuloDaFonteEPrecisao("entrada", null)).toBe("Porta");
    expect(rotuloDaFonteEPrecisao(null, 6)).toBe("6 m");
    expect(rotuloDaFonteEPrecisao("nominatim:rua", null)).toBe("Pino de rua");
    expect(rotuloDaFonteEPrecisao(null, null)).toBeNull();
  });
});
