/**
 * O NOME DO PDF — prefixo pelo status, zero à esquerda sem truncar.
 */
import { describe, expect, it } from "vitest";

import { nomeDoArquivoPdf } from "./nome-do-pdf";

describe("nomeDoArquivoPdf", () => {
  it("rascunho e em_analise são ORC", () => {
    expect(nomeDoArquivoPdf("rascunho", 70027)).toBe("ORC-70027.pdf");
    expect(nomeDoArquivoPdf("em_analise", 70027)).toBe("ORC-70027.pdf");
  });

  it("status de pedido são PED, inclusive cancelado", () => {
    for (const status of [
      "aprovado",
      "faturado",
      "concluido",
      "expedido",
      "entregue",
      "cancelado",
    ]) {
      expect(nomeDoArquivoPdf(status, 70027)).toBe("PED-70027.pdf");
    }
  });

  it("completa até 4 dígitos e não trunca número maior", () => {
    expect(nomeDoArquivoPdf("rascunho", 1)).toBe("ORC-0001.pdf");
    expect(nomeDoArquivoPdf("aprovado", 7)).toBe("PED-0007.pdf");
    expect(nomeDoArquivoPdf("aprovado", 12345)).toBe("PED-12345.pdf");
    expect(nomeDoArquivoPdf("rascunho", 70027)).toBe("ORC-70027.pdf");
  });
});
