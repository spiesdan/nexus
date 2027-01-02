/**
 * DELETE /api/v1/expedicao-bff/cargas/[id]/orders/[orderId] — remove pedido da
 * carga em montagem (mesma regra de
 * `DELETE /api/v1/shipments/:id/orders/:orderId`: só item `na_carga` em carga
 * `montando`, remoção + renumeração atômica por `fn_remover_pedido_da_carga`,
 * pedido comercial volta ao status que tinha ao embarcar, auditoria).
 * `Idempotency-Key` + CSRF/Origin (`expedicao:write`); sem corpo.
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import {
  chavesDeQueryCargas,
  comHeadersCargasConsole,
  respostaValidacaoCargas,
} from "@/lib/expedicao-bff/cargas-console";
import {
  removerPedidoCargaEscrita,
  validarIdempotencyKeyCargaEscrita,
} from "@/lib/expedicao-bff/cargas-escrita";
import {
  respostaPapelNegadoCargaEscrita,
  responderEscritaComIdempotencia,
  temQueryCargaEscrita,
} from "@/lib/expedicao-bff/cargas-escrita-http";
import { autenticarConsole } from "@/lib/expedicao-bff/console-auth";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type Params = { params: Promise<{ id: string; orderId: string }> };

export async function DELETE(req: NextRequest, ctx: Params): Promise<Response> {
  const requestId = randomUUID();
  const auth = await autenticarConsole(req, {
    requestId,
    escopo: "expedicao:write",
    permitirQuery: chavesDeQueryCargas(req),
  });
  if (!auth.ok) return comHeadersCargasConsole(auth.response);
  if (auth.sessao.papel !== "agent" && auth.sessao.papel !== "manager") {
    return respostaPapelNegadoCargaEscrita(
      requestId,
      "Remover pedidos exige perfil de operador ou gestor.",
    );
  }
  if (temQueryCargaEscrita(req)) {
    return comHeadersCargasConsole(respostaValidacaoCargas(requestId));
  }
  const idemInvalido = validarIdempotencyKeyCargaEscrita(req, requestId);
  if (idemInvalido) return comHeadersCargasConsole(idemInvalido);

  const chave = (req.headers.get("idempotency-key") ?? "").trim();
  const { id, orderId } = await ctx.params;

  return responderEscritaComIdempotencia({
    requestId,
    organizationId: auth.sessao.organizationId,
    endpoint: "DELETE /api/v1/expedicao-bff/cargas/:id/orders/:orderId",
    chave,
    payloadHash: { method: "DELETE", path: req.nextUrl.pathname, order_id: orderId },
    executar: async () => ({
      status: 200,
      data: await removerPedidoCargaEscrita({
        organizationId: auth.sessao.organizationId,
        usuarioId: auth.sessao.userId,
        cargaId: id,
        orderId,
        requestId,
        rota: req.nextUrl.pathname,
      }),
    }),
  });
}
