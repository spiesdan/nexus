import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * A CONDIÇÃO DE PAGAMENTO É TEXTO, MAS NÃO É LIVRE.
 *
 * O pedido guarda o NOME (não uma FK): renomear ou desativar a condição não
 * pode reescrever o histórico. Mas a borda não aceita rótulo inventado: o nome
 * informado tem que casar, sem caixa e sem espaço nas pontas, com uma condição
 * ATIVA da organização. Nome vazio continua permitido.
 */
export function normalizaCondicao(valor: string): string {
  return valor.trim().toLocaleLowerCase("pt-BR");
}

export async function condicaoAtivaExiste(
  supabase: SupabaseClient,
  orgId: string,
  nome: string,
): Promise<boolean> {
  const alvo = normalizaCondicao(nome);
  if (!alvo) return true;
  const { data } = await supabase
    .from("commercial_payment_methods")
    .select("nome")
    .eq("organization_id", orgId)
    .eq("tipo", "prazo")
    .eq("ativo", true);
  return (data ?? []).some(
    (c) => normalizaCondicao((c as { nome: string }).nome) === alvo,
  );
}
