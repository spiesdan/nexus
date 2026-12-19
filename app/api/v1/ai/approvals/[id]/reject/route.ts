/**
 * POST /api/v1/ai/approvals/:id/reject — rejeita um passo crítico (B-7).
 *
 * Sessão + requireRole("manager") rechecado no instante da ação; org da sessão;
 * id filtrado por organization_id (404 para outra org). Só decide `pending`
 * não expirado via CAS; marca `rejected`, limpa `args` e audita. NUNCA executa
 * o handler.
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { ok, fail } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { createAdminClient } from "@/lib/supabase/admin";
import { redigirArgsParaAuditoria } from "@/lib/ai/aprovacoes/regras";

export const dynamic = "force-dynamic";

const UUID_RX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface ItemAprovacao {
  id: string;
  organization_id: string;
  agent_id: string | null;
  run_id: string | null;
  job_id: string | null;
  tool_name: string;
  args: Record<string, unknown> | null;
  status: string;
  expires_at: string;
}

export async function POST(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("manager", { requestId, resource: "agent_step_approvals" });
  if (!authz.ok) return authz.response;
  const orgId = authz.org.orgId;

  const { id } = await context.params;
  if (!UUID_RX.test(id)) return fail("not_found", "Aprovação não encontrada.", 404, { requestId });

  const admin = createAdminClient();
  const { data: encontrado, error: leituraErr } = await admin
    .from("agent_step_approvals")
    .select("id, organization_id, agent_id, run_id, job_id, tool_name, args, status, expires_at")
    .eq("id", id)
    .eq("organization_id", orgId)
    .maybeSingle();
  if (leituraErr) {
    return fail("internal_error", "Não foi possível carregar a aprovação.", 500, { requestId });
  }
  if (!encontrado) return fail("not_found", "Aprovação não encontrada.", 404, { requestId });
  const item = encontrado as unknown as ItemAprovacao;

  if (item.status !== "pending") {
    return fail("state_conflict", "Esta aprovação já foi decidida.", 409, { requestId });
  }

  const agora = new Date().toISOString();
  if (new Date(item.expires_at).getTime() <= Date.now()) {
    // Registra o vencimento e limpa args (nunca executa).
    try {
      await admin
        .from("agent_step_approvals")
        .update({ status: "expired", decided_at: agora, args: {} })
        .eq("id", id)
        .eq("organization_id", orgId)
        .eq("status", "pending");
    } catch {
      /* best effort: a resposta continua sendo 409 sem executar */
    }
    return fail("state_conflict", "A aprovação expirou e não pode ser rejeitada.", 409, {
      requestId,
    });
  }

  const { data: atualizado, error: casErr } = await admin
    .from("agent_step_approvals")
    .update({
      status: "rejected",
      decided_at: agora,
      decided_by_user_id: authz.user.id,
      decision_request_id: requestId,
      args: {},
    })
    .eq("id", id)
    .eq("organization_id", orgId)
    .eq("status", "pending")
    .gt("expires_at", agora)
    .select("id, status, decided_at")
    .maybeSingle();
  if (casErr) {
    return fail("internal_error", "Não foi possível registrar a rejeição.", 500, { requestId });
  }
  if (!atualizado) {
    return fail("state_conflict", "A aprovação já foi decidida ou expirou.", 409, { requestId });
  }

  const argsRedigidos = redigirArgsParaAuditoria(item.args ?? {});
  await audit({
    action: "ai.approval_rejected",
    actorUserId: authz.user.id,
    organizationId: orgId,
    resourceType: "agent_step_approval",
    resourceId: id,
    requestId,
    metadata: {
      papel: authz.org.role,
      status: "rejected",
      decision_request_id: requestId,
      agent: {
        agent_id: item.agent_id,
        run_id: item.run_id,
        job_id: item.job_id,
        tool_name: item.tool_name,
      },
      args: argsRedigidos,
    },
  });

  return ok({ id, status: "rejected", decided_at: agora }, { requestId });
}

