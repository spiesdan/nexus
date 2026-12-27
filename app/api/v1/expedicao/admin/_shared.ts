/**
 * Guarda das rotas `admin/*` do console BFF (`/api/v1/expedicao/admin/**`).
 *
 * O admin de sistema da zona NÃO é o admin de tenant: sessão de console de
 * tenant, sessão `exs_` comum, anônimo e Bearer inválido recebem 403 (nunca
 * 200). Só duas credenciais entram:
 *  - sessão `exs_` válida cujo `user_id` é platform admin ativo no Nexus
 *    (`platform_admins` sem `revoked_at`); sessão `exs_` inválida/expirada →
 *    401;
 *  - token opaco de admin do console (`EXPEDICAO_ADMIN_CONSOLE_TOKEN`, >=32
 *    chars) comparado em tempo constante. Esse token é ESTÁTICO e sem ator
 *    nominal/2FA/IP allowlist: destina-se só a ops/staging, nunca ao browser
 *    nem a bundle público; em produção a credencial preferida é a sessão
 *    `exs_` de platform admin (ator real, MFA no login do console, expiração e
 *    revogação). A rota `admin/audit` registra a auditoria de cada leitura.
 * Sem segredo configurado e sem platform admin, a rota é sempre 403: não há
 * fallback permissivo nem eco de token/segredo.
 */
import { timingSafeEqual } from "node:crypto";

import type { NextRequest, NextResponse } from "next/server";

import { fail } from "@/lib/api/wrappers";
import { NO_STORE } from "@/lib/expedicao-bff/console-auth";
import { validarSessaoSso } from "@/lib/expedicao-bff/sessao";
import { createAdminClient } from "@/lib/supabase/admin";

export function negadoAdmin(requestId: string): NextResponse {
  return fail("forbidden_role", "Acesso administrativo não disponível por esta rota.", 403, {
    requestId,
    headers: NO_STORE,
  });
}

function iguaisSeguro(a: string, b: string): boolean {
  const ba = Buffer.from(a, "utf8");
  const bb = Buffer.from(b, "utf8");
  if (ba.length !== bb.length) return false;
  return timingSafeEqual(ba, bb);
}

export type AtorAdminConsole =
  | { tipo: "platform_admin"; userId: string }
  | { tipo: "token_ops" };

export async function autenticarAdminConsole(
  req: NextRequest,
  requestId: string,
): Promise<{ ok: true; ator: AtorAdminConsole } | { ok: false; response: NextResponse }> {
  const bruto = req.headers.get("authorization")?.trim() ?? "";
  const m = /^Bearer\s+(\S+)$/.exec(bruto);
  if (!m) return { ok: false, response: negadoAdmin(requestId) };
  const token = m[1]!;

  if (token.startsWith("exs_")) {
    const sessao = await validarSessaoSso(token);
    if (!sessao) {
      return {
        ok: false,
        response: fail("unauthenticated", "Sessão inválida.", 401, {
          requestId,
          headers: NO_STORE,
        }),
      };
    }
    try {
      const admin = createAdminClient();
      const { data, error } = await admin
        .from("platform_admins")
        .select("user_id")
        .eq("user_id", sessao.userId)
        .is("revoked_at", null)
        .maybeSingle();
      if (error || !data) return { ok: false, response: negadoAdmin(requestId) };
      return { ok: true, ator: { tipo: "platform_admin", userId: sessao.userId } };
    } catch {
      return { ok: false, response: negadoAdmin(requestId) };
    }
  }

  const esperado = (process.env.EXPEDICAO_ADMIN_CONSOLE_TOKEN ?? "").trim();
  if (esperado.length >= 32 && iguaisSeguro(token, esperado)) {
    return { ok: true, ator: { tipo: "token_ops" } };
  }
  return { ok: false, response: negadoAdmin(requestId) };
}
