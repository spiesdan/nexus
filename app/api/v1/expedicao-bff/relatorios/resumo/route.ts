/**
 * GET /api/v1/expedicao-bff/relatorios/resumo?de&ate — P4.2-09 (`p4209-v1`).
 *
 * Pedidos por status + agregado de tentativas de entrega no período (default
 * últimos 7 dias, máximo 92, validado na zona). Sessão de console (`viewer+`),
 * sem PII, `no-store, private`; módulo desligado na organização → 404
 * `modulo_desativado` preservado da zona.
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { autenticarConsole } from "@/lib/expedicao-bff/console-auth";
import { lerPeriodoRelatorioP4209, responderZonaP4209 } from "@/lib/expedicao-bff/p4-2-09-http";
import { gerarRelatorioP4209 } from "@/lib/expedicao-bff/p4-2-09-settings";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  const auth = await autenticarConsole(req, {
    requestId,
    escopo: "expedicao:read",
    permitirQuery: ["de", "ate"],
  });
  if (!auth.ok) return auth.response;
  const periodo = lerPeriodoRelatorioP4209(req, requestId);
  if (!periodo.ok) return periodo.response;
  return responderZonaP4209(gerarRelatorioP4209(auth.sessao, "resumo", periodo.valor), requestId);
}
