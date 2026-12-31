/**
 * GET /api/v1/expedicao-bff/cargas/:id/mapa — Opção A da régua de Segurança:
 * mapa servido same-origin pelo BFF, sem chave no browser.
 *
 * Com a chave do dono no servidor, tenta o Static Maps do Google e devolve os
 * bytes; sem chave/falha/timeout, devolve o SVG OSM/OpenFreeMap gerado pelo
 * BFF (nunca tela branca) com atribuição visível. Sessão de console
 * (`viewer+`), 404 uniforme por org, `Cache-Control: no-store`.
 */
import { randomUUID } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";

import { servirMapaCargaP4 } from "@/lib/expedicao-bff/p4-1-f2-carga";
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
    mensagemNegado: "Leitura do mapa exige perfil de leitura.",
  });
  if (!auth.ok) return auth.response;
  const limite = await limitarUsoCaroP4({
    organizationId: auth.sessao.organizationId,
    usuarioId: auth.sessao.userId,
    acao: "mapa",
    requestId,
  });
  if (limite) return limite;
  const { id } = await params;
  try {
    const { mapa } = await servirMapaCargaP4({
      organizationId: auth.sessao.organizationId,
      cargaId: id,
    });
    return new NextResponse(new Uint8Array(mapa.bytes), {
      status: 200,
      headers: {
        "Content-Type": mapa.contentType,
        "Cache-Control": "no-store",
        "X-Request-Id": requestId,
        "X-Content-Type-Options": "nosniff",
        "X-Mapa-Provedor": mapa.provedor,
        "X-Mapa-Degradado": mapa.degradado ? "1" : "0",
      },
    });
  } catch (erro) {
    return responderErroP4_1(erro, requestId, {
      mensagemIndisponivel: "Mapa da carga indisponível.",
    });
  }
}
