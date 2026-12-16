/**
 * Quando o CADASTRO do cliente é corrigido, o snapshot dos pedidos ainda
 * ABERTOS acompanha o nome novo.
 *
 * O caso que originou isto (15/12/2026): o contato estava com o nome mascarado
 * ('****') quando a IA montou o rascunho; o nome do contato foi corrigido às
 * 20:43, o pedido continuou '****', e a NF saiu às 20:46 com o nome certo (o
 * XML lê o cadastro). O PATCH do pedido só ressincronizava quando `contact_id`
 * mudava — corrigir o nome do contato não tocava no snapshot.
 *
 * Limites de propósito:
 * - só pedidos sem nota ativa (nota autorizada/em emissão congela o snapshot:
 *   o XML já foi para a SEFAZ com aquele nome e não se reescreve histórico);
 * - só pedidos em aberto (faturado/expedido/entregue/cancelado ficam como estão);
 * - nunca toca em documento, endereço, valor ou nota.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

export const STATUS_QUE_NAO_RESSINCRONIZAM = [
  "faturado",
  "expedido",
  "entregue",
  "cancelado",
] as const;

const NOTA_INATIVA = "(cancelada,erro,denegada)";

/** Devolve quantos pedidos abertos receberam o nome novo. */
export async function ressincronizarNomeDoContatoNasOrdens(
  supabase: SupabaseClient,
  organizationId: string,
  contactId: string,
  nome: string,
): Promise<number> {
  const nomeLimpo = nome.trim();
  if (nomeLimpo === "" || /^\*+$/.test(nomeLimpo)) return 0;

  const { data: ordens, error: erroOrdens } = await supabase
    .from("commercial_orders")
    .select("id")
    .eq("organization_id", organizationId)
    .eq("contact_id", contactId)
    .not("status", "in", `(${STATUS_QUE_NAO_RESSINCRONIZAM.join(",")})`);
  if (erroOrdens) throw new Error(`ordens_abertas: ${erroOrdens.message}`);

  const ids = ((ordens ?? []) as { id: string }[]).map((o) => o.id);
  if (ids.length === 0) return 0;

  // Pedido com nota viva (autorizada, em emissão, pendente, denegada) não muda:
  // o destinatário do XML já saiu do cadastro e o snapshot é histórico.
  const [{ data: notas }, { data: vinculos }] = await Promise.all([
    supabase
      .from("invoices")
      .select("order_id")
      .eq("organization_id", organizationId)
      .in("order_id", ids)
      .not("status", "in", NOTA_INATIVA),
    supabase
      .from("invoice_orders")
      .select("order_id")
      .eq("organization_id", organizationId)
      .in("order_id", ids),
  ]);
  const comNota = new Set<string>();
  for (const n of (notas ?? []) as { order_id: string | null }[]) {
    if (n.order_id) comNota.add(n.order_id);
  }
  // `invoice_orders` liga a nota ao pedido; checar o status exige a nota. Para
  // não errar por omissão, qualquer vínculo conta como nota viva — nota
  // cancelada não deve estar ligada a pedido reaberto.
  for (const v of (vinculos ?? []) as { order_id: string }[]) comNota.add(v.order_id);

  const alvos = ids.filter((id) => !comNota.has(id));
  if (alvos.length === 0) return 0;

  const { data: atualizados, error: erroUpdate } = await supabase
    .from("commercial_orders")
    .update({ cliente_nome: nomeLimpo })
    .eq("organization_id", organizationId)
    .eq("contact_id", contactId)
    .in("id", alvos)
    .select("id");
  if (erroUpdate) throw new Error(`ressincronizar_nome: ${erroUpdate.message}`);
  return ((atualizados ?? []) as { id: string }[]).length;
}
