/**
 * DELETE /api/v1/fleet/drivers/:id/credentials/:credentialId — revoga aparelho.
 * Manager+ por cookie; service role com filtro org+driver+credential; auditado.
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

export async function DELETE(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string; credentialId: string }> },
): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("manager", { requestId, resource: "motorista_app_credentials" });
  if (!authz.ok) return authz.response;

  const { id, credentialId } = await params;
  const admin = createAdminClient();
  const agora = new Date().toISOString();
  const { data, error } = await admin
    .from("motorista_app_credentials")
    .update({ revoked_at: agora, revoked_by: authz.user.id })
    .eq("id", credentialId)
    .eq("organization_id", authz.org.orgId)
    .eq("driver_id", id)
    .is("revoked_at", null)
    .select("id")
    .maybeSingle();
  if (error) return fail("internal_error", "Erro ao revogar aparelho.", 500, { requestId });
  if (!data) return fail("not_found", "Aparelho não encontrado.", 404, { requestId });

  await audit({
    action: "motorista_app.device_revoked",
    actorUserId: authz.user.id,
    organizationId: authz.org.orgId,
    resourceType: "motorista_app_credentials",
    resourceId: credentialId,
    requestId,
    metadata: { driver_id: id, reason: "admin" },
  });

  return ok({ ok: true }, { requestId, headers: { "Cache-Control": "no-store" } });
}
