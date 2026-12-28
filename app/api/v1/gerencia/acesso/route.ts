/**
 * GET /api/v1/gerencia/acesso — Gerência · Fase 1.
 *
 * 200 somente para o DONO da organização ativa ({ ok: true, data: { owner: true } });
 * 403 para admin não-dono, outra org e platform_admin; 401 sem sessão; 403
 * mfa_required se a sessão tiver MFA em dívida. Gate em requireOrgOwner.
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { ok } from "@/lib/api/wrappers";
import { requireOrgOwner } from "@/lib/auth/require-org-owner";

export const dynamic = "force-dynamic";

export async function GET(_req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireOrgOwner({ requestId, resource: "gerencia" });
  if (!authz.ok) return authz.response;
  return ok({ owner: true }, { requestId });
}
