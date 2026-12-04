/**
 * GET/POST /api/v1/cron/geocode — o dreno da geocodificação automática.
 *
 * Consome `shipment.geocode_requested` e `contact.geocode_requested` do
 * `event_log`. Lote pequeno de propósito: cada endereço pode custar a cadeia
 * inteira do Nominatim (~10 consultas × 1,1 s). O `event-log-drain` genérico
 * não registra estes tipos — sem isso, 50 eventos no mesmo tick estourariam o
 * timeout de 45 s e o lote não terminaria nem deixaria os demais rodarem.
 *
 * Auth: Bearer INTERNAL_CRON_SECRET|INTERNAL_SECRET, fail-closed.
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { env } from "@/lib/env";
import { logger } from "@/lib/logger";
import { drenarGeocodificacao } from "@/lib/rotas/geocodificacao-worker";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

async function handle(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();

  const auth = req.headers.get("authorization") ?? "";
  const bearer = auth.startsWith("Bearer ") ? auth.slice("Bearer ".length).trim() : "";
  const provided = bearer || (req.headers.get("x-cron-secret")?.trim() ?? "");
  const accepted = [env.INTERNAL_CRON_SECRET, env.INTERNAL_SECRET].filter(Boolean);
  if (accepted.length === 0 || !provided || !accepted.includes(provided)) {
    return fail("forbidden", "Cron secret missing or invalid.", 403, { requestId });
  }

  try {
    const resumo = await drenarGeocodificacao(createAdminClient(), {}, { limite: 3, orcamentoMs: 45_000 });
    // Rodada vazia não é mutação — a mesma régua dos outros crons.
    if (resumo.lidos > 0) {
      void audit({
        action: "shipment.rota.geocodificada",
        organizationId: null,
        bypassedRls: true,
        metadata: { origem: "cron_geocode", ...resumo },
        requestId,
      });
    }
    return ok(resumo, { requestId });
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    logger.error("[geocode.cron] dreno lançou", { erro: detail, requestId });
    return fail("internal_error", detail, 500, { requestId });
  }
}

export async function GET(req: NextRequest): Promise<Response> {
  return handle(req);
}

export async function POST(req: NextRequest): Promise<Response> {
  return handle(req);
}
