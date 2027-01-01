/**
 * GET /api/v1/expedicao/rastreio/links — P4.2-08 (`p4208-v1`).
 *
 * Lista metadados dos links de rastreio da organização da sessão (nunca
 * token, PIN ou hashes). Leitura `viewer+` (`expedicao:read`); query estrita
 * (`pedido`, `status`, `limite`, `cursor`); paginação por cursor e envelope
 * `{ data: [...], meta: { proximo_cursor, gerado_em } }`; `no-store, private`.
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { autenticarConsole } from "@/lib/expedicao-bff/console-auth";
import {
  lerQueryP4208,
  respostaErroGuardP4208,
  responderZonaP4208,
} from "@/lib/expedicao-bff/p4-2-08-http";
import { listarLinksRastreioP4208 } from "@/lib/expedicao-bff/p4-2-08-rastreio";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const QUERY = ["pedido", "status", "limite", "cursor"] as const;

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
  return responderZonaP4208(listarLinksRastreioP4208(auth.sessao, query.valor), requestId);
}
