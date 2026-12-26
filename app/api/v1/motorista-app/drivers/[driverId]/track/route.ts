/**
 * POST /api/v1/motorista-app/drivers/:driverId/track — GPS com o app aberto.
 *
 * Só carga `em_rota` atribuída ao motorista do token. Com mais de uma carga
 * `em_rota`, NÃO adivinha: exige `shipment_id` da carga ativa selecionada no
 * app. Mantém o teto de 500 pontos por carga e a poda atual (mesma regra de
 * `POST /shipments/[id]/rota/posicao`). Heading/speed/altitude/activity/
 * is_moving/battery são aceitos e ignorados no N1. Sem audit por ping e sem
 * latitude/longitude em log.
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";
import { z } from "zod";

import { idsDeCargasDoMotorista, motoristaTemCarga } from "@/lib/motorista-app/expedicao";
import { failApp, lerJsonLimitado, okApp } from "@/lib/motorista-app/http";
import { limitarRotaMotorista, requireMotoristaApp, type ContextoMotorista } from "@/lib/motorista-app/guard";
import {
  finalizarRespostaIdempotente,
  iniciarIdempotenciaMotorista,
} from "@/lib/motorista-app/idempotencia";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

const TETO_POR_CARGA = 500;

const corpoSchema = z
  .object({
    shipment_id: z.string().uuid().optional(),
    latitude: z.number().min(-90).max(90),
    longitude: z.number().min(-180).max(180),
    precisao_m: z.number().min(0).max(100000).nullable().optional(),
    heading: z.unknown().optional(),
    speed: z.unknown().optional(),
    altitude: z.unknown().optional(),
    activity: z.unknown().optional(),
    is_moving: z.unknown().optional(),
    battery: z.unknown().optional(),
  })
  .passthrough();

async function resolverCargaAtiva(
  admin: ReturnType<typeof createAdminClient>,
  ctx: ContextoMotorista,
  shipmentIdEnviado: string | undefined,
): Promise<{ ok: true; shipmentId: string } | { ok: false; status: number; code: string; message: string }> {
  if (shipmentIdEnviado) {
    if (!(await motoristaTemCarga(admin, ctx.organizationId, ctx.driverId, shipmentIdEnviado))) {
      return { ok: false, status: 404, code: "not_found", message: "Carga não encontrada." };
    }
    const { data: carga } = await admin
      .from("shipments")
      .select("status")
      .eq("organization_id", ctx.organizationId)
      .eq("id", shipmentIdEnviado)
      .maybeSingle();
    if ((carga as unknown as { status?: string } | null)?.status !== "em_rota") {
      return { ok: false, status: 409, code: "state_conflict", message: "A carga não está em rota." };
    }
    return { ok: true, shipmentId: shipmentIdEnviado };
  }

  const ids = await idsDeCargasDoMotorista(admin, ctx.organizationId, ctx.driverId);
  if (ids.length === 0) {
    return { ok: false, status: 409, code: "state_conflict", message: "Nenhuma carga em rota." };
  }
  const { data: cargas } = await admin
    .from("shipments")
    .select("id")
    .eq("organization_id", ctx.organizationId)
    .in("id", ids)
    .eq("status", "em_rota");
  const emRota = (cargas ?? []) as unknown as Array<{ id: string }>;
  if (emRota.length === 0) {
    return { ok: false, status: 409, code: "state_conflict", message: "Nenhuma carga em rota." };
  }
  if (emRota.length > 1) {
    return {
      ok: false,
      status: 409,
      code: "state_conflict",
      message: "Há mais de uma carga em rota: informe shipment_id da carga ativa.",
    };
  }
  return { ok: true, shipmentId: emRota[0]!.id };
}

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ driverId: string }> },
): Promise<Response> {
  const requestId = randomUUID();
  const auth = await requireMotoristaApp(req, { requestId, rota: "drivers/track" });
  if (!auth.ok) return auth.response;

  const { driverId } = await params;
  if (driverId !== auth.ctx.driverId) {
    return failApp("not_found", "Motorista não encontrado.", 404, { requestId });
  }

  const retryAfter = await limitarRotaMotorista(auth.ctx, "track", 120, 60);
  if (retryAfter !== null) {
    return failApp("rate_limited", "Muitas requisições de posição. Tente de novo em instantes.", 429, {
      requestId,
      headers: { "Retry-After": String(retryAfter) },
    });
  }

  const lido = await lerJsonLimitado(req, 300 * 1024);
  if (!lido.ok) return failApp(lido.code, lido.message, lido.status, { requestId });
  const parsed = corpoSchema.safeParse(lido.data);
  if (!parsed.success) {
    return failApp("validation_failed", "Dados de posição inválidos.", 422, { requestId });
  }

  const admin = createAdminClient();
  const inicio = await iniciarIdempotenciaMotorista(req, admin, auth.ctx, {
    endpoint: `POST drivers/${driverId}/track`,
    body: parsed.data,
    requestId,
  });
  if (!inicio.ok) return inicio.response;

  try {
    const resolvida = await resolverCargaAtiva(admin, auth.ctx, parsed.data.shipment_id);
    if (!resolvida.ok) {
      await inicio.reserva.abortar();
      return failApp(resolvida.code, resolvida.message, resolvida.status, { requestId });
    }
    const { error } = await admin.from("shipment_positions").insert({
      organization_id: auth.ctx.organizationId,
      shipment_id: resolvida.shipmentId,
      latitude: parsed.data.latitude,
      longitude: parsed.data.longitude,
      precisao_m: parsed.data.precisao_m ?? null,
      por: auth.ctx.userId,
    });
    if (error) {
      await inicio.reserva.abortar();
      return failApp("internal_error", "Erro ao registrar a posição.", 500, { requestId });
    }

    // Poda: mantém os 500 mais novos por carga, como no posicao atual.
    const { data: excedentes } = await admin
      .from("shipment_positions")
      .select("id")
      .eq("organization_id", auth.ctx.organizationId)
      .eq("shipment_id", resolvida.shipmentId)
      .order("em", { ascending: false })
      .range(TETO_POR_CARGA, TETO_POR_CARGA + 100);
    const idsFora = ((excedentes ?? []) as unknown as Array<{ id: string }>).map((p) => p.id);
    if (idsFora.length > 0) {
      await admin
        .from("shipment_positions")
        .delete()
        .eq("organization_id", auth.ctx.organizationId)
        .eq("shipment_id", resolvida.shipmentId)
        .in("id", idsFora);
    }

    const res = okApp({ aceito: true, shipment_id: resolvida.shipmentId }, { requestId });
    return finalizarRespostaIdempotente(inicio.reserva, res, requestId);
  } catch {
    await inicio.reserva.abortar();
    return failApp("internal_error", "Erro ao registrar a posição.", 500, { requestId });
  }
}
