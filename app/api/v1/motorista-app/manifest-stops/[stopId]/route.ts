/**
 * PATCH /api/v1/motorista-app/manifest-stops/:stopId — “Cheguei” na parada.
 *
 * Só `status: "arrived"`. Resolve o stop (destination_id ou legacy_<hash>) na
 * carga em rota do motorista do token e marca todos os pedidos pendentes do
 * destino como `em_atendimento`, carimbando `em_atendimento_em` com o
 * `ocorrido_em` do aparelho e `em_atendimento_por = user_id`. Idempotente por
 * `Idempotency-Key` (tabela própria, escopada por motorista).
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";
import { z } from "zod";

import { logger } from "@/lib/logger";
import { aplicarAtividadeDoPedido, ocorridoEmValido } from "@/lib/motorista-app/entregas";
import { motoristaTemCarga, resolverStopDoMotorista } from "@/lib/motorista-app/expedicao";
import { failApp, lerJsonLimitado, okApp } from "@/lib/motorista-app/http";
import { limitarRotaMotorista, requireMotoristaApp } from "@/lib/motorista-app/guard";
import {
  finalizarRespostaIdempotente,
  iniciarIdempotenciaMotorista,
} from "@/lib/motorista-app/idempotencia";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

const corpoSchema = z.object({
  status: z.literal("arrived"),
  ocorrido_em: z.string().optional(),
  latitude: z.number().min(-90).max(90).optional(),
  longitude: z.number().min(-180).max(180).optional(),
});

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ stopId: string }> },
): Promise<Response> {
  const requestId = randomUUID();
  const auth = await requireMotoristaApp(req, { requestId, rota: "manifest-stops/arrived" });
  if (!auth.ok) return auth.response;

  const limiteRota = await limitarRotaMotorista(auth.ctx, "manifest-stops/arrived", 120, 60);
  if (limiteRota !== null) {
    return failApp("rate_limited", "Muitas requisições. Tente de novo em instantes.", 429, {
      requestId,
      headers: { "Retry-After": String(limiteRota) },
    });
  }

  const lido = await lerJsonLimitado(req, 300 * 1024);
  if (!lido.ok) return failApp(lido.code, lido.message, lido.status, { requestId });
  const parsed = corpoSchema.safeParse(lido.data);
  if (!parsed.success) {
    return failApp("validation_failed", "Status inválido: use arrived.", 422, {
      requestId,
      details: parsed.error.flatten().fieldErrors as Record<string, unknown>,
    });
  }
  const ocorrido = ocorridoEmValido(parsed.data.ocorrido_em);
  if (!ocorrido.ok) return failApp("validation_failed", ocorrido.message, 422, { requestId });

  const admin = createAdminClient();
  const { stopId } = await params;
  const inicio = await iniciarIdempotenciaMotorista(req, admin, auth.ctx, {
    endpoint: `PATCH manifest-stops/${stopId}`,
    body: parsed.data,
    requestId,
  });
  if (!inicio.ok) return inicio.response;

  try {
    const resolvido = await resolverStopDoMotorista(admin, auth.ctx, stopId);
    if (!resolvido) {
      await inicio.reserva.abortar();
      return failApp("not_found", "Parada não encontrada.", 404, { requestId });
    }
    if (!(await motoristaTemCarga(admin, auth.ctx.organizationId, auth.ctx.driverId, resolvido.shipmentId))) {
      await inicio.reserva.abortar();
      return failApp("not_found", "Parada não encontrada.", 404, { requestId });
    }
    const { data: carga } = await admin
      .from("shipments")
      .select("status")
      .eq("organization_id", auth.ctx.organizationId)
      .eq("id", resolvido.shipmentId)
      .maybeSingle();
    if ((carga as unknown as { status?: string } | null)?.status !== "em_rota") {
      await inicio.reserva.abortar();
      return failApp("state_conflict", "A carga não está em rota.", 409, { requestId });
    }

    const orderIds = resolvido.stop.orders.map((o) => o.order_id);
    const { data: linhas } = await admin
      .from("shipment_orders")
      .select(
        "id, shipment_id, order_id, status, em_atendimento_em, em_atendimento_por, entregue_em, motivo, destination_id",
      )
      .eq("organization_id", auth.ctx.organizationId)
      .eq("shipment_id", resolvido.shipmentId)
      .in("order_id", orderIds);

    const respostaOrdens: Array<{ order_id: string; status: string }> = [];
    const agora = new Date().toISOString();
    for (const linha of (linhas ?? []) as unknown as Array<{
      id: string;
      shipment_id: string;
      order_id: string;
      status: string;
      em_atendimento_em: string | null;
      em_atendimento_por: string | null;
      entregue_em: string | null;
      motivo: string | null;
      destination_id: string | null;
    }>) {
      if (linha.status === "na_carga" || linha.status === "em_rota") {
        const res = await aplicarAtividadeDoPedido(
          admin,
          auth.ctx,
          linha,
          "em_rota",
          {
            status: "em_atendimento",
            ocorridoEm: ocorrido.iso ?? agora,
            requestId,
          },
        );
        if (!res.ok) {
          await inicio.reserva.abortar();
          return failApp(res.code, res.message, res.status, { requestId });
        }
        respostaOrdens.push({ order_id: linha.order_id, status: "em_atendimento" });
      } else {
        respostaOrdens.push({ order_id: linha.order_id, status: linha.status });
      }
    }

    const res = okApp(
      {
        manifest_id: resolvido.shipmentId,
        stop_id: resolvido.stop.id,
        status: "arrived",
        occurred_at: ocorrido.iso ?? agora,
        orders: respostaOrdens,
      },
      { requestId },
    );
    return finalizarRespostaIdempotente(inicio.reserva, res, requestId);
  } catch (err) {
    await inicio.reserva.abortar();
    logger.error("[motorista-app] erro inesperado em manifest-stops", {
      requestId,
      error: err instanceof Error ? err.name : "unknown",
    });
    return failApp("internal_error", "Erro ao registrar chegada.", 500, { requestId });
  }
}
