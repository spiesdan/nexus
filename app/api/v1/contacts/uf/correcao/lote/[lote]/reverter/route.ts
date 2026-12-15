/**
 * POST /api/v1/contacts/uf/correcao/lote/[lote]/reverter — desfaz o lote.
 *
 * Reverte cada contato que ainda está com a UF aplicada; os que mudaram no meio
 * ficam fora e são listados em `pulados`. O lote é marcado como revertido.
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
  ctx: { params: Promise<{ lote: string }> },
): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("manager", { requestId, resource: "contacts" });
  if (!authz.ok) return authz.response;

  const { lote: loteId } = await ctx.params;
  if (!UUID.test(loteId)) return fail("invalid_request", "Lote inválido.", 400, { requestId });

  const admin = createAdminClient();
  const { data, error } = await admin.rpc("fn_contact_uf_reverter_lote", {
    p_organization_id: authz.org.orgId,
    p_lote_id: loteId,
    p_ator: authz.user.id,
  });
  if (error) {
    return fail("internal_error", "Não foi possível reverter o lote.", 500, { requestId });
  }
  const resultado = (data ?? {}) as {
    lote_id?: string;
    revertidos?: number;
    pulados?: unknown[];
    motivo?: string;
  };
  if (resultado.motivo === "lote_nao_encontrado") {
    return fail("not_found", "Lote não encontrado.", 404, { requestId });
  }

  const pulados = Array.isArray(resultado.pulados) ? resultado.pulados : [];
  await audit({
    action: "sentinel.correction_reverted",
    organizationId: authz.org.orgId,
    actorUserId: authz.user.id,
    resourceType: "contact_uf_correction_batches",
    resourceId: loteId,
    requestId,
    metadata: {
      origem: "contatos.uf",
      lote_id: loteId,
      revertidos: Number(resultado.revertidos ?? 0),
      pulados: pulados.length,
    },
  });
  return ok({ ...resultado, pulados }, { requestId });
}
