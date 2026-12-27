/**
 * POST /public/tracking/:numero/verify — confere PIN do tracking público
 * (0401, ADV-PUB-05/08). PIN errado e número inexistente respondem o MESMO
 * 404 uniforme (status/cabeçalhos/corpo), sem marcador de company; rate limit
 * por IP+rota devolve 429 com Retry-After para A/B/inexistente na mesma janela.
 * Headers: Cache-Control no-store, Referrer-Policy no-referrer.
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";
import { z } from "zod";

import { fail, ok } from "@/lib/api/wrappers";
import {
  consumirLimitePublico,
  HEADERS_PUBLICOS,
  verificarPinTrackingPublico,
} from "@/lib/expedicao-bff/publico";
import { lerJsonEstrito } from "@/lib/expedicao-bff/requisicao";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const bodySchema = z.object({ pin: z.string().trim().min(1).max(64) }).strict();

const LIMITE_POR_JANELA = 10;
const JANELA_SEC = 60;

export async function POST(
  req: NextRequest,
  ctx: { params: Promise<{ numero: string }> },
): Promise<Response> {
  const requestId = randomUUID();
  const limite = await consumirLimitePublico(
    req.headers,
    "tracking_verify",
    LIMITE_POR_JANELA,
    JANELA_SEC,
  );
  if (!limite.permitido) {
    return fail("rate_limited", "Muitas tentativas. Tente novamente em instantes.", 429, {
      requestId,
      headers: { ...HEADERS_PUBLICOS, "Retry-After": String(limite.retryAfterSec) },
    });
  }

  const body = await lerJsonEstrito(req, bodySchema, requestId, 2048);
  if (!body.ok) return body.response;

  const { numero } = await ctx.params;
  let resultado: { numero: string } | null = null;
  try {
    resultado = await verificarPinTrackingPublico({ numero, pin: body.data.pin });
  } catch {
    resultado = null;
  }
  if (!resultado) {
    return fail("not_found", "Recurso não encontrado.", 404, {
      requestId,
      headers: HEADERS_PUBLICOS,
    });
  }
  return ok({ numero: resultado.numero }, { requestId, headers: HEADERS_PUBLICOS });
}
