/**
 * GET /api/v1/expedicao/admin/audit — trilha de auditoria para o admin de
 * sistema (G2 P2+, admin_console).
 *
 * Anônimo, tenant, sessão `exs_` comum e Bearer inválido → 403 (sessão `exs_`
 * expirada → 401). A resposta `no-store` lista só colunas não sensíveis de
 * `api_audit_log` (sem metadata, sem token, sem platform token), mais recente
 * primeiro e limitada a 100 linhas.
 *
 * A PRÓPRIA LEITURA é auditada (`expedicao.admin_auditoria_lida`, com ator,
 * IP/user-agent e contagem de registros) porque `admin/audit` lê dados
 * cross-tenant. `EXPEDICAO_ADMIN_CONSOLE_TOKEN` é token estático de
 * ops/staging (sem ator nominal/2FA/IP allowlist), nunca de browser; em
 * produção o caminho esperado é sessão `exs_` de platform admin (ator real +
 * MFA no login do console).
 */
import { randomUUID } from "node:crypto";

import type { NextRequest } from "next/server";

import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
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
    const registros = data ?? [];
    const ip =
      req.headers.get("x-real-ip")?.trim() ||
      req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
      null;
    await audit({
      action: "expedicao.admin_auditoria_lida",
      actorUserId: auth.ator.tipo === "platform_admin" ? auth.ator.userId : null,
      actingAsPlatformAdmin: true,
      resourceType: "api_audit_log",
      requestId,
      ip,
      userAgent: req.headers.get("user-agent"),
      metadata: {
        rota: "/api/v1/expedicao/admin/audit",
        ator: auth.ator.tipo,
        registros: registros.length,
        resultado: "ok",
      },
    });
    return ok({ registros }, { requestId, headers: NO_STORE });
  } catch {
    return negadoAdmin(requestId);
  }
}
