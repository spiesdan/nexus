import { describe, expect, it } from "vitest";

import { codigoEmGrupos, telefoneLegivel } from "@/lib/telefone/formato";

describe("telefoneLegivel", () => {
  it("formata celular brasileiro com o nono dígito", () => {
    expect(telefoneLegivel("+5511987654321")).toBe("+55 11 98765-4321");
  });

  it("formata fixo brasileiro de oito dígitos", () => {
    expect(telefoneLegivel("+551133445566")).toBe("+55 11 3344-5566");
  });

  it("não inventa formato para número fora do Brasil", () => {
    expect(telefoneLegivel("+14155552671")).toBe("+1 41 5555 2671");
  });

  it("devolve o valor original quando não há dígitos suficientes", () => {
    expect(telefoneLegivel("abc")).toBe("abc");
  });
});

describe("codigoEmGrupos", () => {
  it("separa os seis dígitos para leitura", () => {
    expect(codigoEmGrupos("123456")).toBe("123 456");
  });

  it("não mexe em código de tamanho inesperado", () => {
    expect(codigoEmGrupos("12345")).toBe("12345");
  });
});
