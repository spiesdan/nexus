/**
 * POST /api/v1/expedicao/console/bootstrap — P3.1a.
 * Emite a sessão opaca `nexus_session` (cookie HttpOnly/Secure/SameSite=Strict,
 * 20 min absolutos) somente após MFA em dia, membership ativa, org não
 * suspensa, cobrança e conexão da Expedição ativas. Devolve o contexto mínimo
 * + CSRF por sessão; nunca token de zona/company_uuid/organization_id.
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { authRateLimited } from "@/lib/auth/rate-limit";
import { loadAuthUser, mfaEmDivida, resolveActiveOrg } from "@/lib/auth/server";
import { bloqueioPorCobranca } from "@/lib/billing/gate-servidor";
import { env } from "@/lib/env";
import { logger } from "@/lib/logger";
import { carregarConexaoOrg } from "@/lib/expedicao-bff/cliente-zona";
import {
  consoleEmberOrgAutorizada,
  portaConsoleEmberHabilitada,
  respostaNaoEncontradaConsole,
} from "@/lib/expedicao-bff/console-ember-escopo";
import { temFatorPendente, verificarUsuarioMfa } from "@/lib/expedicao-bff/console-mfa";
import {
  aplicarCookieSessao,
  CONSOLE_TTL_SEGUNDOS,
  contextoMinimo,
  csrfDaSessao,
  gerarTokenSessao,
  hashTokenSessao,
  NO_STORE_P3,
  origemExataConsole,
  requestTemTenantOuQueryLivre,
  respostaTenantInvalido,
} from "@/lib/expedicao-bff/console-p3";
import { marcaDoConsole } from "@/lib/expedicao-bff/console-marca";
import { mapearPapelSso } from "@/lib/expedicao-bff/sso";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();

  // Escopo do console Ember: flag desligada → 404 uniforme antes de qualquer
  // leitura/efeito (sem revelar existência do endpoint). A allowlist é
  // conferida depois de resolver a org ativa da SESSÃO Nexus, antes de
  // qualquer escrita.
  if (!portaConsoleEmberHabilitada(env.EXPEDICAO_CONSOLE_EMBER_ENABLED)) {
    return respostaNaoEncontradaConsole(requestId);
  }

  if (requestTemTenantOuQueryLivre(req)) return respostaTenantInvalido(requestId);
  const origem = origemExataConsole(req, requestId);
  if (!origem.ok) return origem.response;

  if (!csrfDaSessao("precheck")) {
    return fail("unavailable", "Proteção CSRF indisponível.", 503, {
      requestId,
      headers: NO_STORE_P3,
    });
  }

  const usuario = await loadAuthUser();
  if (!usuario) {
    return fail("unauthenticated", "Sessão inválida.", 401, {
      requestId,
      headers: NO_STORE_P3,
    });
  }

  const bloqueado = await authRateLimited(
    "expedicao_console_bootstrap",
    `user:${usuario.id}`,
    { ip: 60, id: 30, windowSec: 60 },
  );
  if (bloqueado) {
    return fail("rate_limited", "Muitas requisições.", 429, {
      requestId,
      headers: { ...NO_STORE_P3, "Retry-After": "60" },
    });
  }

  const mfaEmAtraso = await mfaEmDivida().catch(() => true);
  if (mfaEmAtraso) {
    return fail("mfa_required", "Verificação em duas etapas obrigatória.", 403, {
      requestId,
      headers: NO_STORE_P3,
    });
  }

  const org = await resolveActiveOrg(usuario);
  if (!org) {
    return fail("forbidden_tenant", "Sem organização ativa.", 403, {
      requestId,
      headers: NO_STORE_P3,
    });
  }
  // Org da sessão Nexus/ativa (nunca body/query/header) fora da allowlist →
  // 404 uniforme, antes de qualquer escrita/efeito.
  if (!consoleEmberOrgAutorizada(org.orgId)) {
    return respostaNaoEncontradaConsole(requestId);
  }
  const vinculo = usuario.organizations.find((o) => o.organization_id === org.orgId);
  const estado = vinculo?.status ?? null;
  if (estado === "suspended" || estado === "canceled" || estado === "cancelled") {
    return fail("tenant_suspended", "Assinatura ou conta suspensa.", 403, {
      requestId,
      headers: NO_STORE_P3,
    });
  }

  const mapeado = mapearPapelSso(org.role);
  if (!mapeado) {
    return fail("forbidden_role", "Permissão insuficiente.", 403, {
      requestId,
      headers: NO_STORE_P3,
    });
  }

  if (await bloqueioPorCobranca(org.orgId, req.nextUrl.pathname)) {
    return fail(
      "tenant_suspended",
      "Assinatura vencida. Regularize o pagamento para voltar a usar o sistema.",
      403,
      { requestId, headers: NO_STORE_P3 },
    );
  }

  try {
    await carregarConexaoOrg(org.orgId);
  } catch {
    return fail("tenant_suspended", "Expedição indisponível para esta organização.", 403, {
      requestId,
      headers: NO_STORE_P3,
    });
  }

  const admin = createAdminClient();
  const mfa = await verificarUsuarioMfa(admin, usuario.id);
  if (!mfa.ok) {
    if (mfa.kind === "indisponivel") {
      return fail("unavailable", "Sessão indisponível.", 503, {
        requestId,
        headers: NO_STORE_P3,
      });
    }
    return fail("unauthenticated", "Sessão inválida.", 401, {
      requestId,
      headers: NO_STORE_P3,
    });
  }
  if (temFatorPendente(mfa.fatores)) {
    return fail("mfa_required", "Verificação em duas etapas obrigatória.", 403, {
      requestId,
      headers: NO_STORE_P3,
    });
  }

  const token = gerarTokenSessao();
  const expiraEm = new Date(Date.now() + CONSOLE_TTL_SEGUNDOS * 1000).toISOString();
  const inserido = await admin.from("expedicao_console_sessoes").insert({
    organization_id: org.orgId,
    user_id: usuario.id,
    token_hash: hashTokenSessao(token),
    expira_em: expiraEm,
    mfa_hash: mfa.fingerprint,
  });
  if (inserido.error) {
    return fail("unavailable", "Sessão indisponível.", 503, {
      requestId,
      headers: NO_STORE_P3,
    });
  }

  const csrfToken = csrfDaSessao(token);
  if (!csrfToken) {
    return fail("unavailable", "Proteção CSRF indisponível.", 503, {
      requestId,
      headers: NO_STORE_P3,
    });
  }

  const orgSettings = await admin
    .from("organizations")
    .select("settings")
    .eq("id", org.orgId)
    .maybeSingle();
  if (orgSettings.error) {
    logger.warn("[expedicao-console] falha ao ler settings da organização; usando marca padrão", {
      requestId,
    });
  }
  const marca = await marcaDoConsole(
    orgSettings.data && typeof orgSettings.data === "object"
      ? (orgSettings.data as { settings?: unknown }).settings ?? null
      : null,
  );

  await audit({
    action: "expedicao.console_bootstrap",
    actorUserId: usuario.id,
    organizationId: org.orgId,
    requestId,
    metadata: { papel: mapeado.papel },
  });

  const ctx = contextoMinimo(
    {
      id: "",
      organizationId: org.orgId,
      organizationName: org.name ?? "",
      userId: usuario.id,
      userName: mfa.nome,
      papel: mapeado.papel,
      scope: mapeado.scope,
      companyUuid: "",
      expiraEm,
      mfaHash: mfa.fingerprint,
      marca,
    },
    csrfToken,
  );
  const res = ok(ctx, { requestId, headers: NO_STORE_P3 });
  aplicarCookieSessao(res, token, expiraEm);
  return res;
}
