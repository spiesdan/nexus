/**
 * GET /api/v1/expedicao/reports/:id — superfície FECHADA por contrato (D-25):
 * o relatório é acessado somente pelo arquivo efêmero gerado na exportação
 * (`GET /api/v1/expedicao/exports/:id/download`). Responde 404 uniforme para
 * qualquer id (existente, de outra company ou inexistente), sem enumerar.
 */
import { randomUUID } from "node:crypto";

import type { NextRequest } from "next/server";

import { autenticarConsoleOuServico } from "@/lib/expedicao-bff/console-auth";
import { naoEncontrado } from "@/lib/expedicao-bff/sessao-bff";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  const auth = await autenticarConsoleOuServico(req, {
    requestId,
    escopo: "expedicao:read",
  });
  if (!auth.ok) return auth.response;
  return naoEncontrado(requestId);
}
