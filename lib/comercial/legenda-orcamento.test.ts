/**
 * A LEGENDA DO WHATSAPP — o texto que o cliente recebe de fato.
 *
 * O caso que estes testes prendem: o modal e o servidor divergirem (um com
 * "Pedido #N em PDF", outro com outro texto), link de aprovação sumindo em
 * silêncio ou aparecendo em pedido já aprovado, e "null" impresso quando a URL
 * falta.
 */
import { describe, expect, it } from "vitest";

import { legendaDoEnvio } from "./legenda-orcamento";

const URL = "https://app.test/o/ABCDEFGHJKMN";

describe("legendaDoEnvio — orçamento", () => {
  it("traz número, empresa e o link UMA vez, com a frase de aprovação", () => {
    const texto = legendaDoEnvio({
      tipo: "orcamento",
      numero: 19538,
      empresa: "Bill Higiene",
      url: URL,
    });

    expect(texto).toBe(
      "Olá! Segue o orçamento nº 19538 da Bill Higiene, em PDF.\n\n" +
        `Para aprovar online, abra: ${URL}`,
    );
    expect(texto.match(/ABCDEFGHJKMN/g)).toHaveLength(1);
    expect(texto).toContain("Para aprovar online");
  });

  it("sem URL lança — nunca imprime null nem esconde o link", () => {
    expect(() => legendaDoEnvio({ tipo: "orcamento", numero: 1, empresa: "X", url: null })).toThrow(
      /URL de aprovação/,
    );
    expect(() => legendaDoEnvio({ tipo: "orcamento", numero: 1, empresa: "X" })).toThrow(
      /URL de aprovação/,
    );
    expect(() =>
      legendaDoEnvio({ tipo: "orcamento", numero: 1, empresa: "X", url: "   " }),
    ).toThrow(/URL de aprovação/);
  });
});

describe("legendaDoEnvio — pedido", () => {
  it("não tem link nem frase de aprovação, mesmo se uma URL for passada", () => {
    const texto = legendaDoEnvio({
      tipo: "pedido",
      numero: 19538,
      empresa: "Bill Higiene",
      url: URL,
    });

    expect(texto).toBe("Olá! Segue o pedido nº 19538 da Bill Higiene, em PDF.");
    expect(texto).not.toContain(URL);
    expect(texto).not.toContain("/o/");
    expect(texto).not.toContain("aprovar");
  });

  it("interpola empresa e número", () => {
    expect(legendaDoEnvio({ tipo: "pedido", numero: 7, empresa: "Loja do Zé" })).toBe(
      "Olá! Segue o pedido nº 7 da Loja do Zé, em PDF.",
    );
  });
});

describe("legendaDoEnvio — invariantes de texto", () => {
  it("não existe 'Segue o link', 'null' nem emoji", () => {
    const textos = [
      legendaDoEnvio({ tipo: "orcamento", numero: 1, empresa: "A", url: URL }),
      legendaDoEnvio({ tipo: "pedido", numero: 1, empresa: "A" }),
    ];
    for (const texto of textos) {
      expect(texto).not.toContain("Segue o link");
      expect(texto).not.toContain("null");
      expect(texto).not.toMatch(/\p{Extended_Pictographic}/u);
    }
  });
});
