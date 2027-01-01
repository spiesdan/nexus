/**
 * GET /api/v1/expedicao-bff/relatorios/tentativas-entrega?de&ate — P4.2-09.
 *
 * Delivery Attempts agregados por `status`, `reason` e `outcome` (só contagens
 * e chaves normalizadas, sem PII). Sessão de console (`viewer+`), `no-store,
 * private`; período inválido/longo → 422 da zona (`periodo_invalido` /
 * `periodo_muito_longo`); flag de relatórios off → 404 `modulo_desativado`.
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
  return responderZonaP4209(
    gerarRelatorioP4209(auth.sessao, "tentativas-entrega", periodo.valor),
    requestId,
  );
}
