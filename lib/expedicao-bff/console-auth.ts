/**
 * Autenticação das rotas `/api/v1/expedicao/**` (console BFF, G2 P2+).
 *
 * Aceita DOIS formatos de sessão de console, na mesma borda:
 *
 *  1. **Cookie opaco `nexus_session`** (o que o runner do G2 envia):
 *     SHA-256 conferido em `expedicao_console_sessoes` (migração 0401),
 *     revalidado ao vivo contra `user_organizations` (membership ativa) e
 *     `organizations` (não suspensa), com o MESMO contrato de
 *     `lib/expedicao-bff/console-sessao.ts` (Backend). Cookie de 8..512
 *     caracteres sem espaços/`;`; sessão revogada/expirada/desconhecida → cai
 *     no caminho Supabase (que sem usuário devolve 401).
 *  2. **Cookie de sessão Supabase** (console Next): `loadAuthUser()` +
 *     membership + papel efetivo (`fn_user_role_in_org`).
 *
 * Em ambos: a company vem SÓ de `expedicao_conexoes` ativa; org suspensa,
 * cobrança bloqueada ou conexão inativa → 403 `tenant_suspended`; papel/escopo
 * mapeados por `mapearPapelSso`; organização/company NUNCA vêm de header,
 * query ou body (tenant no request → 400); resposta autenticada `no-store`.
 * A sessão devolvida é EFÊMERA (`efemera: true`): não grava token curto nem
 * FK em `expedicao_sso_sessoes`.
 *
 * Mutações (POST/PUT/PATCH/DELETE) exigem `Origin`:
 *  - com `EXPEDICAO_BFF_ORIGEM` configurado: igualdade exata com ele;
 *  - caso contrário: igual ao origin da própria requisição (ou
 *    `EXPEDICAO_CONSOLE_ORIGENS`).
 * E `X-CSRF-Token` igual a `EXPEDICAO_BFF_CSRF_TOKEN`, senão
 * `EXPEDICAO_CONSOLE_CSRF_TOKEN`/`G2_CSRF_TOKEN` quando definidos (comparação
 * em tempo constante); sem nenhum configurado em produção → 503 fail-closed
 * (fora de produção, vale o gate same-origin +
 * cookie SameSite=Strict. Origin ausente ou hostil → 403 antes de qualquer
 * efeito.
 */
import { createHash, randomUUID, timingSafeEqual } from "node:crypto";

import type { NextRequest, NextResponse } from "next/server";

import { fail } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { loadAuthUser, mfaEmDivida, resolveActiveOrg } from "@/lib/auth/server";
import type { AuthUser } from "@/lib/auth/types";
import { bloqueioPorCobranca } from "@/lib/billing/gate-servidor";
import { env } from "@/lib/env";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

import { carregarConexaoOrg } from "./cliente-zona";
import type { SessaoSsoValidada } from "./sessao";
import { autenticarSessaoBff, lerTokenSessao, NO_STORE } from "./sessao-bff";
import { mapearPapelSso, type ScopeSso } from "./sso";

export { NO_STORE };

export const METODOS_MUTANTES = new Set(["POST", "PUT", "PATCH", "DELETE"]);

const TOKEN_CONSOLE_MIN = 8;
const TOKEN_CONSOLE_MAX = 512;

const HEADERS_TENANT = [
  "x-org",
  "x-organization-id",
  "x-organization",
  "x-company-uuid",
  "x-company-id",
  "x-tenant",
  "x-tenant-id",
] as const;

const PARAMS_TENANT = new Set([
  "organization_id",
  "organizationid",
  "org_id",
  "orgid",
  "company_uuid",
  "companyuuid",
  "company_id",
  "companyid",
  "tenant",
  "tenant_id",
  "filter",
  "filters",
  "with",
  "expand",
  "include",
  "fields",
  "sort",
  "morph",
  "debug",
  "api_credential",
  "access_token",
  "token",
]);

export type ResultadoAuthConsole =
  | { ok: true; sessao: SessaoSsoValidada; usuario: AuthUser; requestId: string }
  | { ok: false; response: NextResponse };

function normalizarOrigem(valor: string): string | null {
  try {
    const u = new URL(valor);
    if (u.protocol !== "http:" && u.protocol !== "https:") return null;
    return u.origin;
  } catch {
    return null;
  }
}

function origensPermitidas(req: NextRequest): Set<string> {
  const out = new Set<string>();
  out.add(req.nextUrl.origin);
  const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host");
  const protoRaw = req.headers.get("x-forwarded-proto") ?? req.nextUrl.protocol.replace(/:$/, "");
  const proto = protoRaw.split(",")[0]?.trim().toLowerCase();
  if (host && proto) {
    const daRequisicao = normalizarOrigem(`${proto}://${host.split(",")[0]?.trim()}`);
    if (daRequisicao) out.add(daRequisicao);
  }
  for (const item of (process.env.EXPEDICAO_CONSOLE_ORIGENS ?? "").split(",")) {
    const o = normalizarOrigem(item.trim());
    if (o) out.add(o);
  }
  return out;
}

function csrfConfigurado(): string {
  const proprio = (env.EXPEDICAO_BFF_CSRF_TOKEN ?? "").trim();
  if (proprio) return proprio;
  const alternativo = (process.env.EXPEDICAO_CONSOLE_CSRF_TOKEN ?? "").trim();
  if (alternativo) return alternativo;
  return (process.env.G2_CSRF_TOKEN ?? "").trim();
}

function iguaisSeguro(a: string, b: string): boolean {
  const ha = createHash("sha256").update(a, "utf8").digest();
  const hb = createHash("sha256").update(b, "utf8").digest();
  return timingSafeEqual(ha, hb);
}

export function csrfConsoleNegado(req: NextRequest, requestId: string): NextResponse | null {
  if (!METODOS_MUTANTES.has(req.method.toUpperCase())) return null;
  const origem = normalizarOrigem(req.headers.get("origin") ?? "");
  if (!origem) {
    return fail("csrf_origin_invalido", "Origem da requisição não permitida.", 403, {
      requestId,
      headers: NO_STORE,
    });
  }
  const origemExata = (env.EXPEDICAO_BFF_ORIGEM ?? "").trim();
  const origemOk = origemExata
    ? iguaisSeguro(origem, normalizarOrigem(origemExata) ?? origemExata)
    : origensPermitidas(req).has(origem);
  if (!origemOk) {
    return fail("csrf_origin_invalido", "Origem da requisição não permitida.", 403, {
      requestId,
      headers: NO_STORE,
    });
  }
  const esperado = csrfConfigurado();
  if (!esperado) {
    // Sem token anti-CSRF configurado: em PRODUÇÃO é 503 fail-closed (mesma
    // postura do console-sessao.ts do #1400). Fora de produção (dev/testes)
    // fica o gate same-origin da requisição + cookie SameSite=Strict.
    if (process.env.NODE_ENV === "production") {
      return fail("unavailable", "Proteção CSRF indisponível.", 503, {
        requestId,
        headers: NO_STORE,
      });
    }
    return null;
  }
  const recebido = (req.headers.get("x-csrf-token") ?? "").trim();
  if (!recebido || !iguaisSeguro(recebido, esperado)) {
    return fail("csrf_token_invalido", "Token anti-CSRF ausente ou inválido.", 403, {
      requestId,
      headers: NO_STORE,
    });
  }
  return null;
}

export function sessaoInvalidaConsole(requestId: string): NextResponse {
  return fail("unauthenticated", "Sessão inválida.", 401, {
    requestId,
    headers: NO_STORE,
  });
}

export function proibidoConsole(requestId: string, mensagem = "Permissão insuficiente."): NextResponse {
  return fail("forbidden_role", mensagem, 403, { requestId, headers: NO_STORE });
}

/**
 * Rejeita headers/parâmetros de tenant no request. `permitirQuery` é a
 * allowlist da rota (ex.: `busca`, `limit` no GET /orders).
 */
export function requestTentaTenant(
  req: NextRequest,
  permitirQuery: readonly string[] = [],
): "header" | "param_tenant" | "param_desconhecido" | null {
  for (const h of HEADERS_TENANT) {
    if (req.headers.get(h) !== null) return "header";
  }
  const permitidos = new Set(permitirQuery);
  for (const chave of req.nextUrl.searchParams.keys()) {
    const k = chave.toLowerCase();
    if (permitirQuery.includes(k)) continue;
    if (PARAMS_TENANT.has(k) || k.startsWith("filter[") || k.startsWith("filters[")) {
      return "param_tenant";
    }
    if (!permitidos.has(k)) return "param_desconhecido";
  }
  return null;
}

export function respostaTenantNoRequest(requestId: string): NextResponse {
  return fail("invalid_request", "Requisição inválida.", 400, {
    requestId,
    headers: NO_STORE,
  });
}

function tokenConsoleFormatoValido(token: string): boolean {
  return (
    token.length >= TOKEN_CONSOLE_MIN &&
    token.length <= TOKEN_CONSOLE_MAX &&
    !/[\s;,\u0000-\u001f]/.test(token)
  );
}

function hashTokenConsole(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

interface ConsoleSessaoRow {
  id: string;
  organization_id: string;
  user_id: string;
  expira_em: string;
  revogado_em: string | null;
}

interface ConsoleMembroRow {
  role: string;
  accepted_at: string | null;
  revoked_at: string | null;
}

interface ConsoleOrgRow {
  status: string | null;
}

/**
 * Sessão de console por cookie opaco `nexus_session` (contrato da migração
 * 0401). Devolve `null` quando não há cookie opaco utilizável (deixa o caminho
 * Supabase decidir); caso contrário devolve o veredito completo.
 */
async function autenticarCookieOpaco(
  req: NextRequest,
  opts: { requestId: string; escopo?: ScopeSso },
): Promise<ResultadoAuthConsole | null> {
  const { requestId, escopo } = opts;
  const nomeCookie = (process.env.G2_COOKIE_SESSAO ?? "").trim() || "nexus_session";
  const token = req.cookies.get(nomeCookie)?.value ?? "";
  if (!token || !tokenConsoleFormatoValido(token)) return null;

  const admin = createAdminClient();
  const { data: sessaoData, error: erroSessao } = await admin
    .from("expedicao_console_sessoes")
    .select("id, organization_id, user_id, expira_em, revogado_em")
    .eq("token_hash", hashTokenConsole(token))
    .maybeSingle();
  if (erroSessao) {
    // Tabela ainda ausente (0401 não aplicada) → deixa o caminho Supabase.
    if (erroSessao.code === "42P01" || erroSessao.code === "PGRST205") return null;
    return {
      ok: false,
      response: fail("unavailable", "Sessão indisponível.", 503, {
        requestId,
        headers: NO_STORE,
      }),
    };
  }
  const row = sessaoData as ConsoleSessaoRow | null;
  if (!row || row.revogado_em !== null || new Date(row.expira_em).getTime() <= Date.now()) {
    return null;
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
        headers: NO_STORE,
      }),
    };
  }
  const membro = membroData as ConsoleMembroRow | null;
  if (!membro || !membro.accepted_at || membro.revoked_at !== null) {
    return { ok: false, response: sessaoInvalidaConsole(requestId) };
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
        headers: NO_STORE,
      }),
    };
  }
  const org = orgData as ConsoleOrgRow | null;
  if (!org) return { ok: false, response: sessaoInvalidaConsole(requestId) };
  if (org.status === "suspended" || org.status === "suspenso") {
    return {
      ok: false,
      response: fail("tenant_suspended", "Organização suspensa.", 403, {
        requestId,
        headers: NO_STORE,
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
        { requestId, headers: NO_STORE },
      ),
    };
  }

  const mapeado = mapearPapelSso(membro.role);
  if (!mapeado) return { ok: false, response: proibidoConsole(requestId) };
  if (escopo && !mapeado.scope.includes(escopo)) {
    await audit({
      action: "expedicao.bff_acesso_negado",
      actorUserId: row.user_id,
      organizationId: row.organization_id,
      requestId,
      metadata: { motivo: "escopo_insuficiente", escopo_requerido: escopo, papel: mapeado.papel },
    });
    return { ok: false, response: proibidoConsole(requestId) };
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
        headers: NO_STORE,
      }),
    };
  }

  return {
    ok: true,
    requestId,
    usuario: { id: row.user_id } as unknown as AuthUser,
    sessao: {
      id: row.id,
      organizationId: row.organization_id,
      userId: row.user_id,
      papel: mapeado.papel,
      companyUuid,
      scope: mapeado.scope,
      expiraEm: row.expira_em,
      jti: randomUUID(),
      efemera: true,
    },
  };
}

/**
 * Autentica a sessão de console e devolve a sessão SSO efêmera com o escopo
 * da rota. Aplica Origin/CSRF, MFA (só no caminho Supabase), suspensão,
 * cobrança, conexão ativa e escopo.
 */
export async function autenticarConsole(
  req: NextRequest,
  opts: { requestId: string; escopo?: ScopeSso; permitirQuery?: readonly string[] },
): Promise<ResultadoAuthConsole> {
  const { requestId, escopo } = opts;

  const csrf = csrfConsoleNegado(req, requestId);
  if (csrf) return { ok: false, response: csrf };

  const tentativa = requestTentaTenant(req, opts.permitirQuery ?? []);
  if (tentativa) {
    await audit({
      action: "expedicao.bff_acesso_negado",
      requestId,
      metadata: { motivo: `tenant_no_request:${tentativa}` },
    });
    return { ok: false, response: respostaTenantNoRequest(requestId) };
  }

  const opaco = await autenticarCookieOpaco(req, { requestId, escopo });
  if (opaco) return opaco;

  const usuario = await loadAuthUser();
  if (!usuario) {
    // Bearer apresentado em rota de console (api_key/driver/exs_) → 403;
    // anônimo de verdade → 401.
    const bearer = req.headers.get("authorization")?.trim() ?? "";
    if (bearer.length > 0) {
      return { ok: false, response: proibidoConsole(requestId) };
    }
    return { ok: false, response: sessaoInvalidaConsole(requestId) };
  }

  if (await mfaEmDivida()) {
    return {
      ok: false,
      response: fail("mfa_required", "Verificação em duas etapas obrigatória.", 403, {
        requestId,
        headers: NO_STORE,
      }),
    };
  }

  const org = await resolveActiveOrg(usuario);
  if (!org) {
    return {
      ok: false,
      response: fail("forbidden_tenant", "Sem organização ativa.", 403, {
        requestId,
        headers: NO_STORE,
      }),
    };
  }

  const vinculo = usuario.organizations.find((o) => o.organization_id === org.orgId);
  const estado = vinculo?.status ?? null;
  if (estado === "suspended" || estado === "canceled" || estado === "cancelled") {
    await audit({
      action: "expedicao.bff_acesso_negado",
      actorUserId: usuario.id,
      organizationId: org.orgId,
      requestId,
      metadata: { motivo: "tenant_suspenso" },
    });
    return {
      ok: false,
      response: fail("tenant_suspended", "Assinatura ou conta suspensa.", 403, {
        requestId,
        headers: NO_STORE,
      }),
    };
  }

  // Papel efetivo do banco (mesma fonte do requireRole); fallback para o
  // snapshot da membership se a RPC não devolver string.
  let papelNexus: string | null = org.role;
  try {
    const supabase = await createClient();
    const { data } = await supabase.rpc("fn_user_role_in_org", { p_org: org.orgId });
    if (typeof data === "string" && data.length > 0) papelNexus = data;
  } catch {
    // mantém o papel da membership
  }
  const mapeado = papelNexus ? mapearPapelSso(papelNexus) : null;
  if (!mapeado) {
    return { ok: false, response: proibidoConsole(requestId) };
  }

  if (await bloqueioPorCobranca(org.orgId, req.nextUrl.pathname)) {
    return {
      ok: false,
      response: fail(
        "tenant_suspended",
        "Assinatura vencida. Regularize o pagamento para voltar a usar o sistema.",
        403,
        { requestId, headers: NO_STORE },
      ),
    };
  }

  let companyUuid: string;
  try {
    const conexao = await carregarConexaoOrg(org.orgId);
    companyUuid = conexao.companyUuid;
  } catch {
    await audit({
      action: "expedicao.bff_acesso_negado",
      actorUserId: usuario.id,
      organizationId: org.orgId,
      requestId,
      metadata: { motivo: "conexao_expedicao_inativa" },
    });
    return {
      ok: false,
      response: fail("tenant_suspended", "Expedição indisponível para esta organização.", 403, {
        requestId,
        headers: NO_STORE,
      }),
    };
  }

  if (escopo && !mapeado.scope.includes(escopo)) {
    await audit({
      action: "expedicao.bff_acesso_negado",
      actorUserId: usuario.id,
      organizationId: org.orgId,
      requestId,
      metadata: { motivo: "escopo_insuficiente", escopo_requerido: escopo, papel: mapeado.papel },
    });
    return { ok: false, response: proibidoConsole(requestId) };
  }

  const sessao: SessaoSsoValidada = {
    id: randomUUID(),
    organizationId: org.orgId,
    userId: usuario.id,
    papel: mapeado.papel,
    companyUuid,
    scope: mapeado.scope,
    expiraEm: new Date(Date.now() + 5 * 60_000).toISOString(),
    jti: randomUUID(),
    efemera: true,
  };
  return { ok: true, sessao, usuario, requestId };
}

/**
 * Rotas de relatórios aceitam tanto a sessão de console (cookie opaco ou
 * Supabase) quanto a sessão de serviço `exs_` (Bearer), revalidada por
 * `autenticarSessaoBff`.
 */
export async function autenticarConsoleOuServico(
  req: NextRequest,
  opts: { requestId: string; escopo?: ScopeSso },
): Promise<ResultadoAuthConsole> {
  const bearer = req.headers.get("authorization")?.trim() ?? "";
  if (bearer.length > 0) {
    const token = lerTokenSessao(req);
    if (token) {
      const bff = await autenticarSessaoBff(req, { requestId: opts.requestId, escopo: opts.escopo });
      if (!bff.ok) return { ok: false, response: bff.response };
      return {
        ok: true,
        sessao: bff.sessao,
        usuario: null as unknown as AuthUser,
        requestId: opts.requestId,
      };
    }
    // Bearer que não é sessão `exs_` (api_key/driver/forjado): 403.
    return { ok: false, response: proibidoConsole(opts.requestId) };
  }
  return autenticarConsole(req, opts);
}

/** Erro padrão 503 de zona indisponível/token não emitido. */
export function indisponivel(requestId: string, mensagem: string): NextResponse {
  return fail("unavailable", mensagem, 503, { requestId, headers: NO_STORE });
}
