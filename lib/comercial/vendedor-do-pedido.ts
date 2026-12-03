/**
 * QUEM É O VENDEDOR DO PEDIDO — a regra, num lugar só.
 *
 * Medido na instalação real: dos 10.769 pedidos, **ZERO** tinham
 * `vendedor_user_id`. A coluna existia, o schema aceitava, a API filtrava por
 * ela, e o PDF já tinha o campo `Vendedor` desenhado — e nada gravava nada,
 * porque a coluna só era preenchida se o chamador mandasse no corpo, e a tela
 * "Novo pedido" não manda.
 *
 * Daí o pedido inteiro do dono inútil: filtro por vendedor que não filtra
 * nada, nome que não sai no PDF, e "o Daniel não pode ver os pedidos da Ana"
 * sem dado onde se apoiar.
 *
 * ─── Por que isto é uma função, e não uma linha dentro de `criar-pedido` ─────
 *
 * Porque a parte que importa é a EXCEÇÃO, e exceção escrita dentro de um
 * `insert` de 40 campos não é revisável: ela passa como `?? null` e ninguém vê.
 * A tentação é atribuir sempre ("o pedido é de quem criou"), e aí um pedido que
 * entra pelo WhatsApp ou pela IA fica em nome de quem por acaso apertou o botão.
 *
 * Isso é pior do que não ter dono: campo vazio se vê, nome errado em relatório
 * de comissão não se percebe.
 */

import type { SupabaseClient } from "@supabase/supabase-js";

/** Só o que a regra precisa saber — não o pedido inteiro. */
export interface EntradaDaRegraDeVendedor {
  /** Vendedor explícito do chamador. Vence a regra, em qualquer origem. */
  vendedor_user_id?: string | null;
  origem: string;
}

/** Quem cria o pedido AGORA: a conta e a configuração de venda dela. */
export interface ContextoDoVendedor {
  /** `created_by`; `null` em criação por rotina ou job. */
  userId: string | null;
  /** `user_organizations.vende`; conta de sistema tem `false`. */
  vende: boolean;
  /** Vendedor que assume os pedidos da conta de sistema, se configurado. */
  vendedorPadraoUserId: string | null;
}

/**
 * Resolve o contexto numa consulta por criação (sem cache: a configuração pode
 * mudar a qualquer momento). Sem linha — job/serviço, membro removido — vale o
 * comportamento antigo (`vende: true`), nunca um vendedor inventado.
 */
export async function contextoDoVendedor(
  supabase: SupabaseClient,
  orgId: string,
  userId: string | null,
  /**
   * Service role, só para validar o ponteiro do vendedor padrão. A policy de
   * `user_organizations` deixa agent/vendedor ver só a PRÓPRIA linha; o alvo é
   * de outra pessoa, então com o client de sessão o select voltaria null e o
   * pedido nasceria sem vendedor, em silêncio.
   */
  admin?: SupabaseClient,
): Promise<ContextoDoVendedor> {
  if (!userId) return { userId: null, vende: true, vendedorPadraoUserId: null };

  // Sem `.is("revoked_at", null)`: o filtro de vínculo revogado entra em JS,
  // na mesma linha. É uma consulta por criação e mantém o builder compatível
  // com os clientes de teste, sem afrouxar a regra.
  const { data } = await supabase
    .from("user_organizations")
    .select("vende, vendedor_padrao_user_id, revoked_at")
    .eq("organization_id", orgId)
    .eq("user_id", userId)
    .maybeSingle();

  const linha = data as {
    vende: boolean;
    vendedor_padrao_user_id: string | null;
    revoked_at: string | null;
  } | null;
  if (!linha || linha.revoked_at !== null) {
    return { userId, vende: true, vendedorPadraoUserId: null };
  }

  // O padrão pode ter sido revogado DEPOIS de configurado. A leitura confere
  // que ele ainda é membro ativo da mesma org; se não for, vale null — em vez
  // de mandar o pedido para um UUID que já não pertence à equipe.
  let padrao = linha.vendedor_padrao_user_id;
  if (padrao) {
    // Leitura filtrada por org+user, e nada mais: o resultado só valida o
    // ponteiro, nunca é devolvido ao usuário.
    const leitor = admin ?? supabase;
    const { data: alvo } = await leitor
      .from("user_organizations")
      .select("user_id, revoked_at, vende")
      .eq("organization_id", orgId)
      .eq("user_id", padrao)
      .maybeSingle();
    const alvoLinha = alvo as { user_id: string; revoked_at: string | null; vende: boolean } | null;
    // O alvo precisa continuar ATIVO e VENDENDO: uma coluna pode mudar depois
    // da configuração, e mandar o pedido para quem não vende é a mesma
    // incoerência da revogação, só que silenciosa.
    if (!alvoLinha || alvoLinha.revoked_at !== null || !alvoLinha.vende) padrao = null;
  }

  return {
    userId,
    vende: linha.vende,
    vendedorPadraoUserId: padrao,
  };
}

/**
 * @returns o `vendedor_user_id` a gravar, ou `null` para pedido sem dono.
 *
 * Ordem: vendedor explícito > vendedor padrão da conta > a própria conta (se
 * ela vende) > null. Conta de sistema sem padrão NÃO cai no próprio usuário:
 * `vende=false` é a decisão explícita de não vender.
 */
export function vendedorDoPedido(
  entrada: EntradaDaRegraDeVendedor,
  contexto: ContextoDoVendedor,
): string | null {
  // Vendedor explícito manda: quem ATRIBUI é a informação, não o palpite. Vale
  // em qualquer origem, inclusive nas de sistema — há caso em que a IA registra
  // o pedido em nome de um vendedor e isso é verdade.
  if (entrada.vendedor_user_id) return entrada.vendedor_user_id;
  // `ia`, `whatsapp`, `b2b` e o resto são de sistema: sem dono.
  if (entrada.origem !== "vendedor") return null;
  // O padrão existe PORQUE a conta não vende: só conta com `vende=false` delega.
  // Conta que vende fica com o próprio usuário mesmo se um padrão estiver
  // preenchido (configuração contraditória não troca o dono do pedido).
  if (!contexto.vende) return contexto.vendedorPadraoUserId;
  return contexto.userId;
}
