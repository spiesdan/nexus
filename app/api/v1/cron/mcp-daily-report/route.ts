/**
 * GET/POST /api/v1/cron/mcp-daily-report — relatório diário ao Boss.
 *
 * Agendado no scheduler às 21:00 UTC (18:00 America/Sao_Paulo). O corpo é
 * mínimo de propósito: todo o trabalho está em `enviarRelatorioDiario`, que
 * também é testado com relógio fixo e canal mockado.
 *
 * Auth: mesmo contrato dos demais crons (Bearer INTERNAL_CRON_SECRET|
 * INTERNAL_SECRET, fail-closed).
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { ok, fail } from "@/lib/api/wrappers";
import { env } from "@/lib/env";
import { enviarRelatorioDiario } from "@/lib/mcp/daily-report-job";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

function autorizado(req: NextRequest): boolean {
  const header = req.headers.get("authorization") ?? "";
  const token = header.replace(/^Bearer\s+/i, "");
  return [env.INTERNAL_CRON_SECRET, env.INTERNAL_SECRET].filter(Boolean).some((s) => s === token);
}

async function executar(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  if (!autorizado(req)) return fail("unauthorized", "Não autorizado.", 401, { requestId });
  const r = await enviarRelatorioDiario(createAdminClient());
  return ok(r, { requestId });
}

export async function GET(req: NextRequest): Promise<Response> {
  return executar(req);
}

export async function POST(req: NextRequest): Promise<Response> {
  return executar(req);
}
