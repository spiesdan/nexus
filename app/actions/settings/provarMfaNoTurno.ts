"use server";

import { headers } from "next/headers";

import { audit } from "@/lib/audit";
import { AUTH_LIMITS, authRateLimited } from "@/lib/auth/rate-limit";
import { createClient } from "@/lib/supabase/server";

export type ProvaDeMfaNoTurno =
  | { ok: true }
  | { ok: false; error: "mfa_required" | "mfa_invalid" | "mfa_locked" | "unauthenticated" };

/**
 * PROVA DE MFA NO MEIO DE UMA SESSÃO JÁ ABERTA — sem redirect.
 *
 * O `verifyMfa` de login termina em `redirect()`, porque o objetivo dele é
 * tirar a pessoa da tela de bloqueio. A aprovação do vínculo de telefone
 * precisa da mesma elevação (aal1 → aal2, TOTP provado agora) SEM sair da
 * tela: o número está no diálogo, e a pessoa confirma ali mesmo.
 *
 * Este é só o ato de provar. A regra de negócio (quem pode aprovar, qual
 * vínculo) continua no endpoint do vínculo; aqui não se escreve telefone
 * nenhum. O TOTP nunca aparece em log, auditoria ou URL.
 */
export async function provarMfaNoTurno(codigo: string): Promise<ProvaDeMfaNoTurno> {
  const supabase = await createClient();
  const hdrs = await headers();
  const requestId = hdrs.get("x-request-id");
  const ip = hdrs.get("x-forwarded-for")?.split(",")[0]?.trim() ?? null;
  const userAgent = hdrs.get("user-agent") ?? null;

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { ok: false, error: "unauthenticated" };

  if (!/^\d{6}$/.test(codigo)) return { ok: false, error: "mfa_invalid" };

  if (await authRateLimited("mfa", user.id, AUTH_LIMITS.mfa)) {
    return { ok: false, error: "mfa_locked" };
  }

  const { data: fatores } = await supabase.auth.mfa.listFactors();
  const totp = fatores?.totp?.find((f) => f.status === "verified");
  if (!totp) return { ok: false, error: "mfa_required" };

  const { data: desafio, error: desafioErr } = await supabase.auth.mfa.challenge({
    factorId: totp.id,
  });
  if (desafioErr || !desafio) return { ok: false, error: "mfa_invalid" };

  const { error: verificaErr } = await supabase.auth.mfa.verify({
    factorId: totp.id,
    challengeId: desafio.id,
    code: codigo,
  });

  if (verificaErr) {
    await audit({
      action: "auth.mfa_failed",
      actorUserId: user.id,
      metadata: { contexto: "prova_no_turno" },
      requestId,
      ip,
      userAgent,
    });
    return { ok: false, error: "mfa_invalid" };
  }

  await audit({
    action: "auth.mfa_success",
    actorUserId: user.id,
    metadata: { contexto: "prova_no_turno" },
    requestId,
    ip,
    userAgent,
  });

  return { ok: true };
}
