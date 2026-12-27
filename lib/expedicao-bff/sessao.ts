/**
 * Sessão curta do SSO da Expedição (P1, A-03a / F-4): validação e revogação
 * no lado Nexus. O consumidor BFF (próxima PR) chama estas funções em cada
 * requisição autenticada por cookie `exs_`; logout e rebaixamento de papel
 * gravam `revogado_em`/`revogado_motivo` e a sessão deixa de valer de imediato.
 *
 * Regras:
 *  - token opaco `exs_...` nunca é logado; o banco só guarda o SHA-256;
 *  - sessão revogada, expirada, ausente ou com token inválido → não valida;
 *  - revalidação ao vivo contra `expedicao_conexoes` (ativa e mesma company) e
 *    `user_organizations` (membership aceita, não revogada, papel/scope atuais
 *    iguais aos da sessão); divergência revoga a linha e devolve inválida;
 *  - erro de banco → fail-closed (não valida); revogação exige motivo.
 */
import { createAdminClient } from "@/lib/supabase/admin";

import {
  hashTokenSessao,
  mapearPapelSso,
  mesmoEscopo,
  type PapelSso,
  type ScopeSso,
} from "./sso";

const TOKEN_SESSAO_RE = /^exs_[A-Za-z0-9_-]{40,}$/;

export interface SessaoSsoValidada {
  id: string;
  organizationId: string;
  userId: string;
  papel: PapelSso;
  companyUuid: string;
  scope: ScopeSso[];
  expiraEm: string;
  jti: string;
  /**
   * Sessão efêmera do console (cookie Supabase → `/api/v1/expedicao/**`): NÃO
   * existe linha em `expedicao_sso_sessoes`, então nada grava FK para ela
   * (token curto Fleetbase e `expedicao_bff_arquivos.session_id` ficam sem
   * persistência por sessão).
   */
  efemera?: boolean;
}

interface SessaoRow {
  id: string;
  organization_id: string;
  user_id: string;
  papel: PapelSso;
  company_uuid: string;
  scope: ScopeSso[];
  expira_em: string;
  revogado_em: string | null;
  jti: string;
}

interface ConexaoRow {
  company_uuid: string;
  ativa: boolean;
}

interface MembroRow {
  role: string;
  accepted_at: string | null;
  revoked_at: string | null;
}

function motivoLimpo(motivo: string): string {
  const texto = motivo.trim().slice(0, 200);
  return texto.length > 0 ? texto : "logout";
}

async function revogarPorId(id: string, motivo: string): Promise<boolean> {
  const admin = createAdminClient();
  const { data, error } = await admin
    .from("expedicao_sso_sessoes")
    .update({
      revogado_em: new Date().toISOString(),
      revogado_motivo: motivoLimpo(motivo),
    })
    .eq("id", id)
    .is("revogado_em", null)
    .select("id")
    .maybeSingle();
  return !error && Boolean(data);
}

/**
 * Revoga a sessão pelo token opaco (logout). Idempotente: segunda chamada não
 * altera a primeira revogação (o filtro `revogado_em is null` preserva o
 * motivo original) e devolve false se a sessão não existe/não foi revogada
 * por este chamador.
 */
export async function revogarSessaoSso(token: string, motivo = "logout"): Promise<boolean> {
  if (typeof token !== "string" || !TOKEN_SESSAO_RE.test(token)) return false;
  const admin = createAdminClient();
  const { data, error } = await admin
    .from("expedicao_sso_sessoes")
    .update({
      revogado_em: new Date().toISOString(),
      revogado_motivo: motivoLimpo(motivo),
    })
    .eq("token_hash", hashTokenSessao(token))
    .is("revogado_em", null)
    .select("id")
    .maybeSingle();
  return !error && Boolean(data);
}

/**
 * Valida a sessão `exs_` para o consumidor BFF com revalidação ao vivo.
 * Retorna null (fail-closed) para token ausente/malformado, sessão inexistente,
 * revogada, expirada, erro de banco ou papel/company/membership divergentes.
 * Na divergência de papel/company/membership, grava `revogado_em` na linha.
 */
export async function validarSessaoSso(
  token: string,
  opts: { agora?: number } = {},
): Promise<SessaoSsoValidada | null> {
  if (typeof token !== "string" || !TOKEN_SESSAO_RE.test(token)) return null;
  const admin = createAdminClient();
  const { data: sessaoData, error: erroSessao } = await admin
    .from("expedicao_sso_sessoes")
    .select(
      "id, organization_id, user_id, papel, company_uuid, scope, expira_em, revogado_em, jti",
    )
    .eq("token_hash", hashTokenSessao(token))
    .maybeSingle();
  if (erroSessao || !sessaoData) return null;
  const sessao = sessaoData as SessaoRow;
  if (sessao.revogado_em !== null) return null;
  const agoraMs = (opts.agora ?? Math.floor(Date.now() / 1000)) * 1000;
  if (new Date(sessao.expira_em).getTime() <= agoraMs) return null;

  const { data: conexaoData, error: erroConexao } = await admin
    .from("expedicao_conexoes")
    .select("company_uuid, ativa")
    .eq("organization_id", sessao.organization_id)
    .maybeSingle();
  if (erroConexao) return null;
  const conexao = conexaoData as ConexaoRow | null;
  if (!conexao || !conexao.ativa || conexao.company_uuid !== sessao.company_uuid) {
    await revogarPorId(sessao.id, "company_divergente");
    return null;
  }

  const { data: membroData, error: erroMembro } = await admin
    .from("user_organizations")
    .select("role, accepted_at, revoked_at")
    .eq("user_id", sessao.user_id)
    .eq("organization_id", sessao.organization_id)
    .maybeSingle();
  if (erroMembro) return null;
  const membro = membroData as MembroRow | null;
  const mapeado = membro ? mapearPapelSso(membro.role) : null;
  if (
    !membro ||
    !membro.accepted_at ||
    membro.revoked_at !== null ||
    !mapeado ||
    mapeado.papel !== sessao.papel ||
    !mesmoEscopo(mapeado.scope, sessao.scope)
  ) {
    await revogarPorId(sessao.id, "papel_ou_membro_divergente");
    return null;
  }

  return {
    id: sessao.id,
    organizationId: sessao.organization_id,
    userId: sessao.user_id,
    papel: sessao.papel,
    companyUuid: sessao.company_uuid,
    scope: sessao.scope,
    expiraEm: sessao.expira_em,
    jti: sessao.jti,
  };
}
