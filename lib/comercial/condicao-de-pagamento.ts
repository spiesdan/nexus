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

/**
 * A regra vale para o que MUDA. Pedido antigo pode ter texto livre ("30/60",
 * "28 dias"): editar outro campo e reenviar a mesma condição não pode dar 422.
 * Só uma condição DIFERENTE da gravada precisa existir ativa.
 */
export function condicaoMudou(antes: string | null | undefined, depois: string | null | undefined): boolean {
  return normalizaCondicao(antes ?? "") !== normalizaCondicao(depois ?? "");
}

/** true só quando a condição mudou e o novo valor não é vazio. */
export function precisaValidarCondicao(
  antes: string | null | undefined,
  depois: string | null | undefined,
): boolean {
  return condicaoMudou(antes, depois) && Boolean(depois?.trim());
}

/** Duplicar copia a condição apenas se ela ainda existir ativa; senão, vazio. */
export function condicaoParaDuplicar(
  origem: string | null | undefined,
  existeAtiva: boolean,
): string | undefined {
  const nome = origem?.trim() ?? "";
  return nome && existeAtiva ? nome : undefined;
}
