/**
 * DELETE /api/v1/expedicao/rastreio/links/:id — P4.2-08 (`p4208-v1`).
 *
 * Revoga o link público de rastreio da organização da sessão (204 sem corpo;
 * revogar de novo é 204 idempotente; link de outra org/inexistente → 404
 * uniforme `nao_encontrado`). Escrita `manager+` (`expedicao:manage`);
 * `{id}` fora do formato `[0-9a-fA-F-]+` → 404 uniforme sem chamar a zona.
 * Efeito imediato: a próxima consulta pública → 404 uniforme; a zona audita
 * `link.revogado`. Resposta com `no-store, private` e sem token/PIN.
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { autenticarConsole } from "@/lib/expedicao-bff/console-auth";
import {
  respostaErroGuardP4208,
  respostaNaoEncontradoP4208,
  responderZonaP4208,
} from "@/lib/expedicao-bff/p4-2-08-http";
import { P4208_LINK_ID_RE, revogarLinkRastreioP4208 } from "@/lib/expedicao-bff/p4-2-08-rastreio";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type Params = { params: Promise<{ id: string }> };

export async function DELETE(req: NextRequest, { params }: Params): Promise<Response> {
  const requestId = randomUUID();
  const auth = await autenticarConsole(req, {
    requestId,
    escopo: "expedicao:manage",
    permitirQuery: [],
  });
  if (!auth.ok) return respostaErroGuardP4208(auth.response, requestId);
  const { id } = await params;
  if (typeof id !== "string" || !P4208_LINK_ID_RE.test(id)) {
    return respostaNaoEncontradoP4208(requestId, "Link não encontrado.");
  }
  return responderZonaP4208(revogarLinkRastreioP4208(auth.sessao, id), requestId);
}
