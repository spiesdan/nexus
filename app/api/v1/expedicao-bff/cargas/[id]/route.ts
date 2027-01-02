/**
 * GET /api/v1/expedicao-bff/cargas/[id] — detalhe da carga para o console
 * (Recorte 1 — Fase 1, SOMENTE LEITURA).
 *
 * Sessão de console (`expedicao:read`), tenant só de `sessao.organizationId`;
 * id inválido, inexistente ou de outra organização → o MESMO 404 uniforme.
 * Aceita UUID Nexus (ou id de correspondência da zona, resolvido por
 * `expedicao_correspondencia`), devolve cabeçalho da carga, itens no contrato
 * canônico `PedidoNaCarga` (pedido/cliente/status/sequência) e resumos de
 * itens/rota/publicação. Qualquer query → 422 `validacao`.
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { ok } from "@/lib/api/wrappers";
import {
  buscarCargaConsole,
  CARGAS_CONSOLE_HEADERS,
  chavesDeQueryCargas,
  comHeadersCargasConsole,
  respostaErroInternoCargas,
  respostaNaoEncontradoCargas,
  respostaValidacaoCargas,
} from "@/lib/expedicao-bff/cargas-console";
import { autenticarConsole } from "@/lib/expedicao-bff/console-auth";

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
    // O detalhe não aceita query: chaves desconhecidas caem no 422 `validacao`
    // do handler, não no 400 do guard.
    permitirQuery: chavesDeQueryCargas(req),
  });
  if (!auth.ok) return comHeadersCargasConsole(auth.response);

  if ([...req.nextUrl.searchParams.keys()].length > 0) {
    return comHeadersCargasConsole(respostaValidacaoCargas(requestId));
  }

  const { id } = await ctx.params;
  try {
    const detalhe = await buscarCargaConsole({
      organizationId: auth.sessao.organizationId,
      id,
    });
    if (!detalhe) {
      return comHeadersCargasConsole(respostaNaoEncontradoCargas(requestId));
    }
    return comHeadersCargasConsole(
      ok(detalhe, { requestId, headers: { ...CARGAS_CONSOLE_HEADERS } }),
    );
  } catch {
    return comHeadersCargasConsole(
      respostaErroInternoCargas(requestId, "Não foi possível carregar a carga."),
    );
  }
}
