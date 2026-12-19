import { describe, expect, it } from "vitest";

import { anonymize, detectResidualPii } from "./index";

const SENTINELAS = {
  cpfFmt: "529.982.247-25",
  cpfCru: "52998224725",
  cnpjFmt: "12.345.678/0001-95",
  cnpjCru: "12345678000195",
  telefone: "(11) 99999-9999",
  email: "joana@example.com",
  cep: "12345-678",
  nome: "Joana",
};

describe("anonymize (B-3 / P-2)", () => {
  it("redige CPF, CNPJ formatado e cru, telefone, e-mail, CEP e nome do dicionário", () => {
    const bruto =
      "Cliente Joana, CPF 529.982.247-25 (também 52998224725), " +
      "CNPJ 12.345.678/0001-95 e 12345678000195, telefone (11) 99999-9999, " +
      "e-mail joana@example.com, CEP 12345-678.";
    const { anonymized, hits } = anonymize(bruto);

    for (const sentinela of Object.values(SENTINELAS)) {
      expect(anonymized, `sentinela vazou: ${sentinela}`).not.toContain(sentinela);
    }
    expect(anonymized).toContain("[NOME]");
    expect(anonymized).toContain("[CPF]");
    expect(anonymized).toContain("[CNPJ]");
    expect(anonymized).toContain("[TELEFONE]");
    expect(anonymized).toContain("[EMAIL]");
    expect(anonymized).toContain("[CEP]");

    const tipos = new Set(hits.map((h) => h.type));
    expect(tipos).toEqual(new Set(["name", "cpf", "cnpj", "phone", "email", "cep"]));
    expect(detectResidualPii(anonymized)).toBeNull();
  });

  it("detectResidualPii acusa CNPJ cru e formatado quando não passou pelo redator", () => {
    expect(detectResidualPii("empresa 12.345.678/0001-95")).toBe("cnpj");
    expect(detectResidualPii("empresa 12345678000195")).toBe("cnpj");
    expect(detectResidualPii("texto limpo sem dado pessoal")).toBeNull();
  });
});
