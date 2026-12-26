/**
 * GET  /api/v1/motorista-app/manifests/:id          — detalhe + stops derivados
 * GET  /api/v1/motorista-app/manifests/:id/route    — geometria salva (sem recalcular)
 * POST /api/v1/motorista-app/manifests/:id/route/confirm — CAS de versão
 * Demais sub-rotas do app (optimize/sequence/stops) → 501 n2_nao_habilitado.
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";
import { z } from "zod";

import { audit } from "@/lib/audit";
import { logger } from "@/lib/logger";
import {
  carregarManifestoDetalhe,
  carregarRotaDoManifesto,
  motoristaTemCarga,
} from "@/lib/motorista-app/expedicao";
import { failApp, lerJsonLimitado, okApp } from "@/lib/motorista-app/http";
import { limitarRotaMotorista, requireMotoristaApp } from "@/lib/motorista-app/guard";
import {
  finalizarRespostaIdempotente,
  iniciarIdempotenciaMotorista,
} from "@/lib/motorista-app/idempotencia";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

const confirmarSchema = z.object({ versao: z.number().int().min(1).max(32000) });

async function n2(): Promise<Response> {
  const requestId = randomUUID();
  return failApp("n2_nao_habilitado", "Disponível em fase posterior.", 501, { requestId });
}

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string; recurso?: string[] }> },
): Promise<Response> {
  const requestId = randomUUID();
  const auth = await requireMotoristaApp(req, { requestId, rota: "manifests/detalhe" });
  if (!auth.ok) return auth.response;

  const { id, recurso } = await params;
  const admin = createAdminClient();
  if (!recurso || recurso.length === 0) {
    const detalhe = await carregarManifestoDetalhe(admin, auth.ctx, id);
    if (!detalhe) return failApp("not_found", "Carga não encontrada.", 404, { requestId });
    return okApp(detalhe, { requestId });
  }
  if (recurso.length === 1 && recurso[0] === "route") {
    const rota = await carregarRotaDoManifesto(admin, auth.ctx, id);
    if (!rota) return failApp("not_found", "Carga não encontrada.", 404, { requestId });
    return okApp(rota, { requestId });
  }
  return failApp("n2_nao_habilitado", "Disponível em fase posterior.", 501, { requestId });
}

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string; recurso?: string[] }> },
): Promise<Response> {
  const requestId = randomUUID();
  const auth = await requireMotoristaApp(req, { requestId, rota: "manifests/route" });
  if (!auth.ok) return auth.response;

  const { id, recurso } = await params;
  if (!(recurso?.length === 2 && recurso[0] === "route" && recurso[1] === "confirm")) {
    return failApp("n2_nao_habilitado", "Disponível em fase posterior.", 501, { requestId });
  }

  const limiteRota = await limitarRotaMotorista(auth.ctx, "manifests/route/confirm", 120, 60);
  if (limiteRota !== null) {
    return failApp("rate_limited", "Muitas requisições. Tente de novo em instantes.", 429, {
      requestId,
      headers: { "Retry-After": String(limiteRota) },
    });
  }

  const lido = await lerJsonLimitado(req, 300 * 1024);
  if (!lido.ok) return failApp(lido.code, lido.message, lido.status, { requestId });
  const parsed = confirmarSchema.safeParse(lido.data);
  if (!parsed.success) {
    return failApp("validation_failed", "Versão inválida.", 422, { requestId });
  }

  const admin = createAdminClient();
  const inicio = await iniciarIdempotenciaMotorista(req, admin, auth.ctx, {
    endpoint: `POST manifests/${id}/route/confirm`,
    body: parsed.data,
    requestId,
  });
  if (!inicio.ok) return inicio.response;

  try {
    if (!(await motoristaTemCarga(admin, auth.ctx.organizationId, auth.ctx.driverId, id))) {
      await inicio.reserva.abortar();
      return failApp("not_found", "Carga não encontrada.", 404, { requestId });
    }
    const agora = new Date().toISOString();
    const { data: atualizado, error } = await admin
      .from("shipments")
      .update({
        rota_versao_confirmada: parsed.data.versao,
        rota_confirmada_em: agora,
        updated_at: agora,
      })
      .eq("id", id)
      .eq("organization_id", auth.ctx.organizationId)
      .eq("status", "em_rota")
      .eq("rota_versao", parsed.data.versao)
      .select("id, rota_versao, rota_versao_confirmada, rota_confirmada_em")
      .maybeSingle();
    if (error) {
      await inicio.reserva.abortar();
      logger.error("[motorista-app] erro ao confirmar rota", { requestId, code: error.code });
      return failApp("internal_error", "Erro ao confirmar a rota.", 500, { requestId });
    }
    if (!atualizado) {
      await inicio.reserva.abortar();
      return failApp("state_conflict", "Essa versão não é mais a atual.", 409, { requestId });
    }
    await audit({
      action: "motorista_app.route_confirmed",
      actorUserId: auth.ctx.userId,
      organizationId: auth.ctx.organizationId,
      resourceType: "shipments",
      resourceId: id,
      requestId,
      metadata: {
        driver_id: auth.ctx.driverId,
        versao: parsed.data.versao,
        canal: "motorista_app",
      },
    });
    const linha = atualizado as unknown as {
      id: string;
      rota_versao: number;
      rota_versao_confirmada: number | null;
      rota_confirmada_em: string | null;
    };
    const res = okApp(
      {
        manifest_id: linha.id,
        versao: linha.rota_versao,
        rota_versao_confirmada: linha.rota_versao_confirmada,
        rota_confirmada_em: linha.rota_confirmada_em,
      },
      { requestId },
    );
    return finalizarRespostaIdempotente(inicio.reserva, res, requestId);
  } catch (err) {
    await inicio.reserva.abortar();
    logger.error("[motorista-app] erro inesperado ao confirmar rota", {
      requestId,
      error: err instanceof Error ? err.name : "unknown",
    });
    return failApp("internal_error", "Erro ao confirmar a rota.", 500, { requestId });
  }
}

export async function PATCH(): Promise<Response> {
  return n2();
}
export async function PUT(): Promise<Response> {
  return n2();
}
export async function DELETE(): Promise<Response> {
  return n2();
}
