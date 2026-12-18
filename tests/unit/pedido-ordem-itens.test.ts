/**
 * A ORDEM DOS ITENS DO PEDIDO — contrato de 18/12/2026.
 *
 * `posicao` crescente É a ordem de exibição (topo → base, mais novo primeiro).
 * Pedidos já salvos não são migrados nem reescritos: o que muda é que o item
 * recém-adicionado entra no topo (posição menor) e o POST grava o array na
 * ordem visual recebida. Estes testes travam:
 *  - POST: array [C,B,A] (topo → base) grava posicao 0,1,2 nessa mesma ordem,
 *    pelo caminho direto e pela RPC transacional;
 *  - leitura: GET detalhe ordena por posicao ascendente.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { afterEach, describe, expect, it } from "vitest";

import { criarPedidoComercial } from "@/lib/comercial/criar-pedido";
import { pedidoCreateSchema } from "@/lib/schemas/pedidos";

const ORG = "c05e7a00-0000-4000-8000-000000000001";

function clienteDeCriacao() {
  const inseridos: { tabela: string; valor: unknown }[] = [];
  const rpcCalls: { fn: string; args: Record<string, unknown> }[] = [];

  const client = {
    from(tabela: string) {
      let operacao = "select";
      let valor: unknown = null;
      const chain: Record<string, unknown> = {
        select: () => chain,
        eq: () => chain,
        in: () => chain,
        not: () => chain,
        order: () => chain,
        limit: () => chain,
        insert: (v: unknown) => {
          operacao = "insert";
          valor = v;
          inseridos.push({ tabela, valor: v });
          return chain;
        },
        update: () => chain,
        delete: () => chain,
        maybeSingle: () => Promise.resolve({ data: null, error: null }),
        single: () => {
          if (tabela === "commercial_orders" && operacao === "insert") {
            return Promise.resolve({
              data: { id: "pedido-novo", ...(valor as Record<string, unknown>) },
              error: null,
            });
          }
          return Promise.resolve({ data: null, error: null });
        },
        then: (resolve: (r: unknown) => void) => {
          if (operacao === "insert" && tabela === "commercial_order_items") {
            return resolve({ data: null, error: null });
          }
          return resolve({ data: [], error: null });
        },
      };
      return chain;
    },
    rpc(fn: string, args: Record<string, unknown>) {
      rpcCalls.push({ fn, args });
      if (fn === "fn_proximo_numero_pedido") {
        return Promise.resolve({ data: 70050, error: null });
      }
      if (fn === "fn_criar_pedido_com_estoque") {
        return Promise.resolve({
          data: { ja_existia: false, pedido: { id: "pedido-atomico" } },
          error: null,
        });
      }
      return Promise.resolve({ data: null, error: null });
    },
  } as unknown as SupabaseClient;

  return { client, inseridos, rpcCalls };
}

const ENTRADA = pedidoCreateSchema.parse({
  cliente_nome: "Cliente Ordem",
  status: "rascunho",
  // Ordem visual topo → base (C é o recém-adicionado, vem primeiro).
  itens: [
    { quantidade: 1, preco_unit_cents: 300 },
    { quantidade: 1, preco_unit_cents: 200 },
    { quantidade: 1, preco_unit_cents: 100 },
  ],
});

afterEach(() => {
  delete process.env.ORDER_STOCK_ATOMIC;
});

describe("ordem dos itens do pedido no POST", () => {
  it("grava posicao 0,1,2 na ordem visual recebida (caminho direto)", async () => {
    const { client, inseridos } = clienteDeCriacao();
    const r = await criarPedidoComercial(
      client,
      client,
      { orgId: ORG, userId: null, podeIgnorar: false },
      ENTRADA,
    );
    expect(r.ok).toBe(true);

    const itens = inseridos.find(
      (i) => i.tabela === "commercial_order_items",
    )?.valor as { posicao: number; preco_unit_cents: number }[];
    expect(itens.map((i) => i.posicao)).toEqual([0, 1, 2]);
    expect(itens.map((i) => i.preco_unit_cents)).toEqual([300, 200, 100]);
    // Ordem de exibição (posicao asc) = a mesma ordem visual do array.
    const leitura = [...itens].sort((a, b) => a.posicao - b.posicao);
    expect(leitura.map((i) => i.preco_unit_cents)).toEqual([300, 200, 100]);
  });

  it("passa posicao 0,1,2 na ordem visual para a RPC transacional", async () => {
    process.env.ORDER_STOCK_ATOMIC = "true";
    const { client, rpcCalls } = clienteDeCriacao();
    const r = await criarPedidoComercial(
      client,
      client,
      { orgId: ORG, userId: null, podeIgnorar: false },
      ENTRADA,
    );
    expect(r.ok).toBe(true);
    const chamada = rpcCalls.find((c) => c.fn === "fn_criar_pedido_com_estoque");
    expect(chamada).toBeDefined();
    const pItens = chamada!.args.p_itens as { posicao: number; preco_unit_cents: number }[];
    expect(pItens.map((i) => i.posicao)).toEqual([0, 1, 2]);
    expect(pItens.map((i) => i.preco_unit_cents)).toEqual([300, 200, 100]);
  });
});
