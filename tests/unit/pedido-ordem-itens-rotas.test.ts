/**
 * A ORDEM DOS ITENS NA API — leitura e duplicação.
 *
 * `posicao` asc = ordem de exibição (topo → base). O GET do detalhe precisa
 * devolver os itens nessa ordem; a duplicação precisa ler essa mesma ordem e
 * repassá-la ao serviço de criação sem inverter nada (o novo pedido nasce com
 * a mesma ordem visual do original).
 */
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { createClient } from "@/lib/supabase/server";
import { requireRole } from "@/lib/auth/require-role";

const criarPedidoComercialMock = vi.hoisted(() => vi.fn());

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn(() => ({})) }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/lib/comercial/criar-pedido", () => ({
  criarPedidoComercial: criarPedidoComercialMock,
}));

import { GET } from "@/app/api/v1/commercial-orders/[id]/route";
import { POST as DUPLICAR } from "@/app/api/v1/commercial-orders/[id]/duplicar/route";

const ORG = "11111111-1111-4111-8111-111111111111";
const PEDIDO = "22222222-2222-4222-8222-222222222222";

const PEDIDO_BASE = {
  id: PEDIDO,
  organization_id: ORG,
  numero: 100,
  contact_id: null,
  cliente_nome: "Cliente Ordem",
  cliente_documento: null,
  vendedor_user_id: null,
  origem: "vendedor",
  moeda: "BRL",
  condicao_pagamento: null,
  observacoes: null,
  obs_interna: null,
  endereco_entrega: null,
  transportadora_nome: null,
  modalidade_frete: "retirada",
  desconto_cents: 0,
  desconto_pct: null,
  subtotal_cents: 600,
  frete_cents: 0,
  total_cents: 600,
  status: "rascunho",
  created_at: "2026-12-18T12:00:00.000Z",
};

// Ordem visual topo → base: C (mais novo) primeiro, A por último.
const ITENS = [
  {
    id: "i-C",
    order_id: PEDIDO,
    organization_id: ORG,
    product_id: "p-C",
    produto_codigo: "C",
    produto_nome: "C",
    quantidade: 1,
    preco_unit_cents: 300,
    desconto_pct: 0,
    subtotal_cents: 300,
    posicao: 0,
  },
  {
    id: "i-B",
    order_id: PEDIDO,
    organization_id: ORG,
    product_id: "p-B",
    produto_codigo: "B",
    produto_nome: "B",
    quantidade: 1,
    preco_unit_cents: 200,
    desconto_pct: 0,
    subtotal_cents: 200,
    posicao: 1,
  },
  {
    id: "i-A",
    order_id: PEDIDO,
    organization_id: ORG,
    product_id: "p-A",
    produto_codigo: "A",
    produto_nome: "A",
    quantidade: 1,
    preco_unit_cents: 100,
    desconto_pct: 0,
    subtotal_cents: 100,
    posicao: 2,
  },
];

const PRODUTOS = ITENS.map((i) => ({
  id: i.product_id,
  organization_id: ORG,
  preco_cents: i.preco_unit_cents,
  quantidade: 10,
  controla_estoque: false,
  codigo: i.produto_codigo,
}));

function fakeSupabase() {
  const ordens: { tabela: string; coluna: string; opts: unknown }[] = [];
  const client = {
    from(tabela: string) {
      const chain: Record<string, unknown> = {
        select: () => chain,
        eq: () => chain,
        in: () => chain,
        not: () => chain,
        limit: () => chain,
        order: (coluna: string, opts?: unknown) => {
          ordens.push({ tabela, coluna, opts });
          return chain;
        },
        maybeSingle: () =>
          Promise.resolve({
            data: tabela === "commercial_orders" ? PEDIDO_BASE : null,
            error: null,
          }),
        single: () =>
          Promise.resolve({
            data: tabela === "commercial_orders" ? PEDIDO_BASE : null,
            error: null,
          }),
        then: (resolve: (r: unknown) => void) => {
          let data: unknown[] = [];
          if (tabela === "commercial_order_items") {
            data = [...ITENS].sort((a, b) => a.posicao - b.posicao);
          } else if (tabela === "catalog_products") {
            data = PRODUTOS;
          }
          return resolve({ data, error: null });
        },
      };
      return chain;
    },
  };
  return { client: client as never, ordens };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(requireRole).mockResolvedValue({
    ok: true,
    org: { orgId: ORG },
    user: { id: "u-1" },
  } as never);
});

describe("ordem dos itens na leitura e na duplicação", () => {
  it("GET do detalhe ordena por posicao ascendente e devolve topo → base", async () => {
    const { client, ordens } = fakeSupabase();
    vi.mocked(createClient).mockResolvedValue(client);
    const res = await GET(
      new NextRequest(`http://x/api/v1/commercial-orders/${PEDIDO}`),
      { params: Promise.resolve({ id: PEDIDO }) },
    );
    expect(res.status).toBe(200);
    const corpo = (await res.json()) as {
      data: { itens: Array<{ id: string; posicao: number }> };
    };
    expect(corpo.data.itens.map((i) => i.id)).toEqual(["i-C", "i-B", "i-A"]);
    const chamada = ordens.find((o) => o.tabela === "commercial_order_items");
    expect(chamada?.coluna).toBe("posicao");
    expect(chamada?.opts).toBeUndefined();
  });

  it("duplicar lê a ordem visual asc e repassa a mesma ordem ao criar", async () => {
    const { client, ordens } = fakeSupabase();
    vi.mocked(createClient).mockResolvedValue(client);
    criarPedidoComercialMock.mockResolvedValue({
      ok: true,
      pedido: { id: "pedido-novo" },
    });
    const res = await DUPLICAR(
      new NextRequest(`http://x/api/v1/commercial-orders/${PEDIDO}/duplicar`, {
        method: "POST",
      }),
      { params: Promise.resolve({ id: PEDIDO }) },
    );
    expect(res.status).toBe(201);
    const chamadaCriar = criarPedidoComercialMock.mock.calls[0]!;
    const entrada = chamadaCriar[3] as { itens: Array<{ product_id: string }> };
    expect(entrada.itens.map((i) => i.product_id)).toEqual(["p-C", "p-B", "p-A"]);
    const chamadaItens = ordens.find((o) => o.tabela === "commercial_order_items");
    expect(chamadaItens?.coluna).toBe("posicao");
    expect(chamadaItens?.opts).toBeUndefined();
  });
});
