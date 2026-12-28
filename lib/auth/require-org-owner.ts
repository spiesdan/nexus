/**
 * Gerência · Fase 1 — gate do DONO da organização (CNPJ).
 *
 * `requireRole("admin")` é papel de membro; o dono do CNPJ é identidade
 * separada (`organizations.owner_user_id`). Este helper é o único gate de
 * rota para o dono:
 *  - `loadAuthUser()` (JWT validado por `getUser()`, nunca `getSession()`);
 *  - org ativa resolvida do cookie/memberships (`resolveActiveOrg`, nunca body);
 *  - RPC `fn_is_org_owner(p_org)` no client de SESSÃO (auth.uid() = dono);
 *  - platform_admin NÃO tem bypass (sem `allowPlatformAdmin`);
 *  - MFA em dívida bloqueia como `requireRole` (política de sessão);
 *  - audita `authz.denied` (motivo `not_org_owner` / `mfa_required`) e o acesso
 *    permitido (`gerencia.acesso_permitido`), sem PII/conteúdo.
 */
import type { NextResponse } from "next/server";

import { fail, type ApiError } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { loadAuthUser, mfaEmDivida, resolveActiveOrg } from "@/lib/auth/server";
import type { ActiveOrg, AuthUser } from "@/lib/auth/types";
import { createClient } from "@/lib/supabase/server";

export type OrgOwnerCheck =
  | { ok: true; user: AuthUser; org: ActiveOrg }
  | { ok: false; response: NextResponse<ApiError> };

export interface RequireOrgOwnerOpts {
  /** Correlaciona a resposta e o audit com o X-Request-Id da rota. */
  requestId?: string;
  /** resource_type gravado no audit (ex.: "gerencia"). */
  resource?: string;
}

export async function requireOrgOwner(opts: RequireOrgOwnerOpts = {}): Promise<OrgOwnerCheck> {
  const { requestId, resource } = opts;

  const user = await loadAuthUser();
  if (!user) {
    return { ok: false, response: fail("unauthenticated", "Auth required.", 401, { requestId }) };
  }

  const org = await resolveActiveOrg(user);
  if (!org) {
    return {
      ok: false,
      response: fail("forbidden_tenant", "Sem organização ativa.", 403, { requestId }),
    };
  }

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("fn_is_org_owner", { p_org: org.orgId });
  if (error) {
    void audit({
      action: "authz.denied",
      actorUserId: user.id,
      organizationId: org.orgId,
      resourceType: resource ?? null,
      requestId,
      metadata: { reason: "owner_check_error" },
    });
    return {
      ok: false,
      response: fail("internal_error", "Não foi possível verificar a permissão.", 500, {
        requestId,
      }),
    };
  }

  if (data !== true) {
    void audit({
      action: "authz.denied",
      actorUserId: user.id,
      organizationId: org.orgId,
      resourceType: resource ?? null,
      requestId,
      metadata: { reason: "not_org_owner" },
    });
    return {
      ok: false,
      response: fail("forbidden_role", "Permissão insuficiente.", 403, { requestId }),
    };
  }

  if (await mfaEmDivida()) {
    void audit({
      action: "authz.denied",
      actorUserId: user.id,
      organizationId: org.orgId,
      resourceType: resource ?? null,
      requestId,
      metadata: { reason: "mfa_required" },
    });
    return {
      ok: false,
      response: fail(
        "mfa_required",
        "Esta sessão precisa da verificação em duas etapas. Entre novamente com o código do aplicativo.",
        403,
        { requestId },
      ),
    };
  }

  void audit({
    action: "gerencia.acesso_permitido",
    actorUserId: user.id,
    organizationId: org.orgId,
    resourceType: resource ?? "gerencia",
    requestId,
    metadata: {},
  });

  return { ok: true, user, org };
}
