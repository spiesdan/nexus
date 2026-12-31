/**
 * GET /api/v1/expedicao-bff/orders/:id/comercial-fiscal — AD-P4.1-06.
 *
 * Bloco "Pedido comercial e fiscal" somente leitura: `{ data:
 * pedidoComercialFiscal }` com itens/valor/condição/situação fiscal,
 * `documento_fiscal_url`/`pedido_url` em caminho same-origin e o selo
 * `reconferir` vindo do servidor. Sessão de console (`viewer+`), 404 uniforme
 * para pedido inexistente ou de outra org, `no-store`; preço/item/fiscal nunca
 * são editáveis por aqui.
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { ok } from "@/lib/api/wrappers";
import { NO_STORE } from "@/lib/expedicao-bff/console-auth";
import { carregarPedidoComercialFiscalP4 } from "@/lib/expedicao-bff/p4-1-f2-pedido";
import { responderErroP4_1 } from "@/lib/expedicao-bff/p4-1-erros";
import { autenticarConsoleComPapel } from "@/lib/expedicao-bff/p4-1-http";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type Params = { params: Promise<{ id: string }> };

export async function GET(req: NextRequest, { params }: Params): Promise<Response> {
  const requestId = randomUUID();
  const auth = await autenticarConsoleComPapel(req, {
    requestId,
    acao: "ler",
    escopo: "expedicao:read",
    mensagemNegado: "Leitura do pedido comercial exige perfil de leitura.",
  });
  if (!auth.ok) return auth.response;
  const { id } = await params;
  try {
    const pedido = await carregarPedidoComercialFiscalP4({
      organizationId: auth.sessao.organizationId,
      orderId: id,
    });
    return ok(pedido, { requestId, headers: NO_STORE });
  } catch (erro) {
    return responderErroP4_1(erro, requestId, {
      mensagemIndisponivel: "Dados comerciais do pedido indisponíveis.",
    });
  }
}
