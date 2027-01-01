/**
 * GET /api/v1/expedicao/rastreio/live — P4.2-08 (`p4208-v1`).
 *
 * Live Operations: pedidos em rota da organização da sessão com a última
 * posição do motorista (`{ data: [...], meta: { proximo_cursor, gerado_em,
 * janela_s, limite } }`). Leitura `viewer+` (`expedicao:read`); tenant só da
 * sessão; query estrita e case-sensitive (`status`, `motorista`, `desde`,
 * `ate`, `limite`, `cursor`); flag `p4_2_08_rastreio=false` → 404
 * `modulo_desativado` da zona preservado; `no-store, private`.
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { autenticarConsole } from "@/lib/expedicao-bff/console-auth";
import {
  lerQueryP4208,
  respostaErroGuardP4208,
  responderZonaP4208,
} from "@/lib/expedicao-bff/p4-2-08-http";
import { listarLiveP4208 } from "@/lib/expedicao-bff/p4-2-08-rastreio";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const QUERY = ["status", "motorista", "desde", "ate", "limite", "cursor"] as const;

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
  return responderZonaP4208(listarLiveP4208(auth.sessao, query.valor), requestId);
}
