/**
 * GET /api/v1/expedicao-bff/session — consumidor BFF da sessão SSO curta
 * (P1, A-03a; ADV-AUTH-03/07). Revalida `exs_` ao vivo em cada chamada e
 * devolve só a identidade/papel/scope da sessão, nunca o token nem credencial.
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { ok } from "@/lib/api/wrappers";

import { autenticarSessaoBff, NO_STORE } from "@/lib/expedicao-bff/sessao-bff";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  const auth = await autenticarSessaoBff(req, { requestId, escopo: "expedicao:read" });
  if (!auth.ok) return auth.response;
  const { sessao } = auth;
  return ok(
    {
      session_id: sessao.id,
      user_id: sessao.userId,
      organization_id: sessao.organizationId,
      company_uuid: sessao.companyUuid,
      papel: sessao.papel,
      scope: sessao.scope,
      expira_em: sessao.expiraEm,
    },
    { requestId, headers: NO_STORE },
  );
}
