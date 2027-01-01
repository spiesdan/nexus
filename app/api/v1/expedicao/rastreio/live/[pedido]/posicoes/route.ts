/**
 * GET /api/v1/expedicao/rastreio/live/:pedido/posicoes — P4.2-08 (`p4208-v1`).
 *
 * Timeline de posições de UM pedido em rota da organização da sessão
 * (`{pedido}` = public_id, internal_id ou uuid; sempre filtrado pela company
 * da sessão). Leitura `viewer+` (`expedicao:read`); `{pedido}` fora do
 * formato `[A-Za-z0-9._-]+` → 404 uniforme `nao_encontrado` sem chamar a
 * zona; outro tenant/inexistente/fora de rota → o mesmo 404 uniforme vem da
 * zona. Query estrita (`desde`, `ate`, `limite`, `cursor`).
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { autenticarConsole } from "@/lib/expedicao-bff/console-auth";
import {
  lerQueryP4208,
  respostaErroGuardP4208,
  respostaNaoEncontradoP4208,
  responderZonaP4208,
} from "@/lib/expedicao-bff/p4-2-08-http";
import { listarPosicoesP4208, P4208_PEDIDO_RE } from "@/lib/expedicao-bff/p4-2-08-rastreio";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const QUERY = ["desde", "ate", "limite", "cursor"] as const;

type Params = { params: Promise<{ pedido: string }> };

export async function GET(req: NextRequest, { params }: Params): Promise<Response> {
  const requestId = randomUUID();
  const auth = await autenticarConsole(req, {
    requestId,
    escopo: "expedicao:read",
    permitirQuery: QUERY,
  });
  if (!auth.ok) return respostaErroGuardP4208(auth.response, requestId);
  const { pedido } = await params;
  if (typeof pedido !== "string" || !P4208_PEDIDO_RE.test(pedido)) {
    return respostaNaoEncontradoP4208(requestId, "Pedido não encontrado.");
  }
  const query = lerQueryP4208(req, requestId, QUERY);
  if (!query.ok) return query.response;
  return responderZonaP4208(listarPosicoesP4208(auth.sessao, pedido, query.valor), requestId);
}
