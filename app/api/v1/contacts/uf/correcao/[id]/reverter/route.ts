/**
 * POST /api/v1/contacts/uf/correcao/[id]/reverter — desfaz UMA correção.
 *
 * `id` é a decisão (`contact_uf_decisions.id`). A RPC só reverte onde a UF do
 * contato ainda é o `para` da correção; se o cadastro mudou, recusa com 409 e
 * não mente dizendo que voltou.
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
  const { data, error } = await admin.rpc("fn_contact_uf_reverter", {
    p_organization_id: authz.org.orgId,
    p_decision_id: id,
    p_ator: authz.user.id,
  });
  if (error) {
    return fail("internal_error", "Não foi possível reverter a correção.", 500, { requestId });
  }
  const resultado = (data ?? {}) as {
    revertido?: boolean;
    motivo?: string;
    contact_id?: string;
    de?: string | null;
    para?: string | null;
    decision_id?: string;
  };
  if (!resultado.revertido) {
    const status = resultado.motivo === "nao_aplicada" ? 404 : 409;
    return fail(
      resultado.motivo === "nao_aplicada" ? "not_found" : "reversao_bloqueada",
      resultado.motivo === "cadastro_mudou"
        ? "A UF do contato mudou desde a correção; nada foi revertido."
        : "Correção não encontrada ou já revertida.",
      status,
      { requestId, details: { motivo: resultado.motivo } },
    );
  }

  await audit({
    action: "sentinel.correction_reverted",
    organizationId: authz.org.orgId,
    actorUserId: authz.user.id,
    resourceType: "contacts",
    resourceId: resultado.contact_id ?? null,
    requestId,
    metadata: {
      origem: "contatos.uf",
      decision_id: resultado.decision_id ?? id,
      antes: resultado.para ?? null,
      depois: resultado.de ?? null,
    },
  });
  return ok(resultado, { requestId });
}
