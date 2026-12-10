/**
 * POST /api/v1/me/phone-links/[id]/approve — ato 3 do vínculo.
 *
 * O dono vê o número em E.164 legível na tela e aprova com MFA provada na
 * sessão (`aal2` + TOTP fresco). O corpo carrega só `{ id }`; organização e
 * usuário saem do guard, nunca do corpo.
 *
 * A transição é `pending → active` no banco, condicional: duas aprovações
 * concorrentes têm um efeito só. Vínculo de outra pessoa responde o mesmo 404
 * de "não existe", para não virar oráculo de ids alheios.
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";
import { z } from "zod";

import { fail, ok } from "@/lib/api/wrappers";
import { ApiError } from "@/lib/api/types";
import { audit } from "@/lib/audit";
import { mfaFrescaNaSessao } from "@/lib/auth/mfa-fresca-da-sessao";
import { requireRole } from "@/lib/auth/require-role";
import { aprovarVinculoDoUsuario } from "@/lib/auth/vinculos-do-usuario";
import { validateRequest } from "@/lib/schemas";
import { vinculoDeTelefoneSchema } from "@/lib/schemas/telefone";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
): Promise<Response> {
  const requestId = randomUUID();
  const { id } = await ctx.params;

  const authz = await requireRole("admin", { requestId, resource: "user_phones" });
  if (!authz.ok) return authz.response;
  const { user, org } = authz;

  if (!(await mfaFrescaNaSessao())) {
    await audit({
      action: "phone_link.refused",
      actorUserId: user.id,
      organizationId: org.orgId,
      resourceType: "user_phone",
      resourceId: id,
      requestId,
      metadata: { reason: "mfa_fresco_necessario", operacao: "approve" },
    });
    return fail(
      "mfa_required",
      "Confirme sua identidade agora com o código do aplicativo autenticador.",
      403,
      { requestId, details: { window_seconds: 300 } },
    );
  }

  let input: { id: string };
  try {
    input = await validateRequest(vinculoDeTelefoneSchema, req);
  } catch (err) {
    if (err instanceof ApiError) {
      return fail(err.code, err.message, err.status, {
        details: err.details as Record<string, unknown> | undefined,
        requestId,
      });
    }
    return fail("internal_error", "Erro interno.", 500, { requestId });
  }
  if (input.id !== id || !z.string().uuid().safeParse(id).success) {
    return fail("not_found", "Vínculo não encontrado.", 404, { requestId });
  }

  let vinculo: Awaited<ReturnType<typeof aprovarVinculoDoUsuario>>;
  try {
    vinculo = await aprovarVinculoDoUsuario({
      admin: createAdminClient(),
      organizationId: org.orgId,
      userId: user.id,
      id,
    });
  } catch {
    return fail("internal_error", "Não foi possível aprovar o vínculo agora.", 500, { requestId });
  }
  if (!vinculo) return fail("not_found", "Vínculo não encontrado.", 404, { requestId });

  await audit({
    action: "phone_link.approved",
    actorUserId: user.id,
    organizationId: org.orgId,
    resourceType: "user_phone",
    resourceId: id,
    requestId,
    metadata: { telefone: vinculo.phone_masked },
  });

  return ok(vinculo, { requestId });
}
