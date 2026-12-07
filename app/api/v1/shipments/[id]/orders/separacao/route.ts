/**
 * PATCH /api/v1/shipments/[id]/orders/separacao — separa ou desfaz em lote.
 *
 * A doca confere a carga de uma vez; o PATCH por pedido continua existindo para
 * o ajuste fino. `{ separado: true }` marca SÓ quem ainda tem `separado_em IS
 * NULL`, em um único UPDATE: já separado não é reescrito (idempotência), e a
 * segunda chamada devolve `separados: 0` sem tocar em carimbo nenhum.
 *
 * `{ separado: false, order_ids }` é o DESFAZER do mesmo ato: recebe a lista
 * explícita do que a tela acabou de marcar (1 a 200 ids) e limpa os carimbos
 * em um único UPDATE, também só de quem está separado. Sem a lista, desfazer
 * exigiria N PATCHs e uma falha no meio deixaria a carga pela metade — por
 * isso a rota nunca aceita "desmarcar a carga inteira" implícito. A segunda
 * chamada devolve `desfeitos: 0`.
 *
 * Fora de `montando` a rota recusa com 409: depois que o caminhão saiu, a
 * separação não é mais a pergunta — a carga já foi conferida e a rota lida.
 */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";
import { z } from "zod";

import { audit } from "@/lib/audit";
import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

/** Teto da lista: acima disso a tela está tentando desfazer o que não marcou. */
const MAXIMO_DE_IDS = 200;

const corpoSchema = z
  .object({
    separado: z.boolean(),
    /** Só no desfazer: ids explícitos devolvidos pelo marcar em lote. */
    order_ids: z.array(z.string().uuid()).min(1).max(MAXIMO_DE_IDS).optional(),
  })
  .superRefine((dados, ctx) => {
    if (!dados.separado && !dados.order_ids) {
      ctx.addIssue({
        code: "custom",
        path: ["order_ids"],
        message: "Para desfazer, informe order_ids com 1 a 200 ids.",
      });
    }
  });

interface ItemDaCarga {
  id: string;
  separado_em: string | null;
}

export async function PATCH(req: NextRequest, { params }: Params): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("agent", { requestId, resource: "shipment_orders" });
  if (!authz.ok) return authz.response;

  const parsed = corpoSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return fail(
      "validation_failed",
      "Informe separado: true, ou separado: false com order_ids (1 a 200).",
      422,
      {
        requestId,
        details: parsed.error.flatten().fieldErrors as Record<string, unknown>,
      },
    );
  }

  const { id } = await params;
  const supabase = await createClient();

  const { data: carga, error: erroCarga } = await supabase
    .from("shipments")
    .select("id, status")
    .eq("id", id)
    .eq("organization_id", authz.org.orgId)
    .maybeSingle();
  if (erroCarga) return fail("internal_error", "Erro ao ler a carga.", 500, { requestId });
  if (!carga) return fail("not_found", "Carga não encontrada.", 404, { requestId });

  const status = (carga as unknown as { status: string }).status;
  if (status !== "montando") {
    return fail(
      "state_conflict",
      "Só carga em montagem aceita separação em lote. A carga já saiu da doca.",
      409,
      { requestId, details: { status } },
    );
  }

  if (!parsed.data.separado) {
    const ids = parsed.data.order_ids ?? [];
    if (ids.length === 0) {
      return fail("validation_failed", "Para desfazer, informe order_ids com 1 a 200 ids.", 422, {
        requestId,
      });
    }

    // DESFAZER: um UPDATE só, restrito à lista explícita e a quem foi separado.
    // Org e carga entram no filtro — id de outra carga/organização não casa.
    const { data: desfeitos, error: erroUpdate } = await supabase
      .from("shipment_orders")
      .update({ separado_em: null, separado_por: null })
      .eq("shipment_id", id)
      .eq("organization_id", authz.org.orgId)
      .in("id", ids)
      .not("separado_em", "is", null)
      .select("id");
    if (erroUpdate) {
      return fail("internal_error", "Erro ao desfazer a separação em lote.", 500, { requestId });
    }

    const limpos = (desfeitos ?? []) as unknown as { id: string }[];
    await audit({
      organizationId: authz.org.orgId,
      actorUserId: authz.user.id,
      action: "shipment.separacao_lote_desfeita",
      resourceType: "shipments",
      resourceId: id,
      requestId,
      metadata: {
        desfeitos: limpos.length,
        solicitados: ids.length,
        order_ids: limpos.map((item) => item.id),
      },
    });

    return ok({ desfeitos: limpos.length }, { requestId });
  }

  const { data: itens, error: erroItens } = await supabase
    .from("shipment_orders")
    .select("id, separado_em")
    .eq("shipment_id", id)
    .eq("organization_id", authz.org.orgId);
  if (erroItens) return fail("internal_error", "Erro ao ler os pedidos da carga.", 500, { requestId });

  const lista = (itens ?? []) as unknown as ItemDaCarga[];
  const total = lista.length;
  const pendentes = lista.filter((i) => i.separado_em === null).length;
  const jaSeparados = total - pendentes;

  let separados = 0;
  if (pendentes > 0) {
    // Um UPDATE só: ou todos os pendentes recebem o mesmo carimbo, ou nenhum.
    const { data: marcados, error: erroUpdate } = await supabase
      .from("shipment_orders")
      .update({ separado_em: new Date().toISOString(), separado_por: authz.user.id })
      .eq("shipment_id", id)
      .eq("organization_id", authz.org.orgId)
      .is("separado_em", null)
      .select("id");
    if (erroUpdate) {
      return fail("internal_error", "Erro ao registrar a separação em lote.", 500, { requestId });
    }
    separados = (marcados ?? []).length;
  }

  await audit({
    organizationId: authz.org.orgId,
    actorUserId: authz.user.id,
    action: "shipment.separacao_lote",
    resourceType: "shipments",
    resourceId: id,
    requestId,
    metadata: { marcados: separados, total, ja_separados: jaSeparados },
  });

  return ok({ separados, total, ja_separados: jaSeparados }, { requestId });
}
