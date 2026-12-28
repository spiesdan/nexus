/**
 * POST /public/tracking/:numero/verify — confere PIN do tracking público
 * (0401, ADV-PUB-05/08). PIN errado e número inexistente respondem o MESMO
 * 404 uniforme (status/cabeçalhos/corpo), sem marcador de company; rate limit
 * em três camadas (global 5000/min + por número em hash + por IP via
 * ipDoCliente) devolve 429 com Retry-After; a mesma janela por IP vale para
 * A/B/inexistente. Headers: Cache-Control no-store, Referrer-Policy no-referrer.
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
  const { numero } = await ctx.params;
  const limite = await consumirLimitePublico(
    req.headers,
    "tracking_verify",
    LIMITE_POR_JANELA,
    JANELA_SEC,
    numero,
  );
  if (!limite.permitido) {
    return fail("rate_limited", "Muitas tentativas. Tente novamente em instantes.", 429, {
      requestId,
      headers: { ...HEADERS_PUBLICOS, "Retry-After": String(limite.retryAfterSec) },
    });
  }

  const body = await lerJsonEstrito(req, bodySchema, requestId, 2048);
  if (!body.ok) return body.response;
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
