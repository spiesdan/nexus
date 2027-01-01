/**
 * POST /public/tracking/:numero/verify — confere PIN do tracking público
 * (0401, ADV-PUB-05/08; P4.2-08 §4.1.1).
 *
 * Mantém o contrato compatível: corpo `{pin}` (ou `{pin,token}`) e resposta
 * de sucesso `{data:{numero}}`; aceita também `?token=` na query. Com o token
 * do link P4.2-08, chama `verificar-pin` da zona (HMAC `X-Expedicao-P4208` +
 * `ip_hmac`); no sucesso a zona devolve `comprovante_pin` (TTL ≤ 10 min), que
 * a rota grava em cookie `HttpOnly; Secure; SameSite=Lax; Path=/public/tracking`
 * — nunca em JSON, log ou localStorage — e o GET público o envia de volta no
 * `consultar`. Link sem PIN é ignorado (404 uniforme). Sem token (ou 404
 * uniforme da zona) vale o legado G2 com a trava de flag (só org desligada);
 * PIN errado/ausente/malformado e número inexistente respondem o MESMO 404
 * uniforme (status/cabeçalhos/corpo); rate limit em três camadas (global POST
 * 5000/min + por IP 10/60 s via ipDoCliente + por número em hash 15/min)
 * devolve 429 com Retry-After; zona 429/503 propagam sem fallback. Headers:
 * Cache-Control no-store, Referrer-Policy no-referrer, nosniff.
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";
import { z } from "zod";

import { fail, ok } from "@/lib/api/wrappers";
import { comprovantePinP4208Valido, montarSetCookieComprovanteP4208 } from "@/lib/expedicao-bff/p4-2-08-cookie";
import { P4208IndisponivelError, P4208MuitasRequisicoesError } from "@/lib/expedicao-bff/p4-2-08-erros";
import {
  consumirLimitePublico,
  HEADERS_PUBLICOS,
  verificarPinTrackingPublico,
} from "@/lib/expedicao-bff/publico";
import { lerJsonEstrito } from "@/lib/expedicao-bff/requisicao";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const bodySchema = z
  .object({
    pin: z.string().trim().min(1).max(64),
    token: z.string().trim().min(1).max(200).optional(),
  })
  .strict();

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
  const tokenQuery = req.nextUrl.searchParams.get("token")?.trim() || null;
  const token = body.data.token ?? tokenQuery;

  let resultado: { numero: string; comprovantePin?: string; expiraEm?: string } | null = null;
  try {
    resultado = await verificarPinTrackingPublico({
      numero,
      pin: body.data.pin,
      token,
      headers: req.headers,
    });
  } catch (erro) {
    if (erro instanceof P4208MuitasRequisicoesError) {
      return fail("rate_limited", "Muitas tentativas. Tente novamente em instantes.", 429, {
        requestId,
        headers: { ...HEADERS_PUBLICOS, "Retry-After": String(erro.retryAfterSec) },
      });
    }
    if (erro instanceof P4208IndisponivelError) {
      return fail("unavailable", "Serviço temporariamente indisponível.", 503, {
        requestId,
        headers: HEADERS_PUBLICOS,
      });
    }
    resultado = null;
  }
  if (!resultado) {
    return fail("not_found", "Recurso não encontrado.", 404, {
      requestId,
      headers: HEADERS_PUBLICOS,
    });
  }
  const headers: Record<string, string> = { ...HEADERS_PUBLICOS };
  if (comprovantePinP4208Valido(resultado.comprovantePin)) {
    headers["Set-Cookie"] = montarSetCookieComprovanteP4208(resultado.comprovantePin, resultado.expiraEm);
  }
  return ok({ numero: resultado.numero }, { requestId, headers });
}
