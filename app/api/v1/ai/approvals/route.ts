/**
 * GET /api/v1/ai/approvals?status=pending — fila de aprovação por passo (B-7).
 *
 * Leitura via service role (a tabela não tem policy para authenticated/anon:
 * `args` original pode ter PII). A rota exige sessão + requireRole("manager")
 * e filtra organization_id da sessão; devolve só o contrato mínimo da UI
 * (rótulo/explicação do catálogo, agente, prazos e resumo sem PII) — NUNCA
 * `args`, `args_hash` nem dados pessoais dos argumentos.
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";
import { z } from "zod";

import { ok, fail } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { catalogEntry } from "@/lib/mcp/tools/catalog";
import { createAdminClient } from "@/lib/supabase/admin";
import { RESUMO_APROVACAO_SEM_PII, STATUS_APROVACAO } from "@/lib/ai/aprovacoes/regras";

export const dynamic = "force-dynamic";

const querySchema = z.object({
  status: z.enum(STATUS_APROVACAO).default("pending"),
});

interface LinhaLista {
  id: string;
  tool_name: string;
  status: string;
  requested_at: string;
  expires_at: string;
  agent_id: string | null;
  run_id: string | null;
  job_id: string | null;
}

export async function GET(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("manager", { requestId, resource: "agent_step_approvals" });
  if (!authz.ok) return authz.response;

  const parsed = querySchema.safeParse(
    Object.fromEntries(new URL(req.url).searchParams.entries()),
  );
  if (!parsed.success) {
    return fail("validation_failed", "Status inválido.", 422, {
      requestId,
      details: parsed.error.flatten(),
    });
  }

  const orgId = authz.org.orgId;
  const admin = createAdminClient();
  const { data, error } = await admin
    .from("agent_step_approvals")
    .select("id, tool_name, status, requested_at, expires_at, agent_id, run_id, job_id")
    .eq("organization_id", orgId)
    .eq("status", parsed.data.status)
    .order("requested_at", { ascending: false })
    .limit(100);

  if (error) {
    return fail("internal_error", "Não foi possível carregar as aprovações.", 500, { requestId });
  }
  const linhas = (data ?? []) as unknown as LinhaLista[];

  const agentIds = [
    ...new Set(linhas.map((l) => l.agent_id).filter((v): v is string => Boolean(v))),
  ];
  const nomes = new Map<string, string>();
  if (agentIds.length > 0) {
    const { data: agentes } = await admin
      .from("ai_agents")
      .select("id, name")
      .eq("organization_id", orgId)
      .in("id", agentIds);
    for (const a of (agentes ?? []) as { id: string; name: string | null }[]) {
      if (a.name) nomes.set(a.id, a.name);
    }
  }

  const lista = linhas.map((linha) => {
    const catalogo = catalogEntry(linha.tool_name);
    return {
      id: linha.id,
      tool_name: linha.tool_name,
      rotulo: catalogo?.rotulo ?? linha.tool_name,
      explicacao:
        catalogo?.explicacao ?? "Ação crítica aguardando aprovação humana antes de executar.",
      status: linha.status,
      requested_at: linha.requested_at,
      expires_at: linha.expires_at,
      agent_id: linha.agent_id ?? null,
      agent_name: linha.agent_id ? (nomes.get(linha.agent_id) ?? null) : null,
      run_id: linha.run_id ?? null,
      job_id: linha.job_id ?? null,
      resumo: RESUMO_APROVACAO_SEM_PII,
    };
  });

  return ok(lista, { requestId });
}
