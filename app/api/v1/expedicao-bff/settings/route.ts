/**
 * GET /api/v1/expedicao-bff/settings — P4.2-09 (contrato `p4209-v1`).
 *
 * Vitrine de todas as categorias efetivas da organização da sessão
 * (`{ data: { versao, categorias }, meta: { gerado_em } }`). Sessão de console
 * (`viewer+`, `expedicao:read`), tenant só da sessão, sem query/tenant no
 * request, `no-store, private`; erro de negócio da zona preservado e
 * indisponibilidade em 503 fixo.
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { autenticarConsole } from "@/lib/expedicao-bff/console-auth";
import { responderZonaP4209 } from "@/lib/expedicao-bff/p4-2-09-http";
import { listarSettingsP4209 } from "@/lib/expedicao-bff/p4-2-09-settings";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  const auth = await autenticarConsole(req, { requestId, escopo: "expedicao:read" });
  if (!auth.ok) return auth.response;
  return responderZonaP4209(listarSettingsP4209(auth.sessao), requestId);
}
