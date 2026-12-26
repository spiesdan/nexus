/**
 * POST /api/v1/expedicao-bff/orders/:id/publish — publicação pelo BFF com
 * gate fail-closed C-08, grant curto assinado e idempotência por
 * `Idempotency-Key` (P1). Papel manager (`expedicao:manage`); corpo estrito
 * `{ versao }`; pendência do complemento → 422 estruturado sem publicar;
 * indisponibilidade → 503 sem publicar; replay devolve o mesmo resultado.
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { fail, ok } from "@/lib/api/wrappers";
import { corpoPublicacaoSchema, publicarPedidoBff } from "@/lib/expedicao-bff/pedidos";
import { lerJsonEstrito } from "@/lib/expedicao-bff/requisicao";
import {
  autenticarSessaoBff,
  naoEncontrado,
  NO_STORE,
} from "@/lib/expedicao-bff/sessao-bff";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const IDEM_RE = /^[A-Za-z0-9._:-]{8,200}$/;

export async function POST(
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
): Promise<Response> {
  const requestId = randomUUID();
  const auth = await autenticarSessaoBff(req, { requestId, escopo: "expedicao:manage" });
  if (!auth.ok) return auth.response;
  const { sessao } = auth;

  const idempotencyKey = req.headers.get("idempotency-key")?.trim() ?? "";
  if (!IDEM_RE.test(idempotencyKey)) {
    return fail("validation_failed", "Idempotency-Key inválido.", 422, {
      requestId,
      headers: NO_STORE,
    });
  }
  const body = await lerJsonEstrito(req, corpoPublicacaoSchema, requestId);
  if (!body.ok) return body.response;
  const { id } = await ctx.params;

  try {
    const resultado = await publicarPedidoBff({
      sessao,
      orderId: id,
      versao: body.data.versao,
      idempotencyKey,
      requestId,
    });
    if (resultado.ok) return ok(resultado.data, { requestId, headers: NO_STORE });
    if (resultado.status === 404) return naoEncontrado(requestId);
    if (resultado.status === 422) {
      return fail("unprocessable_entity", "Publicação bloqueada pelo gate.", 422, {
        requestId,
        headers: NO_STORE,
        details: { pendencias: resultado.pendencias ?? [] },
      });
    }
    if (resultado.status === 409) {
      return fail("state_conflict", "Conflito de estado na publicação.", 409, {
        requestId,
        headers: NO_STORE,
      });
    }
    if (resultado.status === 401) {
      return fail("unauthenticated", "Sessão inválida.", 401, {
        requestId,
        headers: NO_STORE,
      });
    }
    if (resultado.status === 403) {
      return fail("forbidden_role", "Permissão insuficiente.", 403, {
        requestId,
        headers: NO_STORE,
      });
    }
    return fail("unavailable", "Publicação indisponível.", 503, {
      requestId,
      headers: NO_STORE,
    });
  } catch {
    return fail("internal_error", "Não foi possível publicar o pedido.", 500, {
      requestId,
      headers: NO_STORE,
    });
  }
}
