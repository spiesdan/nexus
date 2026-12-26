/**
 * GET /api/v1/expedicao-bff/orders/:id — consumidor BFF que usa o token curto
 * Fleetbase SÓ no servidor (P1, A-03b). Pedido de outra company/inexistente →
 * 404 uniforme; resposta nunca contém token/segredo; corpo strict sem query de
 * tenant/parâmetros livres.
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { fail, ok } from "@/lib/api/wrappers";
import { buscarPedidoBff, PedidoIndisponivelError } from "@/lib/expedicao-bff/pedidos";
import {
  autenticarSessaoBff,
  naoEncontrado,
  NO_STORE,
} from "@/lib/expedicao-bff/sessao-bff";
import {
  TokenFleetbaseIndisponivelError,
  TokenFleetbaseNaoAutorizadoError,
} from "@/lib/expedicao-bff/token-fleetbase";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
): Promise<Response> {
  const requestId = randomUUID();
  const auth = await autenticarSessaoBff(req, { requestId, escopo: "expedicao:read" });
  if (!auth.ok) return auth.response;
  const { sessao } = auth;
  const { id } = await ctx.params;

  try {
    const pedido = await buscarPedidoBff({ sessao, orderId: id });
    if (pedido === null) return naoEncontrado(requestId);
    return ok({ pedido }, { requestId, headers: NO_STORE });
  } catch (erro) {
    if (erro instanceof TokenFleetbaseNaoAutorizadoError) {
      return fail("forbidden_role", "Permissão insuficiente.", 403, {
        requestId,
        headers: NO_STORE,
      });
    }
    if (erro instanceof TokenFleetbaseIndisponivelError || erro instanceof PedidoIndisponivelError) {
      return fail("unavailable", "Ordens da Expedição indisponíveis.", 503, {
        requestId,
        headers: NO_STORE,
      });
    }
    return fail("internal_error", "Não foi possível ler o pedido.", 500, {
      requestId,
      headers: NO_STORE,
    });
  }
}
