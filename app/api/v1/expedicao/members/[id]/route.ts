/**
 * PATCH /api/v1/expedicao/members/:id — altera papel de membro da própria
 * organização pelo console (G2 P2+, auth_iam; par da rota BFF v2).
 *
 * Exige escopo `expedicao:manage` (viewer/agent → 403) E ser `admin` ativo na
 * organização (`user_organizations.role = 'admin'`; manager não-admin → 403).
 * Corpo estrito `{role}` (campo extra → 422); alvo de outra org/inexistente →
 * 404 uniforme; papel restrito a viewer/agent/manager (nunca admin de
 * sistema); o último admin ativo não pode ser rebaixado (409).
 */
import { randomUUID } from "node:crypto";

import type { NextRequest } from "next/server";
import { z } from "zod";

import { fail, ok } from "@/lib/api/wrappers";
import { autenticarConsole, NO_STORE } from "@/lib/expedicao-bff/console-auth";
import { alterarPapelMembroBff, PAPEIS_BFF } from "@/lib/expedicao-bff/membros";
import { lerJsonEstrito } from "@/lib/expedicao-bff/requisicao";
import { naoEncontrado } from "@/lib/expedicao-bff/sessao-bff";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const bodySchema = z.object({ role: z.enum(PAPEIS_BFF) }).strict();
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function PATCH(
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
): Promise<Response> {
  const requestId = randomUUID();
  const auth = await autenticarConsole(req, { requestId, escopo: "expedicao:manage" });
  if (!auth.ok) return auth.response;
  const { sessao } = auth;

  const body = await lerJsonEstrito(req, bodySchema, requestId);
  if (!body.ok) return body.response;

  const { id } = await ctx.params;
  if (!UUID_RE.test(id)) return naoEncontrado(requestId);

  try {
    const resultado = await alterarPapelMembroBff({
      sessao,
      alvoUserId: id,
      novoPapel: body.data.role,
      requestId,
    });
    if (resultado === null) return naoEncontrado(requestId);
    if (resultado === "proibido_nao_admin") {
      return fail("forbidden_role", "Permissão insuficiente.", 403, {
        requestId,
        headers: NO_STORE,
      });
    }
    if (resultado === "conflito_ultimo_admin") {
      return fail("state_conflict", "Não é possível rebaixar o último admin do tenant.", 409, {
        requestId,
        headers: NO_STORE,
      });
    }
    if (resultado === "conflito_org_owner") {
      return fail(
        "state_conflict",
        "O responsável da organização não pode ser rebaixado ou revogado.",
        409,
        { requestId, headers: NO_STORE },
      );
    }
    return ok(resultado, { requestId, headers: NO_STORE });
  } catch {
    return fail("internal_error", "Não foi possível alterar o membro.", 500, {
      requestId,
      headers: NO_STORE,
    });
  }
}
