/**
 * Autenticação das rotas `/api/v1/expedicao/**` (console BFF, G2 P2+).
 *
 * A UI do console fala com o Nexus usando o cookie de sessão Supabase já
 * existente (`loadAuthUser` → `getUser()`). Aqui a sessão de console é
 * convertida numa `SessaoSsoValidada` EFÊMERA (não persiste em
 * `expedicao_sso_sessoes`) com o papel/escopo mapeados pela MESMA tabela do SSO
 * (`mapearPapelSso`) e a company vinda SÓ de `expedicao_conexoes`.
 *
 * Regras de borda:
 *  - mutação com cookie exige `Origin` igual ao origin da própria requisição
 *    (ou de `EXPEDICAO_CONSOLE_ORIGENS`) e, quando
 *    `EXPEDICAO_CONSOLE_CSRF_TOKEN`/`G2_CSRF_TOKEN` está configurado no servidor,
 *    `X-CSRF-Token` idêntico (comparação em tempo constante). Origin ausente ou
 *    hostil → 403, sem tocar em nada;
 *  - sessão de console ausente com `Authorization` Bearer (api_key/driver/exs_
 *    apresentados por engano) → 403 (não 401): rota de console não é API de
 *    token; sem credencial nenhuma → 401;
 *  - org suspensa/cancelada, cobrança bloqueada ou conexão da Expedição inativa
 *    → 403 `tenant_suspended` (fail-closed);
 *  - organização e company NUNCA vêm de header/query/body; headers de tenant e
 *    parâmetros proibidos são recusados com 400 antes de qualquer efeito;
 *  - toda resposta autenticada sai com `Cache-Control: no-store`.
 */
import { randomUUID, timingSafeEqual } from "node:crypto";

import type { NextRequest, NextResponse } from "next/server";

import { fail } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { loadAuthUser, mfaEmDivida, resolveActiveOrg } from "@/lib/auth/server";
import type { AuthUser } from "@/lib/auth/types";
import { bloqueioPorCobranca } from "@/lib/billing/gate-servidor";
import { createClient } from "@/lib/supabase/server";

import { carregarConexaoOrg } from "./cliente-zona";
import type { SessaoSsoValidada } from "./sessao";
import { autenticarSessaoBff, lerTokenSessao, NO_STORE } from "./sessao-bff";
import { mapearPapelSso, type ScopeSso } from "./sso";

export { NO_STORE };

export const METODOS_MUTANTES = new Set(["POST", "PUT", "PATCH", "DELETE"]);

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
  const extras = (process.env.EXPEDICAO_CONSOLE_ORIGENS ?? "").split(",");
  for (const item of extras) {
    const o = normalizarOrigem(item.trim());
    if (o) out.add(o);
  }
  return out;
}

function csrfConfigurado(): string {
  const proprio = (process.env.EXPEDICAO_CONSOLE_CSRF_TOKEN ?? "").trim();
  if (proprio) return proprio;
  return (process.env.G2_CSRF_TOKEN ?? "").trim();
}

function iguaisSeguro(a: string, b: string): boolean {
  const ba = Buffer.from(a, "utf8");
  const bb = Buffer.from(b, "utf8");
  if (ba.length !== bb.length) return false;
  return timingSafeEqual(ba, bb);
}

export function csrfConsoleNegado(req: NextRequest, requestId: string): NextResponse | null {
  if (!METODOS_MUTANTES.has(req.method.toUpperCase())) return null;
  const origem = normalizarOrigem(req.headers.get("origin") ?? "");
  if (!origem || !origensPermitidas(req).has(origem)) {
    return fail("csrf_origin_invalido", "Origem da requisição não permitida.", 403, {
      requestId,
      headers: NO_STORE,
    });
  }
  const esperado = csrfConfigurado();
  if (esperado) {
    const recebido = (req.headers.get("x-csrf-token") ?? "").trim();
    if (!recebido || !iguaisSeguro(recebido, esperado)) {
      return fail("csrf_token_invalido", "Token anti-CSRF ausente ou inválido.", 403, {
        requestId,
        headers: NO_STORE,
      });
    }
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

/**
 * Autentica a sessão de console (cookie Supabase) e devolve a sessão SSO
 * efêmera com o escopo da rota. Aplica Origin/CSRF, MFA, suspensão, cobrança,
 * conexão ativa e escopo.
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
 * Rotas de relatórios aceitam tanto a sessão de console (cookie) quanto a
 * sessão de serviço `exs_` (Bearer), revalidada por `autenticarSessaoBff`.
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
      // Sessão de serviço não tem cookie/usuário de console: o restante do
      // código só precisa da sessão (org/company/papel/scope).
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

