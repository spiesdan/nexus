import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * A CONDIÇÃO DE PAGAMENTO DO PEDIDO É DESTA ORGANIZAÇÃO E ESTÁ ATIVA (0370).
 *
 * O FK prova que a condição existe — não que é da organização nem que está
 * ativa. A RLS já esconde a da vizinha do client de sessão, mas o service role
 * (RPC de criação com estoque) não passa por ela; por isso a regra é explícita
 * aqui e o RPC repete a guarda no banco.
 *
 * `idAtual` é a condição que o pedido já tem: reenviá-la é sempre válido, mesmo
 * inativa. Desativar não quebra pedido existente, e um PATCH que só muda outro
 * campo não pode ser recusado por causa dela.
 */
export type ResultadoDaCondicao = { ok: true } | { ok: false; message: string };

export async function validarCondicaoDePagamento(
  supabase: SupabaseClient,
  organizationId: string,
  condicaoId: string,
  opcoes: { idAtual?: string | null } = {},
): Promise<ResultadoDaCondicao> {
  if (opcoes.idAtual && condicaoId === opcoes.idAtual) return { ok: true };

  const { data, error } = await supabase
    .from("payment_conditions")
    .select("ativo")
    .eq("id", condicaoId)
    .eq("organization_id", organizationId)
    .maybeSingle();

  if (error || !data || !(data as unknown as { ativo: boolean }).ativo) {
    return { ok: false, message: "Condição de pagamento inválida ou inativa." };
  }
  return { ok: true };
}
