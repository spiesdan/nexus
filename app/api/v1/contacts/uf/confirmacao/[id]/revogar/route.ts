/**
 * POST /api/v1/contacts/uf/confirmacao/[id]/revogar — desfaz a confirmação.
 *
 * O contato volta para a fila de revisão de homônimo na próxima rodada.
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export async function POST(
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("manager", { requestId, resource: "contacts" });
  if (!authz.ok) return authz.response;

  const { id } = await ctx.params;
  if (!UUID.test(id)) return fail("invalid_request", "Id inválido.", 400, { requestId });

  const admin = createAdminClient();
  const org = authz.org.orgId;
  const { data, error } = await admin
    .from("contact_uf_decisions")
    .update({
      estado: "revogada",
      revogada_em: new Date().toISOString(),
      revogada_por: authz.user.id,
    })
    .eq("organization_id", org)
    .eq("id", id)
    .eq("tipo", "confirmacao")
    .eq("estado", "confirmada")
    .select("id, contact_id, uf_confirmada, estado, revogada_em")
    .maybeSingle();
  if (error) {
    return fail("internal_error", "Não foi possível revogar a confirmação.", 500, { requestId });
  }
  if (!data) {
    return fail("not_found", "Confirmação não encontrada ou já revogada.", 404, { requestId });
  }

  const linha = data as unknown as {
    id: string;
    contact_id: string;
    uf_confirmada: string;
  };
  await audit({
    action: "sentinel.uf_confirmation_revoked",
    organizationId: org,
    actorUserId: authz.user.id,
    resourceType: "contact_uf_decisions",
    resourceId: linha.id,
    requestId,
    metadata: {
      origem: "contatos.uf",
      contact_id: linha.contact_id,
      uf_confirmada: linha.uf_confirmada,
    },
  });
  return ok(data, { requestId });
}
