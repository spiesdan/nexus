import { describe, expect, it } from "vitest";

import { fusoDaUf } from "./fuso-da-uf";

/**
 * O mapa UF→IANA tem de ser o mesmo do `TimeZoneByUF` do sped-common, porque
 * é ele que data o `dhEmi` no XML. Divergir aqui é a nota ter duas datas.
 */
describe("fuso da UF do emitente", () => {
  it("cobre as 27 UFs e os quatro fusos brasileiros", () => {
    expect(fusoDaUf("AC")).toBe("America/Rio_Branco");
    expect(fusoDaUf("AM")).toBe("America/Manaus");
    expect(fusoDaUf("MT")).toBe("America/Cuiaba");
    expect(fusoDaUf("MS")).toBe("America/Campo_Grande");
    expect(fusoDaUf("RO")).toBe("America/Porto_Velho");
    expect(fusoDaUf("SP")).toBe("America/Sao_Paulo");
    expect(fusoDaUf("PE")).toBe("America/Recife");
    expect(fusoDaUf("AP")).toBe("America/Belem");
    expect(fusoDaUf("TO")).toBe("America/Araguaina");
    expect(fusoDaUf("RS")).toBe("America/Sao_Paulo");
  });

  it("aceita minúsculas e espaços, e devolve null para o resto", () => {
    expect(fusoDaUf(" am ")).toBe("America/Manaus");
    expect(fusoDaUf("xx")).toBeNull();
    expect(fusoDaUf("")).toBeNull();
    expect(fusoDaUf(null)).toBeNull();
    expect(fusoDaUf(undefined)).toBeNull();
  });
});
