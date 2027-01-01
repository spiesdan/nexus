/**
 * GET /api/v1/expedicao-bff/relatorios/widgets-home?de&ate — P4.2-09.
 *
 * Contagens agregadas para os cartões da home (pedidos no período/em aberto/
 * por status; tentativas no período/por status/por resultado). Sessão de
 * console (`viewer+`), `no-store, private`; período inválido/longo → 422 da
 * zona; flag de relatórios off → 404 `modulo_desativado`.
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
    gerarRelatorioP4209(auth.sessao, "widgets-home", periodo.valor),
    requestId,
  );
}
