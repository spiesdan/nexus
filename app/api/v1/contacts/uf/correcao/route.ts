/**
 * POST /api/v1/contacts/uf/correcao — aplica o plano que o gerente ensaiou.
 *
 * Recalcula o plano e exige o MESMO hash do ensaio (409 se mudou). A escrita
 * é a RPC atômica: CAS da UF + barreira de NF-e no WHERE + lote e decisões por
 * contato. Contato barrado entre o ensaio e o clique sai em `pulados`.
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";
import { z } from "zod";

import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { montarPlanoDaOrganizacao } from "@/lib/contacts/correcao-uf-execucao";
import { itensCorrigiveis } from "@/lib/contacts/planejar-correcao-uf";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

const corpoSchema = z.object({
  confirmado: z.literal(true),
  hash: z.string().regex(/^[0-9a-f]{64}$/),
});

export async function POST(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("manager", { requestId, resource: "contacts" });
  if (!authz.ok) return authz.response;

  let bruto: unknown;
  try {
    bruto = await req.json();
  } catch {
    return fail("invalid_json", "Corpo inválido.", 400, { requestId });
  }
  const parsed = corpoSchema.safeParse(bruto);
  if (!parsed.success) {
    return fail("validation_error", "Confirmação e hash do ensaio são obrigatórios.", 422, {
      requestId,
      details: parsed.error.flatten(),
    });
  }

  try {
    const admin = createAdminClient();
    const org = authz.org.orgId;
    const r = await montarPlanoDaOrganizacao(admin, org);
    if (r.hash !== parsed.data.hash) {
      return fail(
        "plano_desatualizado",
        "O cadastro mudou desde o ensaio. Simule de novo antes de corrigir.",
        409,
        { requestId, details: { hash_atual: r.hash } },
      );
    }

    const itens = itensCorrigiveis(r.plano).map((i) => ({
      contact_id: i.contactId,
      de: i.ufAtual,
      para: i.ufCorreta,
      regra: i.regra,
      prova: i.prova,
      motivo: i.motivo,
    }));
    if (itens.length === 0) {
      return ok({ lote_id: null, aplicados: 0, pulados: [], resumo: r.resumo }, { requestId });
    }

    const { data, error } = await admin.rpc("fn_contact_uf_aplicar_lote", {
      p_organization_id: org,
      p_criado_por: authz.user.id,
      p_plano_hash: r.hash,
      p_resumo: r.resumo,
      p_itens: itens,
    });
    if (error) {
      return fail("internal_error", "Não foi possível aplicar a correção de UF.", 500, {
        requestId,
      });
    }
    const resultado = (data ?? {}) as {
      lote_id?: string | null;
      aplicados?: number;
      pulados?: unknown[];
    };
    const pulados = Array.isArray(resultado.pulados) ? resultado.pulados : [];
    const aplicados = Number(resultado.aplicados ?? 0);

    await audit({
      action: "sentinel.correction_applied",
      organizationId: org,
      actorUserId: authz.user.id,
      resourceType: "contact_uf_correction_batches",
      resourceId: resultado.lote_id ?? null,
      requestId,
      metadata: {
        origem: "contatos.uf",
        lote_id: resultado.lote_id ?? null,
        plano_hash: r.hash,
        aplicados,
        pulados: pulados.length,
        resumo: r.resumo,
      },
    });

    return ok(
      { lote_id: resultado.lote_id ?? null, aplicados, pulados, resumo: r.resumo },
      { requestId },
    );
  } catch (err) {
    return fail(
      "internal_error",
      err instanceof Error ? err.message : "Não foi possível corrigir a UF.",
      500,
      { requestId },
    );
  }
}
