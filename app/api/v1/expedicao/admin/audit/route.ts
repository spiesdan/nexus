/**
 * GET /api/v1/expedicao/admin/audit — trilha de auditoria para o admin de
 * sistema (G2 P2+, admin_console).
 *
 * Anônimo, tenant, sessão `exs_` comum e Bearer inválido → 403 (sessão `exs_`
 * expirada → 401). A resposta `no-store` lista só colunas não sensíveis de
 * `api_audit_log` (sem metadata, sem token, sem platform token), mais recente
 * primeiro e limitada a 100 linhas.
 */
import { randomUUID } from "node:crypto";

import type { NextRequest } from "next/server";

import { fail, ok } from "@/lib/api/wrappers";
import { NO_STORE } from "@/lib/expedicao-bff/console-auth";
import { createAdminClient } from "@/lib/supabase/admin";

import { autenticarAdminConsole, negadoAdmin } from "../_shared";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  const auth = await autenticarAdminConsole(req, requestId);
  if (!auth.ok) return auth.response;

  try {
    const admin = createAdminClient();
    const { data, error } = await admin
      .from("api_audit_log")
      .select("id, action, organization_id, resource_type, resource_id, request_id, created_at")
      .order("created_at", { ascending: false })
      .limit(100);
    if (error) {
      return fail("unavailable", "Trilha de auditoria indisponível.", 503, {
        requestId,
        headers: NO_STORE,
      });
    }
    return ok({ registros: data ?? [] }, { requestId, headers: NO_STORE });
  } catch {
    return negadoAdmin(requestId);
  }
}
