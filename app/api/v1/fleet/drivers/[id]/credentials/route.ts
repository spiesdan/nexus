/**
 * GET /api/v1/fleet/drivers/:id/credentials — aparelhos do motorista (console).
 *
 * Gestão é de `manager+` por cookie; a leitura usa service role com filtro
 * explícito de organização e projeção SEGURA (nunca token_hash nem plaintext).
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("manager", { requestId, resource: "motorista_app_credentials" });
  if (!authz.ok) return authz.response;

  const { id } = await params;
  const admin = createAdminClient();
  const { data: driver } = await admin
    .from("fleet_drivers")
    .select("id")
    .eq("id", id)
    .eq("organization_id", authz.org.orgId)
    .maybeSingle();
  if (!driver) return fail("not_found", "Motorista não encontrado.", 404, { requestId });

  const { data, error } = await admin
    .from("motorista_app_credentials")
    .select(
      "id, token_prefix, scope, nome_aparelho, created_at, expires_at, last_seen_at, last_seen_ip, revoked_at",
    )
    .eq("organization_id", authz.org.orgId)
    .eq("driver_id", id)
    .order("created_at", { ascending: false });
  if (error) return fail("internal_error", "Erro ao listar aparelhos.", 500, { requestId });
  return ok(data ?? [], {
    requestId,
    headers: { "Cache-Control": "no-store" },
  });
}
