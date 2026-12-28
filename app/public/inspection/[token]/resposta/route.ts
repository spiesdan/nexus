/**
 * POST /public/inspection/:token/resposta — resposta do formulário de inspeção
 * pública (0401, ADV-PUB-04). Token fraco/ausente/desconhecido/expirado →
 * 404 uniforme sem escrita e sem marcador de company; rate limit em três
 * camadas (global 5000/min + por token em hash + por IP via ipDoCliente;
 * 429 + Retry-After); headers no-store e Referrer-Policy no-referrer.
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";
import { z } from "zod";

import { fail, ok } from "@/lib/api/wrappers";
import {
  consumirLimitePublico,
  enviarRespostaInspecao,
  HEADERS_PUBLICOS,
} from "@/lib/expedicao-bff/publico";
import { lerJsonEstrito } from "@/lib/expedicao-bff/requisicao";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const bodySchema = z
  .object({
    resposta: z.string().trim().min(1).max(2000),
    texto: z.string().trim().max(4000).optional(),
    synthetic: z.boolean().optional(),
  })
  .strict();

const LIMITE_POR_JANELA = 20;
const JANELA_SEC = 60;

export async function POST(
  req: NextRequest,
  ctx: { params: Promise<{ token: string }> },
): Promise<Response> {
  const requestId = randomUUID();
  const { token } = await ctx.params;
  const limite = await consumirLimitePublico(
    req.headers,
    "inspection_resposta",
    LIMITE_POR_JANELA,
    JANELA_SEC,
    token,
  );
  if (!limite.permitido) {
    return fail("rate_limited", "Muitas tentativas. Tente novamente em instantes.", 429, {
      requestId,
      headers: { ...HEADERS_PUBLICOS, "Retry-After": String(limite.retryAfterSec) },
    });
  }

  const body = await lerJsonEstrito(req, bodySchema, requestId, 8192);
  if (!body.ok) return body.response;
  let resultado: { id: string } | null = null;
  try {
    resultado = await enviarRespostaInspecao({
      token,
      resposta: body.data.resposta,
      texto: body.data.texto ?? null,
    });
  } catch {
    resultado = null;
  }
  if (!resultado) {
    return fail("not_found", "Recurso não encontrado.", 404, {
      requestId,
      headers: HEADERS_PUBLICOS,
    });
  }
  return ok({ id: resultado.id }, { requestId, headers: HEADERS_PUBLICOS });
}
