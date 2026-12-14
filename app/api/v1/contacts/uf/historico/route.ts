/**
 * GET /api/v1/contacts/uf/historico — lotes e decisões para a tela.
 *
 * Devolve os últimos lotes da organização e as decisões (correção e
 * confirmação no mesmo histórico). Com `?contact_id=`, filtra as decisões do
 * contato para a linha da ficha.
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export async function GET(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("manager", { requestId, resource: "contacts" });
  if (!authz.ok) return authz.response;

  const contactId = req.nextUrl.searchParams.get("contact_id");
  if (contactId && !UUID.test(contactId)) {
    return fail("invalid_request", "contact_id inválido.", 400, { requestId });
  }

  const admin = createAdminClient();
  const org = authz.org.orgId;
  const [lotesRes, decisoesRes] = await Promise.all([
    admin
      .from("contact_uf_correction_batches")
      .select(
        "id, plano_hash, resumo, aplicados, pulados, aplicado_em, criado_por, revertido_em, revertido_por",
      )
      .eq("organization_id", org)
      .order("aplicado_em", { ascending: false })
      .limit(50),
    (() => {
      let q = admin
        .from("contact_uf_decisions")
        .select(
          "id, lote_id, contact_id, tipo, de, para, uf_confirmada, regra, prova, motivo, estado, ator_user_id, em, revertida_em, revertida_por, revogada_em, revogada_por",
        )
        .eq("organization_id", org)
        .order("em", { ascending: false })
        .limit(200);
      if (contactId) q = q.eq("contact_id", contactId);
      return q;
    })(),
  ]);
  if (lotesRes.error || decisoesRes.error) {
    return fail("internal_error", "Não foi possível ler o histórico da correção de UF.", 500, {
      requestId,
    });
  }
  return ok({ lotes: lotesRes.data ?? [], decisoes: decisoesRes.data ?? [] }, { requestId });
}
