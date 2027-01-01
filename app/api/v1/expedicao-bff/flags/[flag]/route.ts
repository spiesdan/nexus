/**
 * PUT /api/v1/expedicao-bff/flags/:flag — P4.2-09 (`p4209-v1`).
 *
 * Liga/desliga a flag da organização da sessão: `manager+`
 * (`expedicao:manage`), `Idempotency-Key` obrigatório, corpo estrito
 * `{"habilitada": true|false}` (qualquer outra chave/tipo → 422). Flag fora do
 * formato/desconhecida → 404 `flag_desconhecida`; a zona audita e invalida só
 * o cache da organização.
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { autenticarConsole } from "@/lib/expedicao-bff/console-auth";
import {
  corpoFlagP4209Valido,
  erroP4209,
  flagP4209Valida,
  lerObjetoEstritoP4209,
  responderZonaP4209,
  respostaFlagDesconhecidaP4209,
  validarIdempotencyKeyP4209,
} from "@/lib/expedicao-bff/p4-2-09-http";
import { atualizarFlagP4209 } from "@/lib/expedicao-bff/p4-2-09-settings";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type Params = { params: Promise<{ flag: string }> };

export async function PUT(req: NextRequest, { params }: Params): Promise<Response> {
  const requestId = randomUUID();
  const auth = await autenticarConsole(req, { requestId, escopo: "expedicao:manage" });
  if (!auth.ok) return auth.response;
  const { flag } = await params;
  if (!flagP4209Valida(flag)) return respostaFlagDesconhecidaP4209(requestId);
  const idem = validarIdempotencyKeyP4209(req, requestId);
  if (idem) return idem;
  const body = await lerObjetoEstritoP4209(req, requestId);
  if (!body.ok) return body.response;
  if (!corpoFlagP4209Valido(body.corpo)) {
    return erroP4209("payload_invalido", 'Envie apenas {"habilitada": true|false}.', 422, requestId);
  }
  return responderZonaP4209(
    atualizarFlagP4209(auth.sessao, flag, body.corpo.habilitada as boolean),
    requestId,
  );
}
