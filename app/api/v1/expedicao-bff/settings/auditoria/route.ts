/**
 * GET /api/v1/expedicao-bff/settings/auditoria?limite=50 — P4.2-09.
 *
 * Últimas alterações de settings/flags da organização (`{ data: itens,
 * meta: { total } }`), append-only, `limite` 1..200 (default 50 aplicado na
 * zona). Sessão de console (`viewer+`), `no-store, private`; parâmetro
 * repetido/fora da faixa → 422.
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { autenticarConsole } from "@/lib/expedicao-bff/console-auth";
import { lerLimiteAuditoriaP4209, responderZonaP4209 } from "@/lib/expedicao-bff/p4-2-09-http";
import { listarAuditoriaSettingsP4209 } from "@/lib/expedicao-bff/p4-2-09-settings";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  const auth = await autenticarConsole(req, {
    requestId,
    escopo: "expedicao:read",
    permitirQuery: ["limite"],
  });
  if (!auth.ok) return auth.response;
  const limite = lerLimiteAuditoriaP4209(req, requestId);
  if (!limite.ok) return limite.response;
  return responderZonaP4209(listarAuditoriaSettingsP4209(auth.sessao, limite.valor), requestId);
}
