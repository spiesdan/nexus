/**
 * Membro da Expedição via BFF (P1, ADV-AUTH-07/14): alteração de papel
 * fechada em `viewer|agent|manager` (nunca admin de sistema), sempre da
 * organização da sessão `exs_` revalidada. Alvo de outra org → null (404
 * uniforme). Espelha a guarda canônica de `app/api/v1/team/[user_id]/_shared.ts`:
 * o chamador precisa ser `admin` ATIVO na organização (`user_organizations.role
 * = 'admin'`, não basta o papel SSO `manager`, que admin e manager compartilham);
 * o último admin ativo não pode ser rebaixado (contagem só em `role = 'admin'`).
 */
import { audit } from "@/lib/audit";
import { createAdminClient } from "@/lib/supabase/admin";

import type { SessaoSsoValidada } from "./sessao";

export const PAPEIS_BFF = ["viewer", "agent", "manager"] as const;
export type PapelBff = (typeof PAPEIS_BFF)[number];

export interface MembroAlterado {
  user_id: string;
  papel: PapelBff;
}

interface MembroRow {
  id: string;
  user_id: string;
  role: string;
  revoked_at: string | null;
}

interface ChamadorRow {
  id: string;
  role: string;
  revoked_at: string | null;
}

export type ResultadoAlterarMembro =
  | MembroAlterado
  | null
  | "proibido_nao_admin"
  | "conflito_ultimo_admin"
  | "conflito_org_owner";

export async function alterarPapelMembroBff(input: {
  sessao: SessaoSsoValidada;
  alvoUserId: string;
  novoPapel: PapelBff;
  requestId: string;
}): Promise<ResultadoAlterarMembro> {
  const { sessao, alvoUserId, novoPapel, requestId } = input;
  const admin = createAdminClient();

  // Guarda canonica: somente admin da ORGANIZACAO altera papel. O SSO mapeia
  // `admin` e `manager` para o mesmo papel `manager`; conferir o vinculo real
  // impede que um manager rebaixe/promova pares ou o unico admin.
  const { data: chamadorData, error: erroChamador } = await admin
    .from("user_organizations")
    .select("id, role, revoked_at")
    .eq("organization_id", sessao.organizationId)
    .eq("user_id", sessao.userId)
    .maybeSingle();
  if (erroChamador) throw new Error("falha_lookup_chamador");
  const chamador = chamadorData as ChamadorRow | null;
  if (!chamador || chamador.revoked_at !== null || chamador.role !== "admin") {
    await audit({
      action: "expedicao.bff_acesso_negado",
      actorUserId: sessao.userId,
      organizationId: sessao.organizationId,
      resourceType: "membership",
      requestId,
      metadata: {
        motivo: "membro_requer_admin_org",
        papel_sso: sessao.papel,
        target_user_id: alvoUserId,
      },
    });
    return "proibido_nao_admin";
  }

  const { data: alvoData, error: erroAlvo } = await admin
    .from("user_organizations")
    .select("id, user_id, role, revoked_at")
    .eq("organization_id", sessao.organizationId)
    .eq("user_id", alvoUserId)
    .maybeSingle();
  if (erroAlvo) throw new Error("falha_lookup_membro");
  const alvo = alvoData as MembroRow | null;
  if (!alvo || alvo.revoked_at !== null) return null;

  // Gerência Fase 1: o dono do CNPJ não pode ser rebaixado (trigger é backstop).
  const { data: orgRow, error: erroOrg } = await admin
    .from("organizations")
    .select("owner_user_id")
    .eq("id", sessao.organizationId)
    .maybeSingle();
  if (erroOrg) throw new Error("falha_lookup_org_owner");
  const ownerUserId = (orgRow as { owner_user_id?: string | null } | null)?.owner_user_id ?? null;
  // No-op (papel já igual ao pedido) não é rebaixamento: só conflita se mudar.
  if (ownerUserId && alvoUserId === ownerUserId && alvo.role !== novoPapel) {
    return "conflito_org_owner";
  }

  if (alvo.role !== novoPapel && alvo.role === "admin") {
    const { count, error: erroCount } = await admin
      .from("user_organizations")
      .select("id", { count: "exact", head: true })
      .eq("organization_id", sessao.organizationId)
      .eq("role", "admin")
      .is("revoked_at", null);
    if (erroCount) throw new Error("falha_lookup_admin");
    if ((count ?? 0) <= 1) return "conflito_ultimo_admin";
  }

  const { error: erroUpdate } = await admin
    .from("user_organizations")
    .update({ role: novoPapel, updated_at: new Date().toISOString() })
    .eq("organization_id", sessao.organizationId)
    .eq("id", alvo.id);
  if (erroUpdate) throw new Error("falha_update_membro");

  await audit({
    action: "expedicao.bff_membro_papel_alterado",
    actorUserId: sessao.userId,
    organizationId: sessao.organizationId,
    resourceType: "membership",
    resourceId: alvo.id,
    requestId,
    metadata: { target_user_id: alvoUserId, old_role: alvo.role, new_role: novoPapel },
  });

  return { user_id: alvoUserId, papel: novoPapel };
}
