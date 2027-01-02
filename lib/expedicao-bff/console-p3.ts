/**
 * Sessão de console P3.1 (SSO Nexus → console Ember atrás do BFF).
 *
 * - cookie opaco `nexus_session` (>=256 bits, só SHA-256 em
 *   `expedicao_console_sessoes`), 20 min absolutos, sem renovação silenciosa;
 * - MFA/usuário/membership/org/cobrança/conexão revalidados ao vivo (A1);
 * - CSRF por sessão derivado por HMAC-SHA256(token, segredo >=32) e entregue
 *   só em `/console/context` `no-store` (A2); `Origin` exato obrigatório
 *   (`EXPEDICAO_BFF_ORIGEM` ausente = 503 fail-closed);
 * - contexto mínimo sem organization_id/company_uuid/session_id/token (A8).
 */
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import type { NextRequest, NextResponse } from "next/server";

import { fail } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { bloqueioPorCobranca } from "@/lib/billing/gate-servidor";
import { env } from "@/lib/env";
import { createAdminClient } from "@/lib/supabase/admin";

import { carregarConexaoOrg } from "./cliente-zona";
import { marcaDoConsole, type MarcaDoConsole } from "./console-marca";
import { temFatorPendente, verificarUsuarioMfa } from "./console-mfa";
import { mapearPapelSso, type ScopeSso } from "./sso";

export const COOKIE_SESSAO_P3 = "nexus_session";
export const CONSOLE_TTL_SEGUNDOS = 20 * 60;
export const NO_STORE_P3 = { "Cache-Control": "no-store" } as const;
const TOKEN_MIN = 32;
const TOKEN_MAX = 512;
const CSRF_SECRET_MIN = 32;

export interface SessaoConsoleP3 {
  id: string;
  organizationId: string;
  organizationName: string;
  userId: string;
  userName: string;
  papel: "viewer" | "agent" | "manager";
  scope: ScopeSso[];
  companyUuid: string;
  expiraEm: string;
  mfaHash: string | null;
  marca: MarcaDoConsole;
}

export type ResultadoSessaoP3 =
  | { ok: true; sessao: SessaoConsoleP3; requestId: string; csrfToken: string }
  | { ok: false; response: NextResponse };

interface SessaoRow {
  id: string;
  organization_id: string;
  user_id: string;
  expira_em: string;
  revogado_em: string | null;
  mfa_hash?: string | null;
}

interface MembroRow {
  role: string;
  accepted_at: string | null;
  revoked_at: string | null;
}

interface OrgRow {
  status: string | null;
  display_name?: string | null;
  legal_name?: string | null;
  settings?: unknown;
}

/** Nome da organização para o contexto: `display_name` (NOT NULL), fallback `legal_name`. */
function nomeDaOrganizacao(org: OrgRow): string {
  if (typeof org.display_name === "string" && org.display_name.trim() !== "") {
    return org.display_name;
  }
  return typeof org.legal_name === "string" ? org.legal_name : "";
}

function iguaisSeguro(a: string, b: string): boolean {
  const ha = createHash("sha256").update(a, "utf8").digest();
  const hb = createHash("sha256").update(b, "utf8").digest();
  return timingSafeEqual(ha, hb);
}

export function hashTokenSessao(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

export function tokenSessaoFormatoValido(token: unknown): token is string {
  return (
    typeof token === "string" &&
    token.length >= TOKEN_MIN &&
    token.length <= TOKEN_MAX &&
    !/[\s;,\u0000-\u001f]/.test(token)
  );
}

export function gerarTokenSessao(): string {
  return randomBytes(32).toString("base64url");
}

export function lerTokenCookie(req: NextRequest): string {
  return req.cookies.get(COOKIE_SESSAO_P3)?.value ?? "";
}

export function origemExataConsole(
  req: NextRequest,
  requestId: string,
): { ok: true; origem: string } | { ok: false; response: NextResponse } {
  const configurada = (env.EXPEDICAO_BFF_ORIGEM ?? "").trim();
  if (!configurada) {
    return {
      ok: false,
      response: fail("unavailable", "Origem do console indisponível.", 503, {
        requestId,
        headers: NO_STORE_P3,
      }),
    };
  }
  let origemEsperada: string;
  try {
    const u = new URL(configurada);
    if (u.protocol !== "http:" && u.protocol !== "https:") throw new Error("origem");
    origemEsperada = u.origin;
  } catch {
    return {
      ok: false,
      response: fail("unavailable", "Origem do console indisponível.", 503, {
        requestId,
        headers: NO_STORE_P3,
      }),
    };
  }
  const origem = (req.headers.get("origin") ?? "").trim();
  if (!origem || !iguaisSeguro(origem, origemEsperada)) {
    return {
      ok: false,
      response: fail("csrf_origin_invalido", "Origem não permitida.", 403, {
        requestId,
        headers: NO_STORE_P3,
      }),
    };
  }
  return { ok: true, origem: origemEsperada };
}

function csrfSecret(): string | null {
  const secret = (env.EXPEDICAO_CONSOLE_CSRF_SECRET ?? "").trim();
  return secret.length >= CSRF_SECRET_MIN ? secret : null;
}

/** Token CSRF por sessão; null = segredo ausente/curto (fail-closed 503). */
export function csrfDaSessao(token: string): string | null {
  const secret = csrfSecret();
  if (!secret) return null;
  return createHmac("sha256", secret).update(`nexus-console-csrf:${token}`, "utf8").digest("base64url");
}

export function validarCsrfSessao(
  req: NextRequest,
  token: string,
  requestId: string,
): { ok: true } | { ok: false; response: NextResponse } {
  const esperado = csrfDaSessao(token);
  if (!esperado) {
    return {
      ok: false,
      response: fail("unavailable", "Proteção CSRF indisponível.", 503, {
        requestId,
        headers: NO_STORE_P3,
      }),
    };
  }
  const recebido = (req.headers.get("x-csrf-token") ?? "").trim();
  if (!recebido || !iguaisSeguro(recebido, esperado)) {
    return {
      ok: false,
      response: fail("csrf_token_invalido", "Token anti-CSRF ausente ou inválido.", 403, {
        requestId,
        headers: NO_STORE_P3,
      }),
    };
  }
  return { ok: true };
}

function cookieBase() {
  return {
    httpOnly: true,
    secure: true,
    sameSite: "strict" as const,
    path: "/",
  };
}

export function aplicarCookieSessao(res: NextResponse, token: string, expiraEm: string): void {
  res.cookies.set(COOKIE_SESSAO_P3, token, {
    ...cookieBase(),
    expires: new Date(expiraEm),
    maxAge: CONSOLE_TTL_SEGUNDOS,
  });
}

export function limparCookieSessao(res: NextResponse): void {
  res.cookies.set(COOKIE_SESSAO_P3, "", {
    ...cookieBase(),
    expires: new Date(0),
    maxAge: 0,
  });
}

async function revogarPorMfa(admin: ReturnType<typeof createAdminClient>, id: string): Promise<void> {
  try {
    await admin
      .from("expedicao_console_sessoes")
      .update({ revogado_em: new Date().toISOString(), revogado_motivo: "mfa_alterado" })
      .eq("id", id)
      .is("revogado_em", null);
  } catch {
    // A recusa 401 já vale; a revogação é defesa extra.
  }
}

export async function validarSessaoOpaca(
  req: NextRequest,
  opts: { requestId: string; escopo?: ScopeSso },
): Promise<ResultadoSessaoP3> {
  const { requestId, escopo } = opts;
  const invalida = (): ResultadoSessaoP3 => ({
    ok: false,
    response: fail("unauthenticated", "Sessão inválida.", 401, {
      requestId,
      headers: NO_STORE_P3,
    }),
  });
  const indisponivel = (): ResultadoSessaoP3 => ({
    ok: false,
    response: fail("unavailable", "Sessão indisponível.", 503, {
      requestId,
      headers: NO_STORE_P3,
    }),
  });

  const token = lerTokenCookie(req);
  if (!tokenSessaoFormatoValido(token)) return invalida();

  const admin = createAdminClient();
  const { data: sessaoData, error: erroSessao } = await admin
    .from("expedicao_console_sessoes")
    .select("id, organization_id, user_id, expira_em, revogado_em, mfa_hash")
    .eq("token_hash", hashTokenSessao(token))
    .maybeSingle();
  if (erroSessao) return indisponivel();
  const row = sessaoData as SessaoRow | null;
  if (!row || row.revogado_em !== null || new Date(row.expira_em).getTime() <= Date.now()) {
    return invalida();
  }

  const mfa = await verificarUsuarioMfa(admin, row.user_id);
  if (!mfa.ok) {
    if (mfa.kind === "indisponivel") return indisponivel();
    await revogarPorMfa(admin, row.id);
    return invalida();
  }
  if (temFatorPendente(mfa.fatores)) {
    await revogarPorMfa(admin, row.id);
    return invalida();
  }
  if (row.mfa_hash == null) {
    // Linha legada (pré-P3.1a): só sobrevive se o usuário continua sem fatores.
    if (mfa.fatores.length > 0) {
      await revogarPorMfa(admin, row.id);
      return invalida();
    }
  } else if (!iguaisSeguro(row.mfa_hash, mfa.fingerprint)) {
    await revogarPorMfa(admin, row.id);
    return invalida();
  }

  const { data: membroData, error: erroMembro } = await admin
    .from("user_organizations")
    .select("role, accepted_at, revoked_at")
    .eq("organization_id", row.organization_id)
    .eq("user_id", row.user_id)
    .maybeSingle();
  if (erroMembro) return indisponivel();
  const membro = membroData as MembroRow | null;
  if (!membro || !membro.accepted_at || membro.revoked_at !== null) return invalida();

  const { data: orgData, error: erroOrg } = await admin
    .from("organizations")
    .select("status, display_name, legal_name, settings")
    .eq("id", row.organization_id)
    .maybeSingle();
  if (erroOrg) return indisponivel();
  const org = orgData as OrgRow | null;
  if (!org) return invalida();
  if (org.status === "suspended" || org.status === "suspenso") {
    return {
      ok: false,
      response: fail("tenant_suspended", "Organização suspensa.", 403, {
        requestId,
        headers: NO_STORE_P3,
      }),
    };
  }
  if (await bloqueioPorCobranca(row.organization_id, req.nextUrl.pathname)) {
    return {
      ok: false,
      response: fail(
        "tenant_suspended",
        "Assinatura vencida. Regularize o pagamento para voltar a usar o sistema.",
        403,
        { requestId, headers: NO_STORE_P3 },
      ),
    };
  }

  const mapeado = mapearPapelSso(membro.role);
  if (!mapeado) {
    return {
      ok: false,
      response: fail("forbidden_role", "Permissão insuficiente.", 403, {
        requestId,
        headers: NO_STORE_P3,
      }),
    };
  }
  if (escopo && !mapeado.scope.includes(escopo)) {
    await audit({
      action: "expedicao.bff_acesso_negado",
      actorUserId: row.user_id,
      organizationId: row.organization_id,
      requestId,
      metadata: { motivo: "escopo_insuficiente", escopo_requerido: escopo, papel: mapeado.papel },
    });
    return {
      ok: false,
      response: fail("forbidden_role", "Permissão insuficiente.", 403, {
        requestId,
        headers: NO_STORE_P3,
      }),
    };
  }

  let companyUuid: string;
  try {
    const conexao = await carregarConexaoOrg(row.organization_id);
    companyUuid = conexao.companyUuid;
  } catch {
    return {
      ok: false,
      response: fail("tenant_suspended", "Expedição indisponível para esta organização.", 403, {
        requestId,
        headers: NO_STORE_P3,
      }),
    };
  }

  const csrfToken = csrfDaSessao(token);
  if (!csrfToken) {
    return {
      ok: false,
      response: fail("unavailable", "Proteção CSRF indisponível.", 503, {
        requestId,
        headers: NO_STORE_P3,
      }),
    };
  }

  const marca = await marcaDoConsole(org.settings ?? null);
  return {
    ok: true,
    requestId,
    csrfToken,
    sessao: {
      id: row.id,
      organizationId: row.organization_id,
      organizationName: nomeDaOrganizacao(org),
      userId: row.user_id,
      userName: mfa.nome,
      papel: mapeado.papel,
      scope: mapeado.scope,
      companyUuid,
      expiraEm: row.expira_em,
      mfaHash: row.mfa_hash ?? null,
      marca,
    },
  };
}

const HEADERS_TENANT_P3 = [
  "x-org",
  "x-organization-id",
  "x-organization",
  "x-company-uuid",
  "x-company-id",
  "x-tenant",
  "x-tenant-id",
] as const;

/** Rejeita header/query de tenant ou query livre nas rotas do console P3.1. */
export function requestTemTenantOuQueryLivre(req: NextRequest): boolean {
  for (const h of HEADERS_TENANT_P3) {
    if (req.headers.get(h) !== null) return true;
  }
  for (const _ of req.nextUrl.searchParams.keys()) {
    return true;
  }
  return false;
}

export function respostaTenantInvalido(requestId: string): NextResponse {
  return fail("invalid_request", "Requisição inválida.", 400, {
    requestId,
    headers: NO_STORE_P3,
  });
}

export function idPublicoOrganizacao(organizationId: string): string {
  return createHash("sha256")
    .update(`nexus-console-org:${organizationId}`, "utf8")
    .digest("hex")
    .slice(0, 24);
}

export function contextoMinimo(
  sessao: SessaoConsoleP3,
  csrfToken: string,
): Record<string, unknown> {
  return {
    usuario: { id: sessao.userId, nome: sessao.userName },
    organizacao: {
      id_publico: idPublicoOrganizacao(sessao.organizationId),
      nome: sessao.organizationName,
    },
    papel: sessao.papel,
    escopo: sessao.scope,
    capabilities: {
      read: sessao.scope.includes("expedicao:read"),
      write: sessao.scope.includes("expedicao:write"),
      dispatch: sessao.scope.includes("expedicao:dispatch"),
      manage: sessao.scope.includes("expedicao:manage"),
    },
    locale: "pt-BR",
    build: {
      version: process.env.APP_VERSION ?? process.env.npm_package_version ?? "0.0.0",
      commit: process.env.APP_COMMIT ?? process.env.VERCEL_GIT_COMMIT_SHA ?? "",
      source_url:
        process.env.APP_SOURCE_URL ?? "https://github.com/spiesdan/nexus-expedicao",
    },
    marca: sessao.marca,
    flags: { console_habilitado: true, white_label: false },
    csrf_token: csrfToken,
    expira_em: sessao.expiraEm,
  };
}
