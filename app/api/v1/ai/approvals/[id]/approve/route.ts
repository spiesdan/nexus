/**
 * POST /api/v1/ai/approvals/:id/approve — aprova e executa UM passo crítico (B-7).
 *
 * Sessão + requireRole("manager") no início e rechecado após o CAS/antes de
 * executar; org e id SEMPRE filtrados por organization_id (id de outra org é
 * 404). Só decide `pending` não expirado via CAS; revalida risco `critico` e o
 * Zod ORIGINAL dos args; monta McpContext com a org do registro (nunca body);
 * executa o handler UMA vez; marca executed/failed e limpa args originais.
 * Nunca expõe args/args_hash/PII na resposta ou no audit (args redigidos).
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";
import { z } from "zod";

import { ok, fail } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { catalogEntry } from "@/lib/mcp/tools/catalog";
import { getToolByName } from "@/lib/mcp/tools";
import type { McpContext } from "@/lib/mcp/types";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  redigirArgsParaAuditoria,
  sanitizarErroParaAuditoria,
} from "@/lib/ai/aprovacoes/regras";

export const dynamic = "force-dynamic";

const UUID_RX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface ItemAprovacao {
  id: string;
  organization_id: string;
  agent_id: string | null;
  run_id: string | null;
  job_id: string | null;
  contact_id: string | null;
  conversation_id: string | null;
  tool_name: string;
  args: Record<string, unknown> | null;
  args_hash: string;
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
    .select(
      "id, organization_id, agent_id, run_id, job_id, contact_id, conversation_id, tool_name, args, args_hash, status, expires_at",
    )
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
    try {
      await admin
        .from("agent_step_approvals")
        .update({ status: "expired", decided_at: agora, args: {} })
        .eq("id", id)
        .eq("organization_id", orgId)
        .eq("status", "pending");
    } catch {
      /* best effort: segue sem executar */
    }
    return fail("state_conflict", "A aprovação expirou e não será executada.", 409, { requestId });
  }

  // Revalida catálogo/risco e o schema Zod ORIGINAL do zero, antes de aprovar.
  const def = getToolByName(item.tool_name);
  if (!def || catalogEntry(item.tool_name)?.risco !== "critico") {
    return fail("state_conflict", "A ferramenta não está mais disponível como crítica.", 409, {
      requestId,
    });
  }
  const schema = z.object(def.inputSchema as Record<string, z.ZodTypeAny>);
  const parsedArgs = schema.safeParse(item.args ?? {});
  if (!parsedArgs.success) {
    return fail("validation_failed", "Os argumentos não conferem com o schema da ferramenta.", 422, {
      requestId,
    });
  }

  // CAS pending -> approved (protege contra dupla aprovação concorrente/expiração).
  const { data: aprovado, error: casErr } = await admin
    .from("agent_step_approvals")
    .update({
      status: "approved",
      decided_at: agora,
      decided_by_user_id: authz.user.id,
      decision_request_id: requestId,
    })
    .eq("id", id)
    .eq("organization_id", orgId)
    .eq("status", "pending")
    .gt("expires_at", agora)
    .select("id")
    .maybeSingle();
  if (casErr) {
    return fail("internal_error", "Não foi possível registrar a aprovação.", 500, { requestId });
  }
  if (!aprovado) {
    return fail("state_conflict", "A aprovação já foi decidida ou expirou.", 409, { requestId });
  }

  const argsRedigidos = redigirArgsParaAuditoria(item.args ?? {});
  const metadataAgente = {
    agent_id: item.agent_id,
    run_id: item.run_id,
    job_id: item.job_id,
    tool_name: item.tool_name,
  };

  await audit({
    action: "ai.approval_approved",
    actorUserId: authz.user.id,
    organizationId: orgId,
    resourceType: "agent_step_approval",
    resourceId: id,
    requestId,
    metadata: {
      papel: authz.org.role,
      status: "approved",
      decision_request_id: requestId,
      agent: metadataAgente,
      args: argsRedigidos,
    },
  });

  // Recheca o papel do aprovador no instante da execução (pode ter sido rebaixado).
  const rechecagem = await requireRole("manager", {
    requestId,
    resource: "agent_step_approvals",
    organizationId: orgId,
  });
  if (!rechecagem.ok) {
    await admin
      .from("agent_step_approvals")
      .update({
        status: "failed",
        executed_at: new Date().toISOString(),
        error_message: "papel_revalidado_negado",
        args: {},
      })
      .eq("id", id)
      .eq("organization_id", orgId)
      .eq("status", "approved");
    await audit({
      action: "ai.approval_failed",
      actorUserId: authz.user.id,
      organizationId: orgId,
      resourceType: "agent_step_approval",
      resourceId: id,
      requestId,
      metadata: {
        papel: authz.org.role,
        status: "failed",
        decision_request_id: requestId,
        erro: "papel_revalidado_negado",
        agent: metadataAgente,
        args: argsRedigidos,
      },
    });
    return rechecagem.response;
  }

  const ctx: McpContext = {
    organizationId: item.organization_id,
    role: "ai_operator",
    actor: {
      type: "ai_agent",
      id: item.run_id ?? item.id,
      agent_id: item.agent_id ?? undefined,
      role: "ai_operator",
    },
    apiTokenId: "",
    requestId,
    conversationId: item.conversation_id ?? null,
    supabase: admin,
  };

  let statusFinal: "executed" | "failed" = "executed";
  let errorMessage: string | null = null;
  try {
    await def.handler(parsedArgs.data as never, ctx);
  } catch (err) {
    statusFinal = "failed";
    errorMessage = sanitizarErroParaAuditoria(err);
  }

  const executadoEm = new Date().toISOString();
  const { data: finalizado, error: finErr } = await admin
    .from("agent_step_approvals")
    .update({
      status: statusFinal,
      executed_at: executadoEm,
      executed_by_user_id: authz.user.id,
      error_message: errorMessage,
      args: {},
    })
    .eq("id", id)
    .eq("organization_id", orgId)
    .eq("status", "approved")
    .eq("args_hash", item.args_hash)
    .select("id")
    .maybeSingle();
  if (finErr) {
    return fail("internal_error", "Não foi possível registrar o resultado da execução.", 500, {
      requestId,
    });
  }
  if (!finalizado) {
    return fail("state_conflict", "A aprovação mudou de estado durante a execução.", 409, {
      requestId,
    });
  }

  await audit({
    action: statusFinal === "executed" ? "ai.approval_executed" : "ai.approval_failed",
    actorUserId: authz.user.id,
    organizationId: orgId,
    resourceType: "agent_step_approval",
    resourceId: id,
    requestId,
    metadata: {
      papel: authz.org.role,
      status: statusFinal,
      decision_request_id: requestId,
      executed_at: executadoEm,
      agent: metadataAgente,
      args: argsRedigidos,
      ...(errorMessage ? { erro: errorMessage } : { resultado: "ok" }),
    },
  });

  return ok(
    {
      id,
      status: statusFinal,
      executed_at: executadoEm,
      ...(errorMessage ? { error_message: errorMessage } : {}),
    },
    { requestId },
  );
}
