/**
 * Consumidor BFF da sessão SSO da Expedição (P1, A-03a/ADV-AUTH-03/07).
 *
 * O BFF só aceita o token opaco `exs_` por `Authorization: Bearer` de
 * servidor-a-servidor (nunca query/cookie/body), revalida a cada requisição
 * com `validarSessaoSso` (papel/membership/company ao vivo) e nega sem escopo
 * fechado. Organização/company NUNCA vêm do request: headers ou query com
 * `organization_id`/`company_uuid`/`X-Org` e parâmetros livres (`with`,
 * `filters`, `sort`, `morph`, `debug` etc.) são rejeitados antes de qualquer
 * efeito. Respostas autenticadas saem com `Cache-Control: no-store`.
 */
import { createHash } from "node:crypto";
import type { NextRequest, NextResponse } from "next/server";

import { fail } from "@/lib/api/wrappers";
import { authRateLimited } from "@/lib/auth/rate-limit";
import { bloqueioPorCobranca } from "@/lib/billing/gate-servidor";
import { audit } from "@/lib/audit";

import { type ScopeSso } from "./sso";
import { validarSessaoSso, type SessaoSsoValidada } from "./sessao";

export const NO_STORE = { "Cache-Control": "no-store" } as const;

const TOKEN_BEARER_RE = /^Bearer\s+(exs_[A-Za-z0-9_-]{40,})$/;

const HEADERS_TENANT_PROIBIDOS = [
  "x-org",
  "x-organization-id",
  "x-organization",
  "x-company-uuid",
  "x-company-id",
  "x-tenant",
  "x-tenant-id",
] as const;

const PARAMS_PROIBIDOS = [
  "organization_id",
  "organizationId",
  "org_id",
  "orgId",
  "company_uuid",
  "companyUuid",
  "company_id",
  "companyId",
  "tenant",
  "tenant_id",
  "with",
  "expand",
  "include",
  "fields",
  "filters",
  "sort",
  "morph",
  "debug",
  "api_credential",
  "access_token",
  "token",
] as const;

export class TenantNoRequestError extends Error {
  constructor() {
    super("Requisição inválida.");
    this.name = "TenantNoRequestError";
  }
}

function hashCurto(valor: string): string {
  return createHash("sha256").update(valor, "utf8").digest("hex").slice(0, 24);
}

export function lerTokenSessao(req: Pick<NextRequest, "headers">): string | null {
  const bruto = req.headers.get("authorization")?.trim() ?? "";
  const m = TOKEN_BEARER_RE.exec(bruto);
  return m ? m[1]! : null;
}

/**
 * Lança `TenantNoRequestError` se o request tentar mandar tenant por header,
 * ou se a query tiver parâmetro proibido ou fora da allowlist da rota.
 */
export function validarRequestSemTenant(
  req: NextRequest,
  permitirQuery: readonly string[] = [],
): void {
  for (const header of HEADERS_TENANT_PROIBIDOS) {
    if (req.headers.get(header) !== null) throw new TenantNoRequestError();
  }
  const permitidos = new Set(permitirQuery);
  for (const chave of req.nextUrl.searchParams.keys()) {
    if ((PARAMS_PROIBIDOS as readonly string[]).includes(chave)) {
      throw new TenantNoRequestError();
    }
    if (!permitidos.has(chave)) throw new TenantNoRequestError();
  }
}

export function residenciaNegada(requestId: string, message = "Requisição inválida."): NextResponse {
  return fail("invalid_request", message, 400, { requestId, headers: NO_STORE });
}

export function sessaoInvalida(requestId: string): NextResponse {
  return fail("unauthenticated", "Sessão inválida.", 401, {
    requestId,
    headers: NO_STORE,
  });
}

export type ResultadoAuthBff =
  | { ok: true; sessao: SessaoSsoValidada; requestId: string }
  | { ok: false; response: NextResponse };

/**
 * Autentica a requisição do BFF: rejeita tenant no request, limita abuso por
 * hash do header (inválido) e por org/sub (válido), valida `exs_` ao vivo e
 * exige o escopo fechado quando informado.
 */
export async function autenticarSessaoBff(
  req: NextRequest,
  opts: { requestId: string; escopo?: ScopeSso; permitirQuery?: readonly string[] },
): Promise<ResultadoAuthBff> {
  const { requestId, escopo } = opts;
  try {
    validarRequestSemTenant(req, opts.permitirQuery ?? []);
  } catch (erro) {
    if (!(erro instanceof TenantNoRequestError)) throw erro;
    await audit({
      action: "expedicao.bff_acesso_negado",
      requestId,
      metadata: { motivo: "tenant_no_request" },
    });
    return { ok: false, response: residenciaNegada(requestId) };
  }

  const header = req.headers.get("authorization")?.trim() ?? "";
  const token = lerTokenSessao(req);
  if (!token) {
    const bloqueado = await authRateLimited(
      "expedicao_bff_invalid",
      `hdr:${hashCurto(header || "ausente")}`,
      { ip: 120, id: 120, windowSec: 60 },
    );
    if (bloqueado) {
      return {
        ok: false,
        response: fail("rate_limited", "Muitas requisições.", 429, {
          requestId,
          headers: { ...NO_STORE, "Retry-After": "60" },
        }),
      };
    }
    await audit({
      action: "expedicao.bff_sessao_invalida",
      requestId,
      metadata: { motivo: "token_ausente_ou_malformado" },
    });
    return { ok: false, response: sessaoInvalida(requestId) };
  }

  const sessao = await validarSessaoSso(token);
  if (!sessao) {
    const bloqueado = await authRateLimited(
      "expedicao_bff_invalid",
      `hdr:${hashCurto(header)}`,
      { ip: 120, id: 120, windowSec: 60 },
    );
    if (bloqueado) {
      return {
        ok: false,
        response: fail("rate_limited", "Muitas requisições.", 429, {
          requestId,
          headers: { ...NO_STORE, "Retry-After": "60" },
        }),
      };
    }
    await audit({
      action: "expedicao.bff_sessao_invalida",
      requestId,
      metadata: { motivo: "sessao_invalida_revogada_ou_expirada" },
    });
    return { ok: false, response: sessaoInvalida(requestId) };
  }

  const bloqueado = await authRateLimited(
    "expedicao_bff",
    `org:${sessao.organizationId}:sub:${sessao.userId}`,
    { ip: 600, id: 300, windowSec: 60 },
  );
  if (bloqueado) {
    return {
      ok: false,
      response: fail("rate_limited", "Muitas requisições.", 429, {
        requestId,
        headers: { ...NO_STORE, "Retry-After": "60" },
      }),
    };
  }

  if (await bloqueioPorCobranca(sessao.organizationId, req.nextUrl.pathname)) {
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

  if (escopo && !sessao.scope.includes(escopo)) {
    await audit({
      action: "expedicao.bff_acesso_negado",
      organizationId: sessao.organizationId,
      actorUserId: sessao.userId,
      requestId,
      metadata: { motivo: "escopo_insuficiente", escopo_requerido: escopo, papel: sessao.papel },
    });
    return {
      ok: false,
      response: fail("forbidden_role", "Permissão insuficiente.", 403, {
        requestId,
        headers: NO_STORE,
      }),
    };
  }

  return { ok: true, sessao, requestId };
}

/** Resposta 404 uniforme (recurso inexistente ou de outra org/company). */
export function naoEncontrado(requestId: string): NextResponse {
  return fail("not_found", "Recurso não encontrado.", 404, {
    requestId,
    headers: NO_STORE,
  });
}
