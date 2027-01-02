/**
 * GET /api/v1/expedicao-bff/commercial-orders/[id] — detalhe do pedido
 * comercial para o console (Fase 1, somente leitura).
 *
 * Sessão de console (`expedicao:read`), tenant só de `sessao.organizationId`;
 * id inválido, inexistente ou de outra organização → o MESMO 404 uniforme.
 * Devolve pedido (colunas canônicas + nome do contato/vendedor/emitente),
 * itens (colunas canônicas), contato mínimo e os totais gravados do pedido.
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { ok } from "@/lib/api/wrappers";
import { autenticarConsole } from "@/lib/expedicao-bff/console-auth";
import {
  buscarPedidoConsole,
  chavesDeQueryPedidos,
  comHeadersPedidosConsole,
  PEDIDOS_CONSOLE_HEADERS,
  respostaErroInternoPedidos,
  respostaNaoEncontradoPedidos,
  respostaValidacaoPedidos,
} from "@/lib/expedicao-bff/pedidos-console";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
): Promise<Response> {
  const requestId = randomUUID();
  const auth = await autenticarConsole(req, {
    requestId,
    escopo: "expedicao:read",
    // O detalhe não aceita query: chaves de tenant/desconhecidas caem no 422
    // `validacao` do handler, não no 400 do guard.
    permitirQuery: chavesDeQueryPedidos(req),
  });
  if (!auth.ok) return comHeadersPedidosConsole(auth.response);

  if ([...req.nextUrl.searchParams.keys()].length > 0) {
    return comHeadersPedidosConsole(respostaValidacaoPedidos(requestId));
  }

  const { id } = await ctx.params;
  try {
    const detalhe = await buscarPedidoConsole({
      organizationId: auth.sessao.organizationId,
      id,
    });
    if (!detalhe) {
      return comHeadersPedidosConsole(respostaNaoEncontradoPedidos(requestId));
    }
    return comHeadersPedidosConsole(
      ok(detalhe, { requestId, headers: { ...PEDIDOS_CONSOLE_HEADERS } }),
    );
  } catch {
    return comHeadersPedidosConsole(respostaErroInternoPedidos(requestId));
  }
}
