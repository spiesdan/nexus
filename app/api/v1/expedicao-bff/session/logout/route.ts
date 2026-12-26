/**
 * POST /api/v1/expedicao-bff/session/logout — revoga a sessão `exs_` e o
 * token curto Fleetbase associado (P1, A-03a/ADV-AUTH-03). Reuso do token
 * antigo no BFF responde 401 imediato (sem cache/refresh implícito).
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { revogarSessaoSso } from "@/lib/expedicao-bff/sessao";
import {
  autenticarSessaoBff,
  lerTokenSessao,
  NO_STORE,
  sessaoInvalida,
} from "@/lib/expedicao-bff/sessao-bff";
import { revogarTokenFleetbaseSessao } from "@/lib/expedicao-bff/token-fleetbase";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  const auth = await autenticarSessaoBff(req, { requestId });
  if (!auth.ok) return auth.response;
  const { sessao } = auth;
  const token = lerTokenSessao(req);
  if (!token) return sessaoInvalida(requestId);

  await revogarTokenFleetbaseSessao(sessao, "logout");
  const revogada = await revogarSessaoSso(token, "logout");
  await audit({
    action: "expedicao.bff_logout",
    actorUserId: sessao.userId,
    organizationId: sessao.organizationId,
    resourceType: "expedicao_sso_sessoes",
    resourceId: sessao.id,
    requestId,
    metadata: { revogada },
  });
  return ok({ revoked: revogada }, { requestId, headers: NO_STORE });
}
