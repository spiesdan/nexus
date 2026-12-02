import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * A SESSÃO QUE PODE ENVIAR O PDF DO ORÇAMENTO — validada dentro do seam.
 *
 * A decisão de qual coluna/qual provider serve não pode morar na feature: o
 * invariante 1 de `docs/doctrine/restricao-de-canal.md` proíbe nomear provider
 * fora de `lib/channels`. Aqui a pergunta é única: esta sessão é da organização,
 * não está arquivada e é de um canal conectado por QR com nome de sessão?
 *
 * Só colunas SEGURAS entram no select — `channel_sessions` guarda
 * `webhook_secret_encrypted` e `webhook_path_token`, que nunca podem chegar ao
 * processo da rota nem a uma resposta.
 */
const COLUNAS_SEGURAS_DA_SESSAO =
  "id, organization_id, status, provider, waha_session_name, archived_at";

export interface SessaoDeEnvio {
  id: string;
  /** `WORKING` = pronta para enviar; os outros estados viram `sessao_caida`. */
  status: string;
}

export async function sessaoDeEnvioValida(
  supabase: SupabaseClient,
  organizationId: string,
  sessionId: string,
): Promise<SessaoDeEnvio | null> {
  const { data } = await supabase
    .from("channel_sessions")
    .select(COLUNAS_SEGURAS_DA_SESSAO)
    .eq("id", sessionId)
    .eq("organization_id", organizationId)
    .maybeSingle();

  const s = data as unknown as {
    id: string;
    organization_id: string;
    status: string;
    provider: string;
    waha_session_name: string | null;
    archived_at: string | null;
  } | null;

  if (
    !s ||
    s.organization_id !== organizationId ||
    s.archived_at ||
    s.provider !== "waha" ||
    !s.waha_session_name
  ) {
    return null;
  }
  return { id: s.id, status: s.status };
}
