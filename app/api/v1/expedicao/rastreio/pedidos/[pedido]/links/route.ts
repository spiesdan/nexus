/**
 * POST /api/v1/expedicao/rastreio/pedidos/:pedido/links — P4.2-08
 * (`p4208-v1`).
 *
 * Cria um link público de rastreio para pedido em rota da organização da
 * sessão. Escrita `manager+` (`expedicao:manage`; viewer/agent → 403
 * `forbidden_role` no servidor). `Idempotency-Key` opcional (validado se
 * presente). Corpo JSON estrito ≤16 KiB: 415/413/400/422; só
 * `validade_minutos`, `exigir_pin`, `pin`, `expor_provas` (chave extra ou de
 * tenant → 422 `payload_invalido` com `erros` antes da zona). Resposta 201
 * `{data:{id,numero,url,token,expira_em,exigir_pin,expor_provas}, meta}` é a
 * ÚNICA vez que o token aparece em claro — nunca em log/Location/meta; a
 * zona audita e aplica limites (3/pedido, 500/org, 409
 * `pedido_fora_de_rota`/`limite_de_links`, 422 `provas_desabilitadas`).
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { autenticarConsole } from "@/lib/expedicao-bff/console-auth";
import {
  chavesInvalidasCorpoLinkP4208,
  erroP4208,
  lerObjetoEstritoP4208,
  respostaErroGuardP4208,
  respostaNaoEncontradoP4208,
  responderZonaP4208,
  validarIdempotencyKeyOpcionalP4208,
} from "@/lib/expedicao-bff/p4-2-08-http";
import { criarLinkRastreioP4208, P4208_PEDIDO_RE } from "@/lib/expedicao-bff/p4-2-08-rastreio";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type Params = { params: Promise<{ pedido: string }> };

export async function POST(req: NextRequest, { params }: Params): Promise<Response> {
  const requestId = randomUUID();
  const auth = await autenticarConsole(req, {
    requestId,
    escopo: "expedicao:manage",
    permitirQuery: [],
  });
  if (!auth.ok) return respostaErroGuardP4208(auth.response, requestId);
  const { pedido } = await params;
  if (typeof pedido !== "string" || !P4208_PEDIDO_RE.test(pedido)) {
    return respostaNaoEncontradoP4208(requestId, "Pedido não encontrado.");
  }
  const idem = validarIdempotencyKeyOpcionalP4208(req, requestId);
  if (idem) return idem;
  const body = await lerObjetoEstritoP4208(req, requestId);
  if (!body.ok) return body.response;
  const erros = chavesInvalidasCorpoLinkP4208(body.corpo);
  if (erros) {
    return erroP4208("payload_invalido", "Payload inválido.", 422, requestId, { erros });
  }
  return responderZonaP4208(criarLinkRastreioP4208(auth.sessao, pedido, body.corpo), requestId);
}
