/**
 * GET /api/v1/expedicao-bff/flags — P4.2-09 (`p4209-v1`).
 *
 * Todas as flags conhecidas da organização da sessão (default `false`):
 * `{ data: [{ flag, rotulo, habilitada, padrao, atualizada_em }], meta: { versao } }`.
 * Sessão de console (`viewer+`), sem query/tenant no request, `no-store, private`.
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { autenticarConsole } from "@/lib/expedicao-bff/console-auth";
import { responderZonaP4209 } from "@/lib/expedicao-bff/p4-2-09-http";
import { listarFlagsP4209 } from "@/lib/expedicao-bff/p4-2-09-settings";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  const auth = await autenticarConsole(req, { requestId, escopo: "expedicao:read" });
  if (!auth.ok) return auth.response;
  return responderZonaP4209(listarFlagsP4209(auth.sessao), requestId);
}
