/**
 * POST /api/v1/contacts/uf/legado/[id]/reverter — desfaz uma correção antiga.
 *
 * `id` é o id da linha em `api_audit_log`. A RPC confere o `depois` do log
 * contra a UF atual, aplica o CAS e recusa contato com NF-e viva/emitida.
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
  const { data, error } = await admin.rpc("fn_contact_uf_reverter_legado", {
    p_organization_id: authz.org.orgId,
    p_audit_id: id,
    p_ator: authz.user.id,
  });
  if (error) {
    return fail("internal_error", "Não foi possível reverter a correção antiga.", 500, {
      requestId,
    });
  }
  const resultado = (data ?? {}) as {
    revertido?: boolean;
    motivo?: string;
    contact_id?: string;
    de?: string | null;
    para?: string | null;
    audit_id?: string;
  };
  if (!resultado.revertido) {
    const notFound = ["auditoria_nao_encontrada", "contato_nao_encontrado"].includes(
      resultado.motivo ?? "",
    );
    const mensagem =
      resultado.motivo === "nota_emitida"
        ? "Contato tem NF-e viva ou emitida; a correção antiga não pode ser desfeita."
        : resultado.motivo === "cadastro_mudou"
          ? "A UF do contato não é mais a que a correção antiga deixou; nada foi revertido."
          : "Correção antiga não encontrada ou já revertida.";
    return fail(notFound ? "not_found" : "reversao_bloqueada", mensagem, notFound ? 404 : 409, {
      requestId,
      details: { motivo: resultado.motivo },
    });
  }

  await audit({
    action: "sentinel.correction_reverted",
    organizationId: authz.org.orgId,
    actorUserId: authz.user.id,
    resourceType: "contacts",
    resourceId: resultado.contact_id ?? null,
    requestId,
    metadata: {
      origem: "fiscal.uf_divergente_do_ibge",
      audit_id: id,
      antes: resultado.de ?? null,
      depois: resultado.para ?? null,
    },
  });
  return ok(resultado, { requestId });
}
