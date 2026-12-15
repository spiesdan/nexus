import { describe, expect, it } from "vitest";

import { montarFechamento } from "@/lib/comercial/fechamento";

/**
 * O FECHAMENTO DA CARGA: "Volumes" de cada parada é a soma das quantidades dos
 * itens do pedido — a mesma regra do PDF do pedido. Este teste existe porque
 * uma mutação que remove ou altera o cálculo de `volumesPorPedido` passava
 * sem ser notada (não havia teste unitário direto de `montarFechamento`).
 */

function fakeAdmin(dados: Record<string, unknown[]>) {
  return {
    from(tabela: string) {
      const construtor: Record<string, unknown> = {};
      const cadeia = () => construtor;
      construtor.select = cadeia;
      construtor.eq = cadeia;
      construtor.in = cadeia;
      construtor.order = cadeia;
      construtor.then = (ok: (v: unknown) => unknown) =>
        ok({ data: dados[tabela] ?? [], error: null });
      construtor.maybeSingle = async () => ({ data: null, error: null });
      return construtor;
    },
  } as never;
}

const CARGA = {
  id: "carga-1",
  numero: 42,
  placa: "ABC1D23",
  veiculo_tipo: "Furgão",
  motorista_nome: "João",
  status: "aberta",
};

function parada(order_id: string, sequencia: number) {
  return {
    id: `so-${sequencia}`,
    order_id,
    sequencia,
    status: "em_rota",
    motivo: null,
    entregue_em: null,
    conferido: false,
  };
}

function pedido(id: string, numero: number) {
  return {
    id,
    numero,
    cliente_nome: `Cliente ${numero}`,
    total_cents: 10000,
    condicao_pagamento: "AVISTA",
  };
}

describe("montarFechamento — volumes por pedido", () => {
  it("soma as quantidades dos itens e mantém os volumes próprios de cada parada", async () => {
    const pedidos = await montarFechamento(
      fakeAdmin({
        shipment_orders: [
          parada("o1", 1),
          parada("o2", 2),
          parada("o3", 3),
          parada("o4", 4),
        ],
        commercial_orders: [
          pedido("o1", 1),
          pedido("o2", 2),
          pedido("o3", 3),
          pedido("o4", 4),
        ],
        commercial_order_items: [
          { order_id: "o1", quantidade: 2 },
          { order_id: "o1", quantidade: 3 },
          ...Array.from({ length: 11 }, () => ({ order_id: "o2", quantidade: 1 })),
          // Zero, negativo, nulo e ausente não podem inflar nem reduzir a soma.
          { order_id: "o3", quantidade: 0 },
          { order_id: "o3", quantidade: -4 },
          { order_id: "o3", quantidade: null },
          { order_id: "o3" },
          // o4 não tem nenhum item.
        ],
        financial_receivables: [],
      }),
      "org-1",
      CARGA,
    );

    expect(pedidos.paradas.map((p) => [p.order_id, p.volumes])).toEqual([
      ["o1", 5],
      ["o2", 11],
      ["o3", 0],
      ["o4", 0],
    ]);
  });

  it("pedido sem itens e itens zerados dão 0 Vol, nunca a contagem de linhas", async () => {
    const pedidos = await montarFechamento(
      fakeAdmin({
        shipment_orders: [parada("zerado", 1), parada("vazio", 2)],
        commercial_orders: [pedido("zerado", 10), pedido("vazio", 11)],
        commercial_order_items: [
          { order_id: "zerado", quantidade: 0 },
          { order_id: "zerado", quantidade: 0 },
        ],
        financial_receivables: [],
      }),
      "org-1",
      CARGA,
    );

    expect(pedidos.paradas.map((p) => p.volumes)).toEqual([0, 0]);
  });
});
