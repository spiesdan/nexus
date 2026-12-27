/**
 * POST /api/v1/expedicao/notifications — evento de notificação da própria org
 * pelo console (0401, ADV-NOT-01/03/06/P01). Sessão de console via cookie
 * `nexus_session` + Origin/CSRF nas mutações; org/company vêm só da sessão.
 * Contato/usuário/company de outra org → 422 sem eco; dedupe por event_id;
 * opt-out respeitado sem envio; resposta no-store e sem PII/token.
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { fail, ok } from "@/lib/api/wrappers";
import {
  NO_STORE_CONSOLE,
  requireConsoleSession,
} from "@/lib/expedicao-bff/console-sessao";
import {
  corpoNotificacaoSchema,
  criarNotificacaoBff,
  type ResultadoCriarNotificacao,
} from "@/lib/expedicao-bff/notificacoes";
import { lerJsonEstrito } from "@/lib/expedicao-bff/requisicao";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  const auth = await requireConsoleSession(req, {
    requestId,
    mutante: true,
    exigirEscrita: true,
  });
  if (!auth.ok) return auth.response;

  const body = await lerJsonEstrito(req, corpoNotificacaoSchema, requestId, 8192);
  if (!body.ok) return body.response;

  let resultado: ResultadoCriarNotificacao;
  try {
    resultado = await criarNotificacaoBff({
      sessao: auth.sessao,
      corpo: body.data,
      requestId,
    });
  } catch {
    return fail("unavailable", "Notificações indisponíveis.", 503, {
      requestId,
      headers: NO_STORE_CONSOLE,
    });
  }
  if (!resultado.ok) {
    return fail(resultado.codigo, resultado.mensagem, resultado.status, {
      requestId,
      headers: NO_STORE_CONSOLE,
    });
  }
  return ok(resultado.data, {
    status: resultado.status,
    requestId,
    headers: NO_STORE_CONSOLE,
  });
}
