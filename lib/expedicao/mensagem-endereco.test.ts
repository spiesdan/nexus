import { describe, expect, it } from "vitest";

import {
  mensagemDePedidoSemEndereco,
  mensagemDePedidosSemEndereco,
} from "./mensagem-endereco";

/**
 * A RÉGUA DE ERROS (Design UX, 3.11.2) — frases copiadas ao pé da letra.
 * Sujeito (PED) + campo + ação; nada de "Pedido sem endereço completo" mudo.
 */
function pedido(numero: number, campos: string[]): {
  order_id: string;
  numero: number;
  campos_faltando: string[];
  motivo: string;
} {
  return { order_id: `o-${numero}`, numero, campos_faltando: campos, motivo: "x" };
}

describe("mensagem do gate de endereço", () => {
  it("falta logradouro", () => {
    expect(mensagemDePedidoSemEndereco(pedido(19878, ["logradouro"]))).toBe(
      "PED-019878: falta o logradouro (rua) — complete no cadastro do cliente.",
    );
  });

  it("falta cidade ou CEP (nunca 'falta CEP' isolado)", () => {
    expect(mensagemDePedidoSemEndereco(pedido(19878, ["cidade"]))).toBe(
      "PED-019878: falta a cidade ou o CEP — complete no cadastro do cliente.",
    );
  });

  it("faltam os dois", () => {
    expect(mensagemDePedidoSemEndereco(pedido(19878, ["logradouro", "cidade"]))).toBe(
      "PED-019878: faltam o logradouro (rua) e a cidade ou o CEP — complete no cadastro do cliente.",
    );
  });

  it("três pedidos: nomeia cada um e diz que nenhum entrou", () => {
    expect(
      mensagemDePedidosSemEndereco([
        pedido(19878, ["logradouro"]),
        pedido(19879, ["cidade"]),
        pedido(19880, ["logradouro", "cidade"]),
      ]),
    ).toBe(
      "3 pedidos sem endereço completo: PED-019878 (falta logradouro), PED-019879 (falta cidade ou CEP), PED-019880 (faltam logradouro e cidade/CEP). Nenhum foi incluído — corrija os cadastros e tente de novo.",
    );
  });

  it("lista longa: total + os três primeiros", () => {
    expect(
      mensagemDePedidosSemEndereco([
        pedido(19878, ["logradouro"]),
        pedido(19879, ["logradouro"]),
        pedido(19880, ["logradouro"]),
        pedido(19881, ["logradouro"]),
      ]),
    ).toBe(
      "4 pedidos sem endereço completo. Os primeiros são: PED-019878, PED-019879, PED-019880. Nenhum foi incluído — corrija os cadastros e tente de novo.",
    );
  });

  it("não usa as frases proibidas", () => {
    const texto = mensagemDePedidosSemEndereco([pedido(19878, ["logradouro"])]);
    expect(texto).not.toContain("Dados inválidos");
    expect(texto).not.toContain("Um dos");
    expect(texto).not.toContain("Pedido sem endereço de entrega completo");
  });
});
