import { describe, expect, it } from "vitest";

import {
  codigoEmGrupos,
  telefoneLegivel,
  telefoneMascarado,
} from "@/lib/telefone/formato";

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

describe("telefoneMascarado", () => {
  it("esconde o miolo e deixa DDI, DDD e os quatro últimos", () => {
    expect(telefoneMascarado("+5511987654321")).toBe("+55 11 *****-4321");
  });

  it("mantém o número reconhecível sem expor o miolo", () => {
    const mascarado = telefoneMascarado("+5511987654321");
    expect(mascarado).not.toContain("98765");
    expect(mascarado).toContain("4321");
  });

  it("mascara por completo quando o número é curto demais", () => {
    expect(telefoneMascarado("+5511")).toBe("***");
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
