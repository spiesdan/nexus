/**
 * POST /api/v1/auth/login — contrato HTTP de login do console (ADV-AUTH-11).
 *
 * Devolve 401 uniforme para credencial errada (e-mail existente de A, B,
 * company suspensa ou e-mail inexistente), com `Cache-Control: no-store` e
 * piso de tempo contra enumeração; no sucesso mantém o mesmo caminho do login
 * do console (Supabase Auth com cookie de sessão + MFA quando houver fator
 * TOTP verificado). Ver `lib/auth/login-console-http.ts`.
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { fail, ok } from "@/lib/api/wrappers";
import { audit, hashEmail } from "@/lib/audit";
import {
  esperarPisoDeTempo,
  loginHttpSchema,
  MENSAGEM_CREDENCIAL_INVALIDA,
} from "@/lib/auth/login-console-http";
import {
  AUTH_LIMITS,
  authRateLimited,
  contaBloqueadaPorFalhas,
  registrarFalhaDeLogin,
} from "@/lib/auth/rate-limit";
import { lerJsonEstrito } from "@/lib/expedicao-bff/requisicao";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "no-store" } as const;

export async function POST(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  const inicioMs = performance.now();
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? null;
  const userAgent = req.headers.get("user-agent") ?? null;

  const lido = await lerJsonEstrito(req, loginHttpSchema, requestId, 8 * 1024);
  if (!lido.ok) return lido.response;
  const { email, password } = lido.data;
  const emailHash = hashEmail(email);

  if (
    (await authRateLimited("login", null, AUTH_LIMITS.login)) ||
    (await contaBloqueadaPorFalhas(email, AUTH_LIMITS.login))
  ) {
    await audit({
      action: "auth.login_rate_limited",
      metadata: { email_hash: emailHash, canal: "http_login" },
      requestId,
      ip,
      userAgent,
    });
    await esperarPisoDeTempo(inicioMs);
    return fail("rate_limited", "Muitas tentativas de login. Tente de novo em instantes.", 429, {
      requestId,
      headers: { ...NO_STORE, "Retry-After": String(AUTH_LIMITS.login.windowSec) },
    });
  }

  const supabase = await createClient();
  const { data, error } = await supabase.auth.signInWithPassword({ email, password });

  if (error || !data.user) {
    await registrarFalhaDeLogin(email, AUTH_LIMITS.login);
    await audit({
      action: "auth.login_failed",
      metadata: { email_hash: emailHash, reason: "invalid_credentials", canal: "http_login" },
      requestId,
      ip,
      userAgent,
    });
    await esperarPisoDeTempo(inicioMs);
    return fail("invalid_credentials", MENSAGEM_CREDENCIAL_INVALIDA, 401, {
      requestId,
      headers: NO_STORE,
    });
  }

  const { data: factorsData } = await supabase.auth.mfa.listFactors();
  const verifiedTotp = factorsData?.totp?.find((f) => f.status === "verified");
  if (verifiedTotp) {
    return ok({ mfa_required: true, challenge_id: verifiedTotp.id }, {
      requestId,
      headers: NO_STORE,
    });
  }

  await audit({
    action: "auth.login_success",
    actorUserId: data.user.id,
    metadata: { canal: "http_login" },
    requestId,
    ip,
    userAgent,
  });
  return ok({ user_id: data.user.id }, { requestId, headers: NO_STORE });
}
