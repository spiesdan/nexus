// @vitest-environment node
/**
 * A FITA DO FECHAMENTO — cada condição no seu balde de troco.
 *
 * O defeito: "AVISTA" caía em "Pago antecipado". O total estava certo (o pago
 * vem dos recebíveis quitados), mas o rótulo dizia que o cliente já pagou
 * quando ele paga na entrega — quem separa troco lê errado. "PAGO"/"ANTECIPADO"
 * continua sendo o que já entrou.
 */
import { describe, expect, it } from "vitest";

import {
  aCobrarPorCondicao,
  classificarCondicao,
  type ParadaFechamento,
} from "./fechamento-expedicao-pdf";

describe("classificarCondicao", () => {
  it("separa à vista (na entrega) de pago antecipado", () => {
    expect(classificarCondicao("AVISTA")).toBe("À vista (na entrega)");
    expect(classificarCondicao("À VISTA")).toBe("À vista (na entrega)");
    expect(classificarCondicao("a vista")).toBe("À vista (na entrega)");
    expect(classificarCondicao("PAGO ANTECIPADO")).toBe("Pago antecipado");
    expect(classificarCondicao("PAGO")).toBe("Pago antecipado");
  });

  it("mantém os demais baldes como estavam", () => {
    expect(classificarCondicao("PIX")).toBe("PIX");
    expect(classificarCondicao("CARTÃO")).toBe("Cartão");
    expect(classificarCondicao("DINHEIRO")).toBe("Dinheiro");
    expect(classificarCondicao("BOLETO")).toBe("Boleto");
    expect(classificarCondicao("30 DIAS")).toBe("A prazo");
    expect(classificarCondicao("28 DIAS")).toBe("A prazo");
    expect(classificarCondicao(null)).toBe("Outros");
    expect(classificarCondicao("")).toBe("Outros");
  });

  it("pago a vista é pagamento feito, não cobrança na entrega", () => {
    expect(classificarCondicao("PAGO A VISTA")).toBe("Pago antecipado");
  });
});

describe("aCobrarPorCondicao", () => {
  const parada = (condicao: string | null, total: number, pago = 0): ParadaFechamento => ({
    sequencia: 1,
    numero: 1,
    cliente_nome: "Cliente",
    endereco_entrega: null,
    total_cents: total,
    condicao,
    situacao: "na_carga",
    motivo: null,
    entregue_em: null,
    volumes: 1,
    pago_cents: pago,
  });

  it("não mistura à vista com pago antecipado e mantém o total a cobrar", () => {
    const paradas = [parada("AVISTA", 32500), parada("PAGO ANTECIPADO", 28800), parada("PIX", 10000)];

    const grupos = aCobrarPorCondicao(paradas);
    expect(grupos).toEqual([
      { condicao: "À vista (na entrega)", valor_cents: 32500 },
      { condicao: "Pago antecipado", valor_cents: 28800 },
      { condicao: "PIX", valor_cents: 10000 },
    ]);
    // Invariante: agrupar por rótulo não pode mudar o total a cobrar.
    expect(grupos.reduce((s, g) => s + g.valor_cents, 0)).toBe(71300);
  });

  it("pago antecipado abate o a cobrar; devolvido fica fora", () => {
    const paradas = [
      parada("AVISTA", 10000, 4000),
      parada("BOLETO", 5000),
      { ...parada("PIX", 9000), situacao: "devolvido" },
    ];
    const grupos = aCobrarPorCondicao(paradas);
    expect(grupos).toEqual([
      { condicao: "À vista (na entrega)", valor_cents: 6000 },
      { condicao: "Boleto", valor_cents: 5000 },
    ]);
  });
});
