/**
 * POST /api/v1/motorista-app/drivers/login — único emissor de credencial `ndm_`.
 *
 * Autentica e-mail+senha no Supabase Auth com client SEM cookie/persistência,
 * recusa QUALQUER papel diferente de `motorista` (além de membership ativa,
 * vínculo ativo em `fleet_drivers.user_id` na mesma org, org ativa e gate de
 * cobrança), respeita MFA (fator verificado → `mfa_required`, sem token), usa o
 * MESMO lockout do console e nunca emite `Set-Cookie`. O plaintext do token só
 * aparece nesta resposta; o banco guarda apenas SHA-256.
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";
import { createClient as createSupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";

import { audit, hashEmail } from "@/lib/audit";
import {
  AUTH_LIMITS,
  authRateLimited,
  contaBloqueadaPorFalhas,
  registrarFalhaDeLogin,
} from "@/lib/auth/rate-limit";
import { checkRateLimit } from "@/lib/ai/dispatcher/rate-limit";
import { lerConfiguracaoBilling } from "@/lib/billing/config";
import { env } from "@/lib/env";
import { logger } from "@/lib/logger";
import { controladorDaInstalacao, controladorDaInstalacaoCompleto } from "@/lib/legal/controlador";
import {
  CAP_CREDENCIAIS_ATIVAS,
  ESCOPO_MOTORISTA,
  expiracaoPadraoMotorista,
  gerarCredencialMotorista,
} from "@/lib/motorista-app/credencial";
import { failApp, hashDeIp, ipDaRequisicao, lerJsonLimitado, okApp, userAgentDaRequisicao } from "@/lib/motorista-app/http";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

const corpoSchema = z
  .object({
    email: z.string().email().optional(),
    identity: z.string().email().optional(),
    password: z.string().min(1).max(200),
    organization_id: z.string().uuid().optional(),
    nome_aparelho: z.string().trim().min(1).max(100).optional(),
  })
  .superRefine((v, ctx) => {
    if (!v.email && !v.identity) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["email"],
        message: "Informe o e-mail.",
      });
    }
  });

export async function POST(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  const ip = ipDaRequisicao(req);
  const userAgent = userAgentDaRequisicao(req);

  const lido = await lerJsonLimitado(req, 300 * 1024);
  if (!lido.ok) return failApp(lido.code, lido.message, lido.status, { requestId });
  const parsed = corpoSchema.safeParse(lido.data);
  if (!parsed.success) {
    return failApp("validation_failed", "Dados inválidos.", 422, {
      requestId,
      details: parsed.error.flatten().fieldErrors as Record<string, unknown>,
    });
  }
  const email = (parsed.data.email ?? parsed.data.identity ?? "").trim().toLowerCase();
  const emailHash = hashEmail(email);

  // Em produção o login do app só abre com controlador identificado e contato
  // de privacidade válido (DPO ou pequeno porte declarado com canal).
  if (process.env.NODE_ENV === "production" && !controladorDaInstalacaoCompleto(controladorDaInstalacao())) {
    logger.error("[motorista-login] controlador LGPD incompleto — login bloqueado", { requestId });
    return failApp(
      "controller_not_configured",
      "Configuração de privacidade da instalação incompleta. Fale com o operador.",
      503,
      { requestId },
    );
  }

  // Lockout compartilhado com o login do console (mesmas chaves).
  if (
    (await authRateLimited("login", null, AUTH_LIMITS.login)) ||
    (await contaBloqueadaPorFalhas(email, AUTH_LIMITS.login))
  ) {
    await audit({
      action: "auth.login_rate_limited",
      metadata: { email_hash: emailHash, canal: "motorista_app" },
      requestId,
      ip,
      userAgent,
    });
    return failApp(
      "rate_limited",
      "Muitas tentativas de login. Tente de novo em instantes.",
      429,
      { requestId, headers: { "Retry-After": String(AUTH_LIMITS.login.windowSec) } },
    );
  }

  // Emissão limitada por IP e por conta (além do lockout de falhas).
  if (ip) {
    const emissaoIp = await checkRateLimit(`motorista:login:ip:${hashDeIp(ip)}`, 60, 3600);
    if (!emissaoIp.allowed) {
      return failApp("rate_limited", "Muitas tentativas de login. Tente de novo em instantes.", 429, {
        requestId,
        headers: { "Retry-After": "3600" },
      });
    }
  }
  const emissaoConta = await checkRateLimit(`motorista:login:conta:${emailHash}`, 20, 3600);
  if (!emissaoConta.allowed) {
    return failApp("rate_limited", "Muitas tentativas de login. Tente de novo em instantes.", 429, {
      requestId,
      headers: { "Retry-After": "3600" },
    });
  }

  const auth = createSupabaseClient(env.NEXT_PUBLIC_SUPABASE_URL, env.NEXT_PUBLIC_SUPABASE_ANON_KEY, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
    global: { headers: { "X-Client-Info": "nexus/motorista-app" } },
  });

  let userId: string | null = null;
  try {
    const { data, error } = await auth.auth.signInWithPassword({ email, password: parsed.data.password });
    if (error || !data.user) {
      await registrarFalhaDeLogin(email, AUTH_LIMITS.login);
      await audit({
        action: "auth.login_failed",
        metadata: { email_hash: emailHash, reason: "invalid_credentials", canal: "motorista_app" },
        requestId,
        ip,
        userAgent,
      });
      return failApp("invalid_credentials", "E-mail ou senha inválidos.", 401, { requestId });
    }
    userId = data.user.id;

    // MFA verificada não é contornada no N1: sem token, o app fica N2/N3.
    const { data: fatores } = await auth.auth.mfa.listFactors();
    const temTotpVerificado =
      (fatores?.totp ?? []).some((f) => f.status === "verified") ||
      (fatores?.all ?? []).some((f) => f.factor_type === "totp" && f.status === "verified");
    if (temTotpVerificado) {
      await audit({
        action: "auth.login_failed",
        actorUserId: userId,
        metadata: { email_hash: emailHash, reason: "mfa_required", canal: "motorista_app" },
        requestId,
        ip,
        userAgent,
      });
      return failApp(
        "mfa_required",
        "Esta conta exige verificação em duas etapas. Entre pelo console.",
        403,
        { requestId },
      );
    }

    const admin = createAdminClient();

    // Papel e vínculo são checados no SERVIDOR; nunca confiar no cliente.
    const { data: memberships, error: erroMem } = await admin
      .from("user_organizations")
      .select("organization_id, role")
      .eq("user_id", userId)
      .is("revoked_at", null);
    if (erroMem) {
      logger.error("[motorista-login] falha ao ler membership", { requestId, code: erroMem.code });
      return failApp("internal_error", "Erro ao verificar vínculo.", 500, { requestId });
    }
    const listaMem = ((memberships ?? []) as unknown as Array<{ organization_id: string; role: string }>)
      .filter((m) => m.role === "motorista");
    if (listaMem.length === 0) {
      await audit({
        action: "auth.login_failed",
        actorUserId: userId,
        metadata: { email_hash: emailHash, reason: "forbidden_role", canal: "motorista_app" },
        requestId,
        ip,
        userAgent,
      });
      return failApp("forbidden_role", "Esta conta não tem acesso ao app motorista.", 403, { requestId });
    }
    const escolhida = parsed.data.organization_id
      ? listaMem.find((m) => m.organization_id === parsed.data.organization_id)
      : listaMem[0];
    if (!escolhida) {
      return failApp("forbidden_role", "Esta conta não tem acesso a esta organização.", 403, {
        requestId,
      });
    }

    const { data: driver, error: erroDriver } = await admin
      .from("fleet_drivers")
      .select("id, nome, telefone, user_id, ativo")
      .eq("organization_id", escolhida.organization_id)
      .eq("user_id", userId)
      .eq("ativo", true)
      .order("id", { ascending: true })
      .limit(1)
      .maybeSingle();
    if (erroDriver) {
      logger.error("[motorista-login] falha ao ler motorista", { requestId, code: erroDriver.code });
      return failApp("internal_error", "Erro ao verificar motorista.", 500, { requestId });
    }
    if (!driver) {
      await audit({
        action: "auth.login_failed",
        actorUserId: userId,
        organizationId: escolhida.organization_id,
        metadata: { email_hash: emailHash, reason: "driver_not_linked", canal: "motorista_app" },
        requestId,
        ip,
        userAgent,
      });
      return failApp(
        "driver_not_linked",
        "Esta conta não está vinculada a um motorista ativo.",
        403,
        { requestId },
      );
    }

    const { data: org, error: erroOrg } = await admin
      .from("organizations")
      .select("id, display_name, timezone, locale, status")
      .eq("id", escolhida.organization_id)
      .maybeSingle();
    if (erroOrg) {
      logger.error("[motorista-login] falha ao ler organização", { requestId, code: erroOrg.code });
      return failApp("internal_error", "Erro ao verificar organização.", 500, { requestId });
    }
    const linhaOrg = org as unknown as {
      id: string;
      display_name: string;
      timezone: string;
      locale: string;
      status: string;
    } | null;
    if (!linhaOrg || linhaOrg.status !== "active") {
      return failApp("tenant_suspended", "Organização indisponível.", 403, { requestId });
    }

    if (lerConfiguracaoBilling().killSwitchGate) {
      const { data: bloqueia, error: erroBilling } = await admin.rpc("fn_billing_gate_bloqueia", {
        p_org: escolhida.organization_id,
      });
      if (erroBilling) {
        logger.error("[motorista-login] falha no gate de cobrança", {
          requestId,
          code: erroBilling.code,
        });
        return failApp("internal_error", "Erro ao verificar assinatura.", 500, { requestId });
      }
      if (bloqueia === true) {
        return failApp("tenant_suspended", "Organização indisponível.", 403, { requestId });
      }
    }

    // Cap de credenciais ativas: revoga a(s) mais antiga(s) antes de emitir.
    const { data: ativas } = await admin
      .from("motorista_app_credentials")
      .select("id, created_at")
      .eq("organization_id", escolhida.organization_id)
      .eq("driver_id", (driver as unknown as { id: string }).id)
      .is("revoked_at", null)
      .gt("expires_at", new Date().toISOString())
      .order("created_at", { ascending: true });
    const listaAtivas = (ativas ?? []) as unknown as Array<{ id: string }>;
    const excedentes = Math.max(0, listaAtivas.length - (CAP_CREDENCIAIS_ATIVAS - 1));
    for (const antiga of listaAtivas.slice(0, excedentes)) {
      await admin
        .from("motorista_app_credentials")
        .update({ revoked_at: new Date().toISOString(), revoked_by: userId })
        .eq("id", antiga.id)
        .eq("organization_id", escolhida.organization_id)
        .is("revoked_at", null);
      await audit({
        action: "motorista_app.credential_revoked",
        actorUserId: userId,
        organizationId: escolhida.organization_id,
        resourceType: "motorista_app_credentials",
        resourceId: antiga.id,
        requestId,
        metadata: { driver_id: (driver as unknown as { id: string }).id, reason: "cap" },
      });
    }

    const credencial = gerarCredencialMotorista();
    const expiraEm = expiracaoPadraoMotorista().toISOString();
    const { data: criada, error: erroInsert } = await admin
      .from("motorista_app_credentials")
      .insert({
        organization_id: escolhida.organization_id,
        user_id: userId,
        driver_id: (driver as unknown as { id: string }).id,
        token_hash: credencial.tokenHash,
        token_prefix: credencial.tokenPrefix,
        scope: ESCOPO_MOTORISTA,
        nome_aparelho: parsed.data.nome_aparelho ?? null,
        expires_at: expiraEm,
      })
      .select("id")
      .single();
    if (erroInsert || !criada) {
      logger.error("[motorista-login] falha ao gravar credencial", {
        requestId,
        code: erroInsert?.code ?? "insert_error",
      });
      return failApp("internal_error", "Erro ao emitir credencial.", 500, { requestId });
    }

    const driverRow = driver as unknown as {
      id: string;
      nome: string;
      telefone: string | null;
    };
    await audit({
      action: "motorista_app.login",
      actorUserId: userId,
      organizationId: escolhida.organization_id,
      resourceType: "motorista_app_credentials",
      resourceId: (criada as unknown as { id: string }).id,
      requestId,
      ip,
      userAgent,
      metadata: {
        driver_id: driverRow.id,
        token_prefix: credencial.tokenPrefix,
        expires_at: expiraEm,
        canal: "motorista_app",
      },
    });

    return okApp(
      {
        token: credencial.token,
        token_type: "Bearer",
        expires_at: expiraEm,
        driver: {
          id: driverRow.id,
          nome: driverRow.nome,
          telefone: driverRow.telefone ?? null,
          user_id: userId,
        },
        organization: {
          id: linhaOrg.id,
          nome: linhaOrg.display_name,
          timezone: linhaOrg.timezone,
          locale: linhaOrg.locale,
        },
      },
      { status: 201, requestId },
    );
  } finally {
    // A sessão criada em memória morre aqui; nunca há cookie para o browser.
    await auth.auth.signOut({ scope: "local" }).catch(() => {});
  }
}
