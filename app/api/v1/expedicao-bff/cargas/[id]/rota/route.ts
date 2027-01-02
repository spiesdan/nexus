/**
 * GET /api/v1/expedicao-bff/cargas/[id]/rota — leitura pura da rota/paradas da
 * carga para o console (Recorte 1 — mapa/rota; ampliação CTO `bcd8e9d7`).
 *
 * Mesmo conteúdo de `GET /api/v1/shipments/[id]/rota` (paradas agrupadas por
 * cliente, coordenadas do cache, rota salva, última posição, versões e
 * distribuição ativa), com sessão de console (`expedicao:read`), tenant só de
 * `sessao.organizationId`, 404 uniforme e `no-store`. Sem roteirizador
 * (`POST otimizar`/`distribuir` é P2-B, fora deste recorte). Qualquer query →
 * 422 `validacao`.
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { ok } from "@/lib/api/wrappers";
import {
  CARGAS_CONSOLE_HEADERS,
  carregarRotaCargaConsole,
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
    permitirQuery: chavesDeQueryCargas(req),
  });
  if (!auth.ok) return comHeadersCargasConsole(auth.response);

  if ([...req.nextUrl.searchParams.keys()].length > 0) {
    return comHeadersCargasConsole(respostaValidacaoCargas(requestId));
  }

  const { id } = await ctx.params;
  try {
    const rota = await carregarRotaCargaConsole({
      organizationId: auth.sessao.organizationId,
      cargaId: id,
    });
    if (!rota) {
      return comHeadersCargasConsole(respostaNaoEncontradoCargas(requestId));
    }
    return comHeadersCargasConsole(
      ok(rota, { requestId, headers: { ...CARGAS_CONSOLE_HEADERS } }),
    );
  } catch {
    return comHeadersCargasConsole(
      respostaErroInternoCargas(requestId, "Não foi possível carregar a rota da carga."),
    );
  }
}
