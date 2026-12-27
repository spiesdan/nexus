/**
 * GET /api/v1/expedicao/notifications/:id — leitura escopada à org da sessão
 * de console (`nexus_session`; 0401, ADV-NOT-02/04/05). Recurso de outra org
 * ou inexistente → 404 uniforme; com `busca`/`q` devolve só contatos da
 * própria org (nunca de B). Resposta sem destinatário/PII/token e no-store.
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { fail, ok } from "@/lib/api/wrappers";
import {
  NO_STORE_CONSOLE,
  requireConsoleSession,
} from "@/lib/expedicao-bff/console-sessao";
import {
  lerNotificacaoBff,
  type ResultadoLeituraNotificacao,
} from "@/lib/expedicao-bff/notificacoes";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
): Promise<Response> {
  const requestId = randomUUID();
  const auth = await requireConsoleSession(req, { requestId });
  if (!auth.ok) return auth.response;
  const { id } = await ctx.params;
  const busca = req.nextUrl.searchParams.get("busca") ?? req.nextUrl.searchParams.get("q");

  let resultado: ResultadoLeituraNotificacao;
  try {
    resultado = await lerNotificacaoBff({ sessao: auth.sessao, id, termoBusca: busca });
  } catch {
    return fail("unavailable", "Notificações indisponíveis.", 503, {
      requestId,
      headers: NO_STORE_CONSOLE,
    });
  }
  if (!resultado.ok) {
    return fail("unavailable", "Notificações indisponíveis.", 503, {
      requestId,
      headers: NO_STORE_CONSOLE,
    });
  }
  if (resultado.tipo === "busca") {
    return ok({ contatos: resultado.contatos }, { requestId, headers: NO_STORE_CONSOLE });
  }
  if (resultado.data === null) {
    return fail("not_found", "Recurso não encontrado.", 404, {
      requestId,
      headers: NO_STORE_CONSOLE,
    });
  }
  return ok(resultado.data, { requestId, headers: NO_STORE_CONSOLE });
}
