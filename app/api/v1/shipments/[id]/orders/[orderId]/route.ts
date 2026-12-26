/**
 * PATCH /api/v1/shipments/[id]/orders/[orderId] — o desfecho da entrega + a separação.
 *
 * `{ status: "em_atendimento" }` = cheguei (chegar perto não entrega
 * sozinho); `{ status: "entregue", latitude?, longitude? }` carimba
 * onde/quando; `{ status: "devolvido", motivo }` exige o motivo (sem motivo,
 * sem baixa). Confirmar entrega avança o pedido comercial para `entregue`
 * junto (a integração mora aqui, explícita — não em trigger escondido).
 * Devolução não mexe no pedido: ele volta para a operação decidir.
 *
 * `{ separado: true }` = separado e conferido (só com a carga em
 * `montando`); `{ separado: false }` desfaz. A carga só sai para rota
 * com tudo separado (trava no PATCH da carga).
 */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";
import { z } from "zod";

import { audit } from "@/lib/audit";
import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { MOTIVOS_DEVOLUCAO } from "@/lib/schemas/expedicao";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

const corpoSchema = z
  .object({
    status: z.enum(["em_atendimento", "entregue", "devolvido"]).optional(),
    separado: z.boolean().optional(),
    /**
     * 0297: o operador viu que o pedido mudou no Mercos depois de embarcar e
     * conferiu a mercadoria/destino. Limpa o aviso da carga; NÃO mexe em
     * status, itens nem no pedido — é o registro de que alguém olhou.
     */
    reconferido: z.boolean().optional(),
    motivo: z.enum(MOTIVOS_DEVOLUCAO).optional(),
    latitude: z.number().min(-90).max(90).optional(),
    longitude: z.number().min(-180).max(180).optional(),
    /**
     * Quando aconteceu de verdade (ISO-8601). O app do entregador trabalha
     * offline: marca na hora, envia depois. Sem isto, tudo que chegasse
     * atrasado seria carimbado com a hora do ENVIO — mentira no histórico.
     */
    ocorrido_em: z.string().datetime({ offset: true }).optional(),
  })
  .superRefine((v, ctx) => {
    if (v.status === undefined && v.separado === undefined && v.reconferido === undefined) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Informe status, separado ou reconferido." });
    }
    if (v.status === "devolvido" && !v.motivo) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Devolução pede o motivo.", path: ["motivo"] });
    }
    if (v.ocorrido_em) {
      const quando = new Date(v.ocorrido_em).getTime();
      const agora = Date.now();
      if (Number.isNaN(quando)) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: "ocorrido_em inválido.", path: ["ocorrido_em"] });
      } else if (quando > agora + 5 * 60 * 1000) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: "ocorrido_em está no futuro.", path: ["ocorrido_em"] });
      } else if (quando < agora - 7 * 24 * 3600 * 1000) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "ocorrido_em muito antigo (limite de 7 dias).",
          path: ["ocorrido_em"],
        });
      }
    }
  });

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string; orderId: string }> },
): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("agent", { requestId, resource: "shipment_orders" });
  if (!authz.ok) return authz.response;

  const parsed = corpoSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return fail("validation_failed", "Dados inválidos.", 422, {
      requestId,
      details: parsed.error.flatten().fieldErrors as Record<string, unknown>,
    });
  }

  const { id, orderId } = await params;
  const supabase = await createClient();

  const { data: item, error: erroItem } = await supabase
    .from("shipment_orders")
    .select("id, status, em_atendimento_em, em_atendimento_por")
    .eq("shipment_id", id)
    .eq("order_id", orderId)
    .eq("organization_id", authz.org.orgId)
    .maybeSingle();

  if (erroItem || !item) {
    return fail("not_found", "Pedido não está nesta carga.", 404, { requestId });
  }

  // Reconferência pós-Mercos (0297): o pedido mudou depois de embarcar e
  // alguém conferiu. Só limpa o aviso; não altera o item nem o pedido.
  if (parsed.data.reconferido === true) {
    const { data: reconferido, error: erroRec } = await supabase
      .from("shipment_orders")
      .update({ reconferir_em: null, reconferir_motivo: null })
      .eq("shipment_id", id)
      .eq("order_id", orderId)
      .eq("organization_id", authz.org.orgId)
      .select("id, order_id, sequencia, status, separado_em, reconferir_em, reconferir_motivo")
      .single();
    if (erroRec || !reconferido) {
      return fail("internal_error", "Erro ao registrar a reconferência.", 500, { requestId });
    }
    await audit({
      organizationId: authz.org.orgId,
      actorUserId: authz.user.id,
      action: "shipment_order.reconferido",
      resourceType: "shipment_orders",
      resourceId: (reconferido as unknown as { id: string }).id,
      requestId,
    });
    return ok(reconferido, { requestId });
  }

  // Separação e conferência (0240): só com a carga em montagem. Não mexe
  // no status de entrega — são duas dimensões independentes do item.
  if (parsed.data.separado !== undefined) {
    const { data: carga } = await supabase
      .from("shipments")
      .select("status")
      .eq("id", id)
      .eq("organization_id", authz.org.orgId)
      .maybeSingle();
    if (!carga || (carga as unknown as { status: string }).status !== "montando") {
      return fail("validation_failed", "Separação só com a carga em montagem.", 422, { requestId });
    }
    const { data: separado, error: erroSep } = await supabase
      .from("shipment_orders")
      .update(
        parsed.data.separado
          ? { separado_em: new Date().toISOString(), separado_por: authz.user.id }
          : { separado_em: null, separado_por: null },
      )
      .eq("shipment_id", id)
      .eq("order_id", orderId)
      .eq("organization_id", authz.org.orgId)
      .select("id, order_id, sequencia, status, separado_em")
      .single();
    if (erroSep || !separado) {
      return fail("internal_error", "Erro ao registrar a separação.", 500, { requestId });
    }
    await audit({
      organizationId: authz.org.orgId,
      actorUserId: authz.user.id,
      action: "shipment_order.separado",
      resourceType: "shipment_orders",
      resourceId: (separado as unknown as { id: string }).id,
      requestId,
    });
    return ok(separado, { requestId });
  }

  // Daqui em diante é desfecho de entrega: o refine acima garante status.
  const status = parsed.data.status;
  if (!status) return fail("validation_failed", "Informe status ou separado.", 422, { requestId });

  const linhaAtual = item as unknown as {
    em_atendimento_em?: string | null;
    em_atendimento_por?: string | null;
  };
  const { data: atualizado, error: erroUpd } = await supabase
    .from("shipment_orders")
    .update({
      status,
      ...(status === "devolvido" ? { motivo: parsed.data.motivo ?? null } : {}),
      ...(status === "em_atendimento"
        ? {
            ...(linhaAtual.em_atendimento_em
              ? {}
              : { em_atendimento_em: parsed.data.ocorrido_em ?? new Date().toISOString() }),
            ...(linhaAtual.em_atendimento_por ? {} : { em_atendimento_por: authz.user.id }),
          }
        : {}),
      ...(status === "entregue"
        ? {
            // Offline: vale a hora do fato, não a do envio.
            entregue_em: parsed.data.ocorrido_em ?? new Date().toISOString(),
            ...(parsed.data.latitude != null ? { entregue_lat: parsed.data.latitude } : {}),
            ...(parsed.data.longitude != null ? { entregue_lng: parsed.data.longitude } : {}),
          }
        : {}),
    })
    .eq("shipment_id", id)
    .eq("order_id", orderId)
    .eq("organization_id", authz.org.orgId)
    .select("id, order_id, sequencia, status")
    .single();

  if (erroUpd || !atualizado) {
    return fail("internal_error", "Erro ao registrar a entrega.", 500, { requestId });
  }

  if (status === "entregue") {
    await supabase
      .from("commercial_orders")
      .update({ status: "entregue" })
      .eq("id", orderId)
      .eq("organization_id", authz.org.orgId);
  }

  await audit({
    organizationId: authz.org.orgId,
    actorUserId: authz.user.id,
    action: "shipment_order.status",
    resourceType: "shipment_orders",
    resourceId: (atualizado as unknown as { id: string }).id,
    requestId,
  });

  return ok(atualizado, { requestId });
}

export async function DELETE(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string; orderId: string }> },
): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("agent", { requestId, resource: "shipment_orders" });
  if (!authz.ok) return authz.response;

  const { id, orderId } = await params;
  const supabase = await createClient();

  const { data: item } = await supabase
    .from("shipment_orders")
    .select("id, status, status_comercial_ao_embarcar")
    .eq("shipment_id", id)
    .eq("order_id", orderId)
    .eq("organization_id", authz.org.orgId)
    .maybeSingle();
  if (!item) return fail("not_found", "Pedido não está nesta carga.", 404, { requestId });
  const itemRow = item as unknown as {
    status: string;
    status_comercial_ao_embarcar: string | null;
  };
  const st = itemRow.status;
  // Entregue/devolvido é histórico da rota — não sai; volta pela operação.
  if (st !== "na_carga" && st !== "em_rota") {
    return fail("validation_failed", "Só pedido ainda na carga pode sair dela.", 422, { requestId });
  }

  // Remoção + renumeracao na MESMA transação (0353): preserve 1,2 sem furo.
  const { data: removido, error } = await supabase.rpc("fn_remover_pedido_da_carga", {
    p_org: authz.org.orgId,
    p_shipment: id,
    p_order: orderId,
  });
  if (error) return fail("internal_error", "Erro ao tirar o pedido da carga.", 500, { requestId });
  const resultadoRemocao = removido as unknown as { status: string } | null;
  if (resultadoRemocao?.status === "nao_encontrado") {
    return fail("not_found", "Pedido não está nesta carga.", 404, { requestId });
  }
  if (resultadoRemocao?.status === "estado_invalido") {
    return fail("validation_failed", "Só pedido ainda na carga pode sair dela.", 422, { requestId });
  }

  // Sair da carga não desfaz sozinho o `expedido` que o POST da carga gravou:
  // sem esta devolução o pedido some da fila de embarque (que só lê
  // `aprovado`/`concluido`/`faturado`) e a tela promete "de volta na fila" sem
  // entregar. O status devolvido é o que o pedido tinha ao embarcar (0362) —
  // `aprovado` fixo fazia um `faturado` voltar como se não tivesse nota.
  const statusDeVolta = itemRow.status_comercial_ao_embarcar ?? "aprovado";
  await supabase
    .from("commercial_orders")
    .update({ status: statusDeVolta })
    .eq("organization_id", authz.org.orgId)
    .eq("id", orderId)
    .eq("status", "expedido");

  await audit({
    organizationId: authz.org.orgId,
    actorUserId: authz.user.id,
    action: "shipment_order.removed",
    resourceType: "shipment_orders",
    resourceId: (item as unknown as { id: string }).id,
    requestId,
  });

  return ok({ order_id: orderId }, { requestId });
}
