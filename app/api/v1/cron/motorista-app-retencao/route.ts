/**
 * GET|POST /api/v1/cron/motorista-app-retencao — expurgo técnico LGPD do app
 * motorista (0397): idempotência vencida, credenciais antigas (>30 dias após
 * expirar/revogar) e IP de último acesso após 90 dias. Auth: Bearer
 * INTERNAL_CRON_SECRET|INTERNAL_SECRET, fail-closed. Só service role.
 */
import { randomUUID, timingSafeEqual } from "node:crypto";
import type { NextRequest } from "next/server";

import { fail, ok } from "@/lib/api/wrappers";
import { env } from "@/lib/env";
import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

function segredoConfere(provided: string, accepted: string[]): boolean {
  if (!provided) return false;
  const a = Buffer.from(provided);
  for (const s of accepted) {
    const b = Buffer.from(s);
    if (a.length === b.length && timingSafeEqual(a, b)) return true;
  }
  return false;
}

async function handle(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  const auth = req.headers.get("authorization") ?? "";
  const bearer = auth.startsWith("Bearer ") ? auth.slice("Bearer ".length).trim() : "";
  const provided = bearer || req.headers.get("x-cron-secret")?.trim() || "";
  const accepted = [env.INTERNAL_CRON_SECRET, env.INTERNAL_SECRET].filter(Boolean);
  if (accepted.length === 0 || !segredoConfere(provided, accepted)) {
    return fail("forbidden", "Cron secret missing or invalid.", 403, { requestId });
  }

  try {
    const admin = createAdminClient();
    const { data, error } = await admin.rpc("fn_motorista_app_expurgar");
    if (error) {
      logger.error("[motorista-app-retencao] expurgo falhou", {
        requestId,
        code: error.code ?? "rpc_error",
      });
      return fail("internal_error", "Falha ao expurgar retenção do app motorista.", 500, {
        requestId,
      });
    }
    const resultado = (data ?? {}) as Record<string, number>;
    if (
      (resultado.idempotencia_apagadas ?? 0) > 0 ||
      (resultado.credenciais_apagadas ?? 0) > 0 ||
      (resultado.ips_limpos ?? 0) > 0 ||
      (resultado.posicoes_apagadas ?? 0) > 0
    ) {
      logger.info("[motorista-app-retencao] expurgo executado", { requestId, ...resultado });
    }
    return ok(resultado, { requestId });
  } catch (err) {
    logger.error("[motorista-app-retencao] exceção", {
      requestId,
      error: err instanceof Error ? err.name : "unknown",
    });
    return fail("internal_error", "Falha ao expurgar retenção do app motorista.", 500, {
      requestId,
    });
  }
}

export async function GET(req: NextRequest): Promise<Response> {
  return handle(req);
}

export async function POST(req: NextRequest): Promise<Response> {
  return handle(req);
}
