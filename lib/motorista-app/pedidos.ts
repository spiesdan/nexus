/**
 * Projeção de pedidos para o app motorista (GET orders / GET orders/:id).
 *
 * Sem `payload` Fleetbase e sem dados de outro cliente/motorista: só o pedido
 * comercial do `shipment_orders` atribuído, seus itens e o metadado da foto.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

export interface LinhaShipmentOrder {
  id: string;
  shipment_id: string;
  order_id: string;
  status: string;
  sequencia: number;
  destination_id: string | null;
}

export interface PedidoProjecao {
  order_id: string;
  shipment_order_id: string;
  shipment_id: string;
  numero: number | null;
  cliente_nome: string | null;
  status: string;
  endereco_entrega: string | null;
  total_cents: number | null;
  itens: Array<{
    produto_codigo: string | null;
    produto_nome: string | null;
    quantidade: number;
    preco_unit_cents: number | null;
  }>;
  proof: { id: string; created_at: string } | null;
}

export async function projetarPedidos(
  admin: SupabaseClient,
  organizationId: string,
  linhas: LinhaShipmentOrder[],
): Promise<PedidoProjecao[]> {
  if (linhas.length === 0) return [];
  const idsPedidos = [...new Set(linhas.map((l) => l.order_id))];

  const [pedidosRes, itensRes, provasRes] = await Promise.all([
    admin
      .from("commercial_orders")
      .select("id, numero, cliente_nome, status, endereco_entrega, total_cents")
      .eq("organization_id", organizationId)
      .in("id", idsPedidos),
    admin
      .from("commercial_order_items")
      .select("order_id, produto_codigo, produto_nome, quantidade, preco_unit_cents")
      .eq("organization_id", organizationId)
      .in("order_id", idsPedidos)
      .order("posicao", { ascending: true }),
    admin
      .from("shipment_proofs")
      .select("id, order_id, created_at")
      .eq("organization_id", organizationId)
      .in("order_id", idsPedidos),
  ]);

  const pedidos = new Map(
    ((pedidosRes.data ?? []) as unknown as Array<{
      id: string;
      numero: number;
      cliente_nome: string | null;
      status: string;
      endereco_entrega: string | null;
      total_cents: number;
    }>).map((p) => [p.id, p]),
  );
  const itensPorPedido = new Map<
    string,
    Array<{
      produto_codigo: string | null;
      produto_nome: string | null;
      quantidade: number;
      preco_unit_cents: number | null;
    }>
  >();
  for (const it of (itensRes.data ?? []) as unknown as Array<{
    order_id: string;
    produto_codigo: string | null;
    produto_nome: string | null;
    quantidade: number;
    preco_unit_cents: number | null;
  }>) {
    const lista = itensPorPedido.get(it.order_id) ?? [];
    lista.push({
      produto_codigo: it.produto_codigo,
      produto_nome: it.produto_nome,
      quantidade: Number(it.quantidade ?? 0),
      preco_unit_cents: it.preco_unit_cents ?? null,
    });
    itensPorPedido.set(it.order_id, lista);
  }
  const provas = new Map(
    ((provasRes.data ?? []) as unknown as Array<{ id: string; order_id: string; created_at: string }>).map(
      (p) => [p.order_id, { id: p.id, created_at: p.created_at }],
    ),
  );

  return linhas.map((linha) => {
    const pedido = pedidos.get(linha.order_id);
    return {
      order_id: linha.order_id,
      shipment_order_id: linha.id,
      shipment_id: linha.shipment_id,
      numero: pedido?.numero ?? null,
      cliente_nome: pedido?.cliente_nome ?? null,
      status: linha.status,
      endereco_entrega: pedido?.endereco_entrega ?? null,
      total_cents: pedido?.total_cents ?? null,
      itens: itensPorPedido.get(linha.order_id) ?? [],
      proof: provas.get(linha.order_id) ?? null,
    };
  });
}
