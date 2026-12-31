/**
 * GET /api/v1/expedicao-bff/cargas/:id/enderecos — AD-P4.1-05.
 *
 * Endereço/CNEFE/"é aqui" + metadado do mapa por parada (destino) da carga:
 * `{ data: { total, itens: [{ destination_id, order_ids, endereco }] } }`.
 * Endereço vem do snapshot da carga (fallback cadastro do cliente), precisão e
 * fonte são decididas pelo servidor; sem coordenada → null (nunca pino
 * inventado). Google é opcional no servidor; sem chave o mapa degrada para o
 * fallback same-origin OSM/OpenFreeMap com atribuição visível.
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { ok } from "@/lib/api/wrappers";
import { NO_STORE } from "@/lib/expedicao-bff/console-auth";
import { carregarEnderecosCargaP4 } from "@/lib/expedicao-bff/p4-1-f2-carga";
import { responderErroP4_1 } from "@/lib/expedicao-bff/p4-1-erros";
import {
  autenticarConsoleComPapel,
  limitarUsoCaroP4,
} from "@/lib/expedicao-bff/p4-1-http";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type Params = { params: Promise<{ id: string }> };

export async function GET(req: NextRequest, { params }: Params): Promise<Response> {
  const requestId = randomUUID();
  const auth = await autenticarConsoleComPapel(req, {
    requestId,
    acao: "ler",
    escopo: "expedicao:read",
    mensagemNegado: "Leitura de endereços exige perfil de leitura.",
  });
  if (!auth.ok) return auth.response;
  const limite = await limitarUsoCaroP4({
    organizationId: auth.sessao.organizationId,
    usuarioId: auth.sessao.userId,
    acao: "enderecos",
    requestId,
  });
  if (limite) return limite;
  const { id } = await params;
  try {
    const { enderecos } = await carregarEnderecosCargaP4({
      organizationId: auth.sessao.organizationId,
      cargaId: id,
    });
    return ok(enderecos, { requestId, headers: NO_STORE });
  } catch (erro) {
    return responderErroP4_1(erro, requestId, {
      mensagemIndisponivel: "Endereços da carga indisponíveis.",
    });
  }
}
