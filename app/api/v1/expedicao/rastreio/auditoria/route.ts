/**
 * GET /api/v1/expedicao/rastreio/auditoria — P4.2-08 (`p4208-v1`).
 *
 * Trilha append-only de auditoria do rastreio da organização da sessão
 * (`{ data: [{id,acao,recurso,recurso_id,ator_tipo,ator_uuid,criado_em,
 * detalhes_redigidos}], meta: { proximo_cursor, total } }`). Leitura
 * `viewer+` (`expedicao:read`); query estrita (`limite`, `cursor`); nunca
 * devolve token/PIN/IP em claro; `no-store, private`.
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { autenticarConsole } from "@/lib/expedicao-bff/console-auth";
import {
  lerQueryP4208,
  respostaErroGuardP4208,
  responderZonaP4208,
} from "@/lib/expedicao-bff/p4-2-08-http";
import { listarAuditoriaRastreioP4208 } from "@/lib/expedicao-bff/p4-2-08-rastreio";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const QUERY = ["limite", "cursor"] as const;

export async function GET(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  const auth = await autenticarConsole(req, {
    requestId,
    escopo: "expedicao:read",
    permitirQuery: QUERY,
  });
  if (!auth.ok) return respostaErroGuardP4208(auth.response, requestId);
  const query = lerQueryP4208(req, requestId, QUERY);
  if (!query.ok) return query.response;
  return responderZonaP4208(listarAuditoriaRastreioP4208(auth.sessao, query.valor), requestId);
}
