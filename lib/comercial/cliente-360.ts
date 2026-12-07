/**
 * CLIENTE 360 — as três agregações da ficha do contato.
 *
 * Regra de venda válida reaproveitada de `lib/comercial/dashboard.ts`
 * (`contaComoVenda`): rascunho e cancelado ficam de fora de TODAS as três
 * funções. Títulos sem `order_id` não são atribuídos ao cliente; o vínculo é
 * sempre o pedido dele.
 *
 * - **Pago** é por pagamento (`financial_payments.valor_cents`), não por status
 *   do título: `pago` somaria o valor original e `parcial` esconderia a baixa
 *   incompleta. `temTitulo` separa "—" (sem título) de R$ 0,00 (título sem
 *   pagamento); `saldoAbertoCents` = títulos não cancelados - pago.
 * - **Produto recorrente** = aparece em 2+ PEDIDOS distintos (não 2 unidades
 *   no mesmo pedido). A ordem é pedidos distintos desc, depois valor.
 * - **Última compra** é a venda válida mais recente, com os itens na ordem do
 *   pedido (`commercial_order_items.posicao`).
 *
 * Nada aqui escreve, migra ou chama UI.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import { contaComoVenda } from "./dashboard";

export interface TotalPagoDoContato {
  pagoCents: number;
  qtdTitulos: number;
  /** false = "—" na UI; true com pago 0 = R$ 0,00. */
  temTitulo: boolean;
  saldoAbertoCents: number;
}

export interface ProdutoRecorrente {
  codigo: string;
  nome: string;
  /** Pedidos DISTINTOS em que o produto aparece. */
  pedidos: number;
  quantidade: number;
  valorCents: number;
  ultimaCompra: string;
}

export interface ItemDaUltimaCompra {
  codigo: string;
  nome: string;
  quantidade: number;
  subtotalCents: number;
}

export interface UltimaCompraComItens {
  id: string;
  data: string;
  numero: number;
  status: string;
  totalCents: number;
  itens: ItemDaUltimaCompra[];
}

interface PedidoDoContato {
  id: string;
  numero: number;
  total_cents: number;
  status: string;
  created_at: string;
}

function blocos<T>(lista: T[], tamanho = 200): T[][] {
  const saida: T[][] = [];
  for (let i = 0; i < lista.length; i += tamanho) saida.push(lista.slice(i, i + tamanho));
  return saida;
}

function numero(valor: number | null | undefined): number {
  return typeof valor === "number" && Number.isFinite(valor) ? valor : 0;
}

/** Pedidos do contato que contam como venda, do mais recente para o antigo. */
async function pedidosValidos(
  supabase: SupabaseClient,
  orgId: string,
  contactId: string,
): Promise<PedidoDoContato[]> {
  const { data } = await supabase
    .from("commercial_orders")
    .select("id, numero, total_cents, status, created_at")
    .eq("organization_id", orgId)
    .eq("contact_id", contactId)
    .not("status", "in", "(rascunho,cancelado)")
    .order("created_at", { ascending: false });
  return ((data ?? []) as unknown as PedidoDoContato[]).filter((p) => contaComoVenda(p.status));
}

/**
 * Quanto o cliente já pagou, por pagamento. Títulos sem `order_id` ficam fora.
 */
export async function totalPagoDoContato(
  supabase: SupabaseClient,
  orgId: string,
  contactId: string,
): Promise<TotalPagoDoContato> {
  const pedidos = await pedidosValidos(supabase, orgId, contactId);
  if (pedidos.length === 0) {
    return { pagoCents: 0, qtdTitulos: 0, temTitulo: false, saldoAbertoCents: 0 };
  }

  type Titulo = { id: string; valor_original_cents: number | null; status: string | null };
  const titulos: Titulo[] = [];
  for (const bloco of blocos(pedidos.map((p) => p.id))) {
    const { data } = await supabase
      .from("financial_receivables")
      .select("id, valor_original_cents, status")
      .eq("organization_id", orgId)
      .in("order_id", bloco);
    titulos.push(...((data ?? []) as unknown as Titulo[]));
  }
  // Título cancelado não é due; e o vínculo é por order_id (sem order_id não
  // pertence a cliente nenhum, mesmo que tenha contact_id).
  const ativos = titulos.filter((t) => t.status !== "cancelado");
  if (ativos.length === 0) {
    return { pagoCents: 0, qtdTitulos: 0, temTitulo: false, saldoAbertoCents: 0 };
  }

  let pagoCents = 0;
  for (const bloco of blocos(ativos.map((t) => t.id))) {
    const { data } = await supabase
      .from("financial_payments")
      .select("valor_cents")
      .eq("organization_id", orgId)
      .in("receivable_id", bloco);
    for (const p of (data ?? []) as unknown as { valor_cents: number | null }[]) {
      pagoCents += numero(p.valor_cents);
    }
  }

  const totalTitulos = ativos.reduce((s, t) => s + numero(t.valor_original_cents), 0);
  return {
    pagoCents,
    qtdTitulos: ativos.length,
    temTitulo: true,
    // Pode ficar negativo se o cliente pagou mais que o título: mostra, não
    // esconde o crédito.
    saldoAbertoCents: totalTitulos - pagoCents,
  };
}

/**
 * Produtos que aparecem em 2+ pedidos distintos do cliente. `limite` default 5.
 */
export async function produtosRecorrentes(
  supabase: SupabaseClient,
  orgId: string,
  contactId: string,
  opcoes: { limite?: number } = {},
): Promise<ProdutoRecorrente[]> {
  const pedidos = await pedidosValidos(supabase, orgId, contactId);
  if (pedidos.length === 0) return [];
  const criadoPorPedido = new Map(pedidos.map((p) => [p.id, p.created_at]));

  type Item = {
    order_id: string;
    produto_codigo: string | null;
    produto_nome: string | null;
    quantidade: number | null;
    subtotal_cents: number | null;
  };
  const itens: Item[] = [];
  for (const bloco of blocos(pedidos.map((p) => p.id))) {
    const { data } = await supabase
      .from("commercial_order_items")
      .select("order_id, produto_codigo, produto_nome, quantidade, subtotal_cents")
      .eq("organization_id", orgId)
      .in("order_id", bloco);
    itens.push(...((data ?? []) as unknown as Item[]));
  }

  const mapa = new Map<
    string,
    { codigo: string; nome: string; pedidos: Set<string>; quantidade: number; valorCents: number; ultima: string }
  >();
  for (const item of itens) {
    const codigo = (item.produto_codigo ?? "").trim();
    const nome = (item.produto_nome ?? "").trim();
    const chave = codigo || nome;
    if (!chave) continue;
    let atual = mapa.get(chave);
    if (!atual) {
      atual = {
        codigo,
        nome,
        pedidos: new Set(),
        quantidade: 0,
        valorCents: 0,
        ultima: "",
      };
      mapa.set(chave, atual);
    }
    atual.pedidos.add(item.order_id);
    atual.quantidade += numero(item.quantidade);
    atual.valorCents += numero(item.subtotal_cents);
    const criado = criadoPorPedido.get(item.order_id) ?? "";
    if (criado > atual.ultima) atual.ultima = criado;
  }

  const limite = opcoes.limite ?? 5;
  return [...mapa.values()]
    .map((p) => ({
      codigo: p.codigo,
      nome: p.nome,
      pedidos: p.pedidos.size,
      quantidade: p.quantidade,
      valorCents: p.valorCents,
      ultimaCompra: p.ultima,
    }))
    .filter((p) => p.pedidos >= 2)
    .sort((a, b) => b.pedidos - a.pedidos || b.valorCents - a.valorCents)
    .slice(0, Math.max(0, limite));
}

/**
 * A última compra válida com os itens na ordem do pedido (`posicao`).
 */
export async function ultimaCompraComItens(
  supabase: SupabaseClient,
  orgId: string,
  contactId: string,
): Promise<UltimaCompraComItens | null> {
  const pedidos = await pedidosValidos(supabase, orgId, contactId);
  const ultimo = pedidos[0];
  if (!ultimo) return null;

  const { data } = await supabase
    .from("commercial_order_items")
    .select("produto_codigo, produto_nome, quantidade, subtotal_cents")
    .eq("organization_id", orgId)
    .eq("order_id", ultimo.id)
    .order("posicao", { ascending: true });

  const itens = ((data ?? []) as unknown as {
    produto_codigo: string | null;
    produto_nome: string | null;
    quantidade: number | null;
    subtotal_cents: number | null;
  }[]).map((i) => ({
    codigo: (i.produto_codigo ?? "").trim(),
    nome: (i.produto_nome ?? "").trim(),
    quantidade: numero(i.quantidade),
    subtotalCents: numero(i.subtotal_cents),
  }));

  return {
    id: ultimo.id,
    data: ultimo.created_at,
    numero: ultimo.numero,
    status: ultimo.status,
    totalCents: numero(ultimo.total_cents),
    itens,
  };
}
