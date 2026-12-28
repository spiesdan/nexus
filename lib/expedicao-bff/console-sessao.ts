/**
 * Sessão de console do BFF P2+ da Expedição (0401) — cookie opaco
 * `nexus_session` conferido por SHA-256 em `expedicao_console_sessoes` e
 * revalidado AO VIVO contra `user_organizations` (membership ativa),
 * `organizations` (org não suspensa) e `expedicao_conexoes` ATIVA (erro de
 * leitura → 503; ausente/inativa → 403 `tenant_suspended`, fail-closed).
 * Papel/company nunca vêm do request.
 *
 * Mutações (POST/PUT/PATCH/DELETE) exigem ainda `Origin` exato de
 * `EXPEDICAO_BFF_ORIGEM` e `X-CSRF-Token` igual a `EXPEDICAO_BFF_CSRF_TOKEN`
 * (comparação em tempo constante). Env ausente/curto = 503 fail-closed.
 * Respostas levam `Cache-Control: no-store`; cookie/segredo nunca é logado
 * nem devolvido no corpo.
 */
import { createHash, timingSafeEqual } from "node:crypto";
import type { NextRequest, NextResponse } from "next/server";

import { fail } from "@/lib/api/wrappers";
import { bloqueioPorCobranca } from "@/lib/billing/gate-servidor";
import { env } from "@/lib/env";
import { createAdminClient } from "@/lib/supabase/admin";

export const COOKIE_SESSAO_CONSOLE = "nexus_session";
export const NO_STORE_CONSOLE = { "Cache-Control": "no-store" } as const;

const TOKEN_MIN = 8;
const TOKEN_MAX = 512;
const CSRF_MIN = 16;

const PAPEIS_ESCRITA = new Set(["agent", "vendedor", "manager", "admin"]);

export interface SessaoConsole {
  id: string;
  organizationId: string;
  userId: string;
  papel: string;
  companyUuid: string | null;
  expiraEm: string;
}

export type ResultadoConsole =
  | { ok: true; sessao: SessaoConsole; requestId: string }
  | { ok: false; response: NextResponse };

interface SessaoRow {
  id: string;
  organization_id: string;
  user_id: string;
  expira_em: string;
  revogado_em: string | null;
}

interface MembroRow {
  role: string;
  accepted_at: string | null;
  revoked_at: string | null;
}

interface OrgRow {
  status: string | null;
}

interface ConexaoRow {
  company_uuid: string;
  ativa: boolean;
}

export function hashTokenConsole(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

export function tokenConsoleFormatoValido(token: unknown): token is string {
  return (
    typeof token === "string" &&
    token.length >= TOKEN_MIN &&
    token.length <= TOKEN_MAX &&
    !/[\s;,\u0000-\u001f]/.test(token)
  );
}

function iguaisEmTempoConstante(a: string, b: string): boolean {
  const ha = createHash("sha256").update(a, "utf8").digest();
  const hb = createHash("sha256").update(b, "utf8").digest();
  return timingSafeEqual(ha, hb);
}

/** true quando a mutação passou em Origin exato + X-CSRF-Token; 503 se env fechado. */
export function verificarCsrfConsole(
  req: Pick<NextRequest, "headers">,
  requestId: string,
): { ok: true } | { ok: false; response: NextResponse } {
  const origemEsperada = env.EXPEDICAO_BFF_ORIGEM.trim();
  const csrfEsperado = env.EXPEDICAO_BFF_CSRF_TOKEN.trim();
  if (origemEsperada.length === 0 || csrfEsperado.length < CSRF_MIN) {
    return {
      ok: false,
      response: fail("unavailable", "Mutação de console indisponível.", 503, {
        requestId,
        headers: NO_STORE_CONSOLE,
      }),
    };
  }
  const origem = req.headers.get("origin")?.trim() ?? "";
  const csrf = req.headers.get("x-csrf-token")?.trim() ?? "";
  if (!origem || !iguaisEmTempoConstante(origem, origemEsperada)) {
    return {
      ok: false,
      response: fail("forbidden_role", "Origem não permitida.", 403, {
        requestId,
        headers: NO_STORE_CONSOLE,
      }),
    };
  }
  if (!csrf || !iguaisEmTempoConstante(csrf, csrfEsperado)) {
    return {
      ok: false,
      response: fail("forbidden_role", "Token CSRF inválido.", 403, {
        requestId,
        headers: NO_STORE_CONSOLE,
      }),
    };
  }
  return { ok: true };
}

export async function requireConsoleSession(
  req: NextRequest,
  opts: { requestId: string; mutante?: boolean; exigirEscrita?: boolean },
): Promise<ResultadoConsole> {
  const { requestId, mutante = false, exigirEscrita = false } = opts;
  const token = req.cookies.get(COOKIE_SESSAO_CONSOLE)?.value ?? "";
  if (!tokenConsoleFormatoValido(token)) {
    return {
      ok: false,
      response: fail("unauthenticated", "Sessão inválida.", 401, {
        requestId,
        headers: NO_STORE_CONSOLE,
      }),
    };
  }

  const admin = createAdminClient();
  const { data: sessaoData, error: erroSessao } = await admin
    .from("expedicao_console_sessoes")
    .select("id, organization_id, user_id, expira_em, revogado_em")
    .eq("token_hash", hashTokenConsole(token))
    .maybeSingle();
  if (erroSessao) {
    return {
      ok: false,
      response: fail("unavailable", "Sessão indisponível.", 503, {
        requestId,
        headers: NO_STORE_CONSOLE,
      }),
    };
  }
  const row = sessaoData as SessaoRow | null;
  if (!row || row.revogado_em !== null || new Date(row.expira_em).getTime() <= Date.now()) {
    return {
      ok: false,
      response: fail("unauthenticated", "Sessão inválida.", 401, {
        requestId,
        headers: NO_STORE_CONSOLE,
      }),
    };
  }

  const { data: membroData, error: erroMembro } = await admin
    .from("user_organizations")
    .select("role, accepted_at, revoked_at")
    .eq("organization_id", row.organization_id)
    .eq("user_id", row.user_id)
    .maybeSingle();
  if (erroMembro) {
    return {
      ok: false,
      response: fail("unavailable", "Sessão indisponível.", 503, {
        requestId,
        headers: NO_STORE_CONSOLE,
      }),
    };
  }
  const membro = membroData as MembroRow | null;
  if (!membro || !membro.accepted_at || membro.revoked_at !== null) {
    return {
      ok: false,
      response: fail("unauthenticated", "Sessão inválida.", 401, {
        requestId,
        headers: NO_STORE_CONSOLE,
      }),
    };
  }

  const { data: orgData, error: erroOrg } = await admin
    .from("organizations")
    .select("status")
    .eq("id", row.organization_id)
    .maybeSingle();
  if (erroOrg) {
    return {
      ok: false,
      response: fail("unavailable", "Sessão indisponível.", 503, {
        requestId,
        headers: NO_STORE_CONSOLE,
      }),
    };
  }
  const org = orgData as OrgRow | null;
  if (!org) {
    return {
      ok: false,
      response: fail("unauthenticated", "Sessão inválida.", 401, {
        requestId,
        headers: NO_STORE_CONSOLE,
      }),
    };
  }
  if (org.status === "suspended" || org.status === "suspenso") {
    return {
      ok: false,
      response: fail("tenant_suspended", "Organização suspensa.", 403, {
        requestId,
        headers: NO_STORE_CONSOLE,
      }),
    };
  }
  if (await bloqueioPorCobranca(row.organization_id, req.nextUrl.pathname)) {
    return {
      ok: false,
      response: fail("tenant_suspended", "Assinatura vencida. Regularize o pagamento.", 403, {
        requestId,
        headers: NO_STORE_CONSOLE,
      }),
    };
  }

  if (exigirEscrita || mutante) {
    if (!PAPEIS_ESCRITA.has(membro.role)) {
      return {
        ok: false,
        response: fail("forbidden_role", "Permissão insuficiente.", 403, {
          requestId,
          headers: NO_STORE_CONSOLE,
        }),
      };
    }
  } else if (!PAPEIS_ESCRITA.has(membro.role) && membro.role !== "viewer") {
    return {
      ok: false,
      response: fail("forbidden_role", "Permissão insuficiente.", 403, {
        requestId,
        headers: NO_STORE_CONSOLE,
      }),
    };
  }

  if (mutante) {
    const csrf = verificarCsrfConsole(req, requestId);
    if (!csrf.ok) return { ok: false, response: csrf.response };
  }

  // Fail-closed como o #1403 (`carregarConexaoOrg`): a company vem SÓ de
  // `expedicao_conexoes` ATIVA; erro de leitura → 503, ausente/inativa →
  // 403 `tenant_suspended`. Nada de company nula seguida de rota aberta.
  const { data: conexaoData, error: erroConexao } = await admin
    .from("expedicao_conexoes")
    .select("company_uuid, ativa")
    .eq("organization_id", row.organization_id)
    .maybeSingle();
  if (erroConexao) {
    return {
      ok: false,
      response: fail("unavailable", "Sessão indisponível.", 503, {
        requestId,
        headers: NO_STORE_CONSOLE,
      }),
    };
  }
  const conexao = conexaoData as ConexaoRow | null;
  if (!conexao || conexao.ativa !== true) {
    return {
      ok: false,
      response: fail("tenant_suspended", "Expedição indisponível para esta organização.", 403, {
        requestId,
        headers: NO_STORE_CONSOLE,
      }),
    };
  }

  return {
    ok: true,
    requestId,
    sessao: {
      id: row.id,
      organizationId: row.organization_id,
      userId: row.user_id,
      papel: membro.role,
      companyUuid: conexao.company_uuid,
      expiraEm: row.expira_em,
    },
  };
}
