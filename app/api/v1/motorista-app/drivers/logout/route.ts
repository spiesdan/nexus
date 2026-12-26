/** POST /api/v1/motorista-app/drivers/logout — revoga a credencial atual. */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { audit } from "@/lib/audit";
import { failApp, okApp, userAgentDaRequisicao } from "@/lib/motorista-app/http";
import { requireMotoristaApp } from "@/lib/motorista-app/guard";
import { ipDaRequisicao } from "@/lib/motorista-app/http";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  const auth = await requireMotoristaApp(req, { requestId, rota: "drivers/logout" });
  if (!auth.ok) return auth.response;

  const admin = createAdminClient();
  const agora = new Date().toISOString();
  const { error } = await admin
    .from("motorista_app_credentials")
    .update({ revoked_at: agora, revoked_by: auth.ctx.userId })
    .eq("id", auth.ctx.credentialId)
    .eq("organization_id", auth.ctx.organizationId)
    .is("revoked_at", null);
  if (error) {
    return failApp("internal_error", "Erro ao encerrar a sessão.", 500, { requestId });
  }

  await audit({
    action: "motorista_app.logout",
    actorUserId: auth.ctx.userId,
    organizationId: auth.ctx.organizationId,
    resourceType: "motorista_app_credentials",
    resourceId: auth.ctx.credentialId,
    requestId,
    ip: ipDaRequisicao(req),
    userAgent: userAgentDaRequisicao(req),
    metadata: { driver_id: auth.ctx.driverId, canal: "motorista_app" },
  });

  return okApp({ ok: true, revoked_at: agora }, { requestId });
}
