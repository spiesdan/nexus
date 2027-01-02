/* eslint-disable @typescript-eslint/no-explicit-any -- fake em memória do Supabase (teste) */
import { createHmac } from "node:crypto";
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * P3.1a — sessão de console Nexus→BFF (A1 MFA/fingerprint, A2 CSRF por sessão
 * + Origin exato, A4 logout idempotente, A8 contexto mínimo).
 */
const ORIGEM = "https://bff.staging.invalid";
const CSRF_SECRET = "segredo-csrf-console-sintetico-1234567890";
const ORG_A = "0a000000-0000-4000-8000-000000000001";
const ORG_B = "0b000000-0000-4000-8000-000000000002";
const COMPANY_A = "aa000000-0000-4000-8000-0000000000aa";
const USER_A = "e0000000-0000-4000-8000-0000000000a1";
const TOKEN_A = "A".repeat(43);
const TOKEN_B = "B".repeat(43);

const estado = vi.hoisted(() => ({
  tables: {} as Record<string, Array<Record<string, unknown>>>,
  erros: {} as Record<string, { message?: string } | undefined>,
  env: {
    EXPEDICAO_BFF_ORIGEM: "https://bff.staging.invalid",
    EXPEDICAO_BFF_CSRF_TOKEN: "csrf-legado-sintetico-123456",
    EXPEDICAO_CONSOLE_CSRF_SECRET: "segredo-csrf-console-sintetico-1234567890",
    EXPEDICAO_CONSOLE_EMBER_ENABLED: "true",
    EXPEDICAO_CONSOLE_EMBER_ORGS: "",
  },
  queries: [] as string[],
  selects: [] as Array<{ table: string; cols: string }>,
  authUser: null as null | Record<string, unknown>,
  orgRole: "manager" as string,
  semOrg: false,
  mfaDivida: false,
  cobrancaBloqueada: false,
  conexaoErro: false,
  rateLimited: false,
  fatores: [] as Array<Record<string, unknown>>,
  audits: [] as Array<Record<string, unknown>>,
}));

vi.mock("@/lib/env", () => ({ env: estado.env }));
vi.mock("@/lib/audit", () => ({
  audit: async (e: Record<string, unknown>) => {
    estado.audits.push(e);
  },
}));
vi.mock("@/lib/auth/server", () => ({
  loadAuthUser: async () => estado.authUser,
  mfaEmDivida: async () => estado.mfaDivida,
  resolveActiveOrg: async () =>
    estado.authUser && !estado.semOrg
      ? { orgId: ORG_A, name: "Org Sintética A", role: estado.orgRole }
      : null,
}));
vi.mock("@/lib/auth/rate-limit", () => ({
  authRateLimited: async () => estado.rateLimited,
}));
vi.mock("@/lib/billing/gate-servidor", () => ({
  bloqueioPorCobranca: async () => estado.cobrancaBloqueada,
}));
vi.mock("@/lib/expedicao-bff/cliente-zona", () => ({
  ClienteZonaIndisponivelError: class extends Error {},
  ClienteZonaRespostaInvalidaError: class extends Error {},
  carregarConexaoOrg: async (organizationId: string) => {
    if (estado.conexaoErro) throw new Error("sem conexao");
    return { organizationId, companyUuid: COMPANY_A, origemUrl: null, credencial: null };
  },
}));
vi.mock("@/lib/branding/instalacao", () => ({ marcaDaInstalacao: async () => null }));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: (): any => {
    const linhas = (t: string): any[] => {
      estado.tables[t] ??= [];
      return estado.tables[t]!;
    };
    const passa = (row: any, filtros: any[]): boolean =>
      filtros.every((f) => {
        const valor = row[f.col];
        return f.tipo === "is" && f.val === null ? valor == null : valor === f.val;
      });
    const executar = (q: any, single: boolean): any => {
      if (q.erro) return { data: null, error: q.erro };
      const erro = estado.erros[q.table];
      if (erro) return { data: null, error: erro };
      const rows = linhas(q.table);
      if (q.op === "select") {
        let out = rows.filter((r) => passa(r, q.filtros));
        if (q.limite !== null) out = out.slice(0, q.limite);
        return { data: single ? (out[0] ?? null) : out, error: null };
      }
      if (q.op === "insert") {
        const row = { ...(q.payload ?? {}) };
        rows.push(row);
        return { data: row, error: null };
      }
      for (const row of rows) {
        if (passa(row, q.filtros)) Object.assign(row, q.payload ?? {});
      }
      return { data: null, error: null };
    };
    const from = (table: string): any => {
      estado.queries.push(table);
      const q: any = { table, op: "select", payload: null, filtros: [], limite: null, erro: null };
      const builder: any = {
        select: (cols: string) => {
          q.cols = String(cols ?? "");
          estado.selects.push({ table, cols: q.cols });
          // Como o PostgREST real: `organizations` não tem coluna `name` (o
          // schema tem `display_name`/`legal_name`); pedir `name` é erro 42703.
          const colunas = q.cols.split(",").map((c: string) => c.trim());
          if (table === "organizations" && colunas.includes("name")) {
            q.erro = { message: "column organizations.name does not exist", code: "42703" };
          }
          return builder;
        },
        insert: (row: any) => {
          q.op = "insert";
          q.payload = row;
          return builder;
        },
        update: (patch: any) => {
          q.op = "update";
          q.payload = patch;
          return builder;
        },
        eq: (col: string, val: any) => {
          q.filtros.push({ tipo: "eq", col, val });
          return builder;
        },
        is: (col: string, val: any) => {
          q.filtros.push({ tipo: "is", col, val });
          return builder;
        },
        limit: (n: number) => {
          q.limite = n;
          return builder;
        },
        maybeSingle: async () => executar(q, true),
        then: (resolve: any, reject?: any) => Promise.resolve(executar(q, false)).then(resolve, reject),
      };
      return builder;
    };
    return {
      from,
      auth: {
        admin: {
          getUserById: async (id: string) => ({
            data: { user: { id, user_metadata: { full_name: "Usuário Sintético" } } },
            error: null,
          }),
          mfa: {
            listFactors: async () => ({ data: { factors: estado.fatores }, error: null }),
          },
        },
      },
    };
  },
}));

import { GET as contextGet } from "@/app/api/v1/expedicao/console/context/route";
import { POST as bootstrapPost } from "@/app/api/v1/expedicao/console/bootstrap/route";
import { POST as logoutPost } from "@/app/api/v1/expedicao/console/logout/route";
import { fingerprintMfa } from "@/lib/expedicao-bff/console-mfa";
import { hashTokenSessao } from "@/lib/expedicao-bff/console-p3";

function req(
  path: string,
  opts: { method?: string; headers?: Record<string, string>; body?: unknown } = {},
): NextRequest {
  const headers: Record<string, string> = { ...(opts.headers ?? {}) };
  let body: string | undefined;
  if (opts.body !== undefined) {
    headers["content-type"] = "application/json";
    body = JSON.stringify(opts.body);
  }
  return new NextRequest(`https://bff.staging.invalid${path}`, {
    method: opts.method ?? "GET",
    headers,
    body,
  });
}

function csrfSessao(token: string): string {
  return createHmac("sha256", CSRF_SECRET).update(`nexus-console-csrf:${token}`, "utf8").digest("base64url");
}

function usuarioAuth(): Record<string, unknown> {
  return {
    id: USER_A,
    email: "sintetico-a@example.invalid",
    is_platform_admin: false,
    organizations: [
      {
        organization_id: ORG_A,
        organization_name: "Org Sintética A",
        role: "manager",
        status: "active",
        suspended_reason: null,
      },
    ],
  };
}

function seedSessao(token: string, mfaHash: string | null, extra: Record<string, unknown> = {}): void {
  const orgs = (estado.tables.organizations ??= []);
  if (!orgs.some((o) => o.id === ORG_A)) {
    orgs.push({
      id: ORG_A,
      status: "active",
      display_name: "Org Sintética A",
      legal_name: "Org Sintética A LTDA",
      settings: null,
    });
  }
  const membros = (estado.tables.user_organizations ??= []);
  if (!membros.some((m) => m.organization_id === ORG_A && m.user_id === USER_A)) {
    membros.push({
      organization_id: ORG_A,
      user_id: USER_A,
      role: "manager",
      accepted_at: "2026-01-01T00:00:00.000Z",
      revoked_at: null,
    });
  }
  (estado.tables.expedicao_console_sessoes ??= []).push({
    id: `cs-${token.slice(0, 2)}`,
    organization_id: ORG_A,
    user_id: USER_A,
    token_hash: hashTokenSessao(token),
    expira_em: "2099-01-01T00:00:00.000Z",
    revogado_em: null,
    mfa_hash: mfaHash,
    ...extra,
  });
}

beforeEach(() => {
  estado.tables = {};
  estado.erros = {};
  estado.queries = [];
  estado.selects = [];
  estado.env.EXPEDICAO_BFF_ORIGEM = ORIGEM;
  estado.env.EXPEDICAO_CONSOLE_CSRF_SECRET = CSRF_SECRET;
  estado.env.EXPEDICAO_CONSOLE_EMBER_ENABLED = "true";
  estado.env.EXPEDICAO_CONSOLE_EMBER_ORGS = ORG_A;
  estado.authUser = usuarioAuth();
  estado.orgRole = "manager";
  estado.semOrg = false;
  estado.mfaDivida = false;
  estado.cobrancaBloqueada = false;
  estado.conexaoErro = false;
  estado.rateLimited = false;
  estado.fatores = [];
  estado.audits = [];
});

describe("P3.1a bootstrap", () => {
  it("Origin obrigatório (503 sem env, 403 hostil) e tenant no request → 400", async () => {
    estado.env.EXPEDICAO_BFF_ORIGEM = "";
    expect((await bootstrapPost(req("/api/v1/expedicao/console/bootstrap", { method: "POST", headers: { origin: ORIGEM } }))).status).toBe(503);
    estado.env.EXPEDICAO_BFF_ORIGEM = ORIGEM;
    expect((await bootstrapPost(req("/api/v1/expedicao/console/bootstrap", { method: "POST", headers: { origin: "https://hostil.invalid" } }))).status).toBe(403);
    const tenant = await bootstrapPost(
      req("/api/v1/expedicao/console/bootstrap", { method: "POST", headers: { origin: ORIGEM, "x-org": ORG_A } }),
    );
    expect(tenant.status).toBe(400);
  });

  it("MFA pendente/em dívida → 403 sem criar linha", async () => {
    estado.mfaDivida = true;
    const r1 = await bootstrapPost(req("/api/v1/expedicao/console/bootstrap", { method: "POST", headers: { origin: ORIGEM } }));
    expect(r1.status).toBe(403);
    estado.mfaDivida = false;
    estado.fatores = [{ id: "f-pend", factor_type: "totp", status: "unverified", created_at: "2026-12-30T00:00:00Z" }];
    const r2 = await bootstrapPost(req("/api/v1/expedicao/console/bootstrap", { method: "POST", headers: { origin: ORIGEM } }));
    expect(r2.status).toBe(403);
    expect(estado.tables.expedicao_console_sessoes ?? []).toHaveLength(0);
  });

  it("sucesso cria cookie HttpOnly/Secure/SameSite=Strict com hash e contexto mínimo sem tenant/token", async () => {
    const res = await bootstrapPost(
      req("/api/v1/expedicao/console/bootstrap", { method: "POST", headers: { origin: ORIGEM } }),
    );
    expect(res.status).toBe(200);
    const setCookie = res.headers.get("set-cookie") ?? "";
    expect(setCookie).toContain("nexus_session=");
    expect(setCookie).toContain("HttpOnly");
    expect(setCookie).toContain("Secure");
    expect(setCookie.toLowerCase()).toContain("samesite=strict");
    expect(setCookie).toContain("Path=/");
    expect(setCookie).toContain("Max-Age=1200");
    expect(setCookie).not.toContain("Domain=");
    const token = /nexus_session=([^;]+)/.exec(setCookie)?.[1] ?? "";
    expect(token.length).toBeGreaterThanOrEqual(43);
    const linhas = estado.tables.expedicao_console_sessoes ?? [];
    expect(linhas).toHaveLength(1);
    expect(linhas[0]!.token_hash).toBe(hashTokenSessao(token));
    expect(linhas[0]!.token_hash).not.toBe(token);
    expect(linhas[0]!.mfa_hash).toBe(fingerprintMfa([]));
    const texto = await res.text();
    expect(texto).not.toContain(ORG_A);
    expect(texto).not.toContain(COMPANY_A);
    expect(texto).not.toContain(token);
    expect(texto).not.toContain("session_id");
    const body = JSON.parse(texto) as { data: Record<string, any> };
    expect(body.data.usuario).toEqual({ id: USER_A, nome: "Usuário Sintético" });
    expect(body.data.papel).toBe("manager");
    expect(body.data.locale).toBe("pt-BR");
    expect(body.data.csrf_token).toBe(csrfSessao(token));
    expect(body.data.organizacao.id_publico).not.toBe(ORG_A);
    expect(body.data).not.toHaveProperty("session_id");
    expect(body.data).not.toHaveProperty("company_uuid");
  });
});

describe("P3.1a context/CSRF por sessão e MFA ao vivo", () => {
  it("sem cookie → 401; sessão válida devolve contexto mínimo com CSRF e no-store", async () => {
    seedSessao(TOKEN_A, fingerprintMfa([]));
    expect((await contextGet(req("/api/v1/expedicao/console/context"))).status).toBe(401);
    const res = await contextGet(
      req("/api/v1/expedicao/console/context", { headers: { cookie: `nexus_session=${TOKEN_A}` } }),
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const texto = await res.text();
    expect(texto).not.toContain(ORG_A);
    expect(texto).not.toContain(COMPANY_A);
    expect(texto).not.toContain("session_id");
    const body = JSON.parse(texto) as { data: Record<string, any> };
    expect(body.data.csrf_token).toBe(csrfSessao(TOKEN_A));
  });

  it("MFA removido/alterado depois do bootstrap invalida a sessão (401) e revoga a linha", async () => {
    seedSessao(TOKEN_A, fingerprintMfa([]));
    estado.fatores = [{ id: "f-novo", factor_type: "totp", status: "verified", created_at: "2026-12-30T00:00:00Z" }];
    const res = await contextGet(
      req("/api/v1/expedicao/console/context", { headers: { cookie: `nexus_session=${TOKEN_A}` } }),
    );
    expect(res.status).toBe(401);
    const row = (estado.tables.expedicao_console_sessoes ?? [])[0]!;
    expect(row.revogado_em).toBeTruthy();
    expect(row.revogado_motivo).toBe("mfa_alterado");
    expect(await res.text()).not.toContain(ORG_A);
  });

  it("sessão expirada/revogada/desconhecida → 401 uniforme", async () => {
    seedSessao(TOKEN_A, fingerprintMfa([]), { expira_em: "2000-01-01T00:00:00.000Z" });
    const exp = await contextGet(
      req("/api/v1/expedicao/console/context", { headers: { cookie: `nexus_session=${TOKEN_A}` } }),
    );
    expect(exp.status).toBe(401);
    seedSessao(TOKEN_B, fingerprintMfa([]), { revogado_em: "2026-01-01T00:00:00Z" });
    const rev = await contextGet(
      req("/api/v1/expedicao/console/context", { headers: { cookie: `nexus_session=${TOKEN_B}` } }),
    );
    expect(rev.status).toBe(401);
  });

  it("logout exige Origin + CSRF da própria sessão e não revoga em rejeição", async () => {
    seedSessao(TOKEN_A, fingerprintMfa([]));
    seedSessao(TOKEN_B, fingerprintMfa([]));
    const sem = await logoutPost(
      req("/api/v1/expedicao/console/logout", {
        method: "POST",
        headers: { origin: ORIGEM, cookie: `nexus_session=${TOKEN_A}` },
      }),
    );
    expect(sem.status).toBe(403);
    expect((estado.tables.expedicao_console_sessoes ?? [])[0]!.revogado_em).toBeNull();
    const csrfOutra = await logoutPost(
      req("/api/v1/expedicao/console/logout", {
        method: "POST",
        headers: {
          origin: ORIGEM,
          cookie: `nexus_session=${TOKEN_A}`,
          "x-csrf-token": csrfSessao(TOKEN_B),
        },
      }),
    );
    expect(csrfOutra.status).toBe(403);
    expect((estado.tables.expedicao_console_sessoes ?? [])[0]!.revogado_em).toBeNull();
    const okLogout = await logoutPost(
      req("/api/v1/expedicao/console/logout", {
        method: "POST",
        headers: {
          origin: ORIGEM,
          cookie: `nexus_session=${TOKEN_A}`,
          "x-csrf-token": csrfSessao(TOKEN_A),
        },
      }),
    );
    expect(okLogout.status).toBe(200);
    expect((estado.tables.expedicao_console_sessoes ?? [])[0]!.revogado_em).toBeTruthy();
    expect(okLogout.headers.get("set-cookie") ?? "").toContain("Max-Age=0");
    const idem = await logoutPost(
      req("/api/v1/expedicao/console/logout", { method: "POST", headers: { origin: ORIGEM } }),
    );
    expect(idem.status).toBe(200);
  });

  it("contexto não expõe organização/company nem e-mail e nunca usa cache", async () => {
    seedSessao(TOKEN_A, fingerprintMfa([]));
    const res = await contextGet(
      req("/api/v1/expedicao/console/context", { headers: { cookie: `nexus_session=${TOKEN_A}` } }),
    );
    const texto = await res.text();
    expect(texto).not.toContain("sintetico-a@example.invalid");
    expect(texto).not.toContain(ORG_A);
    expect(texto).not.toContain(`${TOKEN_A}`);
    expect(res.headers.get("etag")).toBeNull();
  });
});

describe("P3.1a A1 — revalidação negativa ao vivo (bootstrap/context)", () => {
  function cookie(token: string): Record<string, string> {
    return { cookie: `nexus_session=${token}` };
  }
  async function codigo(res: Response): Promise<string> {
    const body = (await res.json()) as { error?: { code?: string } };
    return body.error?.code ?? "";
  }
  function bootstrapReq() {
    return req("/api/v1/expedicao/console/bootstrap", { method: "POST", headers: { origin: ORIGEM } });
  }

  it("bootstrap: loadAuthUser nulo → 401 sem criar linha", async () => {
    estado.authUser = null;
    const res = await bootstrapPost(bootstrapReq());
    expect(res.status).toBe(401);
    expect(await codigo(res)).toBe("unauthenticated");
    expect(estado.tables.expedicao_console_sessoes ?? []).toHaveLength(0);
  });

  it("bootstrap: rate limit → 429 com Retry-After sem criar linha", async () => {
    estado.rateLimited = true;
    const res = await bootstrapPost(bootstrapReq());
    expect(res.status).toBe(429);
    expect(res.headers.get("retry-after")).toBe("60");
    expect(await codigo(res)).toBe("rate_limited");
    expect(estado.tables.expedicao_console_sessoes ?? []).toHaveLength(0);
  });

  it("bootstrap: resolveActiveOrg nulo → 403 forbidden_tenant", async () => {
    estado.semOrg = true;
    const res = await bootstrapPost(bootstrapReq());
    expect(res.status).toBe(403);
    expect(await codigo(res)).toBe("forbidden_tenant");
    expect(estado.tables.expedicao_console_sessoes ?? []).toHaveLength(0);
  });

  it("bootstrap: organização suspensa/cancelada → 403 tenant_suspended", async () => {
    for (const status of ["suspended", "canceled"]) {
      const u = usuarioAuth();
      (u.organizations as Array<Record<string, unknown>>)[0]!.status = status;
      estado.authUser = u;
      const res = await bootstrapPost(bootstrapReq());
      expect(res.status).toBe(403);
      expect(await codigo(res)).toBe("tenant_suspended");
    }
    expect(estado.tables.expedicao_console_sessoes ?? []).toHaveLength(0);
  });

  it("bootstrap: papel sem mapeamento SSO → 403 forbidden_role", async () => {
    estado.orgRole = "papel_desconhecido";
    const res = await bootstrapPost(bootstrapReq());
    expect(res.status).toBe(403);
    expect(await codigo(res)).toBe("forbidden_role");
    expect(estado.tables.expedicao_console_sessoes ?? []).toHaveLength(0);
  });

  it("bootstrap: cobrança bloqueada → 403 tenant_suspended sem criar linha", async () => {
    estado.cobrancaBloqueada = true;
    const res = await bootstrapPost(bootstrapReq());
    expect(res.status).toBe(403);
    expect(await codigo(res)).toBe("tenant_suspended");
    expect(estado.tables.expedicao_console_sessoes ?? []).toHaveLength(0);
  });

  it("bootstrap: conexão da Expedição indisponível → 403 tenant_suspended sem criar linha", async () => {
    estado.conexaoErro = true;
    const res = await bootstrapPost(bootstrapReq());
    expect(res.status).toBe(403);
    expect(await codigo(res)).toBe("tenant_suspended");
    expect(estado.tables.expedicao_console_sessoes ?? []).toHaveLength(0);
  });

  it("context: token de formato válido sem linha (desconhecido) → 401 uniforme", async () => {
    const res = await contextGet(req("/api/v1/expedicao/console/context", { headers: cookie(TOKEN_B) }));
    expect(res.status).toBe(401);
    expect(await codigo(res)).toBe("unauthenticated");
    expect(res.headers.get("cache-control")).toBe("no-store");
  });

  it("context: organização suspensa → 403 tenant_suspended", async () => {
    seedSessao(TOKEN_A, fingerprintMfa([]));
    const org = (estado.tables.organizations ?? [])[0]!;
    org.status = "suspended";
    const res = await contextGet(req("/api/v1/expedicao/console/context", { headers: cookie(TOKEN_A) }));
    expect(res.status).toBe(403);
    expect(await codigo(res)).toBe("tenant_suspended");
  });

  it("context: cobrança bloqueada → 403 tenant_suspended", async () => {
    seedSessao(TOKEN_A, fingerprintMfa([]));
    estado.cobrancaBloqueada = true;
    const res = await contextGet(req("/api/v1/expedicao/console/context", { headers: cookie(TOKEN_A) }));
    expect(res.status).toBe(403);
    expect(await codigo(res)).toBe("tenant_suspended");
  });

  it("context: conexão da Expedição indisponível → 403 tenant_suspended", async () => {
    seedSessao(TOKEN_A, fingerprintMfa([]));
    estado.conexaoErro = true;
    const res = await contextGet(req("/api/v1/expedicao/console/context", { headers: cookie(TOKEN_A) }));
    expect(res.status).toBe(403);
    expect(await codigo(res)).toBe("tenant_suspended");
  });

  it("context: papel do membro sem mapeamento SSO → 403 forbidden_role", async () => {
    seedSessao(TOKEN_A, fingerprintMfa([]));
    (estado.tables.user_organizations ?? [])[0]!.role = "papel_desconhecido";
    const res = await contextGet(req("/api/v1/expedicao/console/context", { headers: cookie(TOKEN_A) }));
    expect(res.status).toBe(403);
    expect(await codigo(res)).toBe("forbidden_role");
  });

  it("context: membro revogado/ausente → 401 uniforme", async () => {
    seedSessao(TOKEN_A, fingerprintMfa([]));
    (estado.tables.user_organizations ?? [])[0]!.revoked_at = "2026-01-01T00:00:00Z";
    const rev = await contextGet(req("/api/v1/expedicao/console/context", { headers: cookie(TOKEN_A) }));
    expect(rev.status).toBe(401);
    expect(await codigo(rev)).toBe("unauthenticated");
    estado.tables.user_organizations = [];
    const ausente = await contextGet(req("/api/v1/expedicao/console/context", { headers: cookie(TOKEN_A) }));
    expect(ausente.status).toBe(401);
    expect(await codigo(ausente)).toBe("unauthenticated");
  });
});

describe("P3.1a marca: logo permitido e cookie vazio/malformado", () => {
  const STORAGE = "https://storage.staging.invalid";
  const LOGO_REAL = `${STORAGE}/storage/v1/object/public/brand-logos/${ORG_A}/11111111-1111-4111-8111-111111111111.png`;

  it("logoDoConsole aceita Storage https + /storage/v1/object/public, / relativo e data:image; rejeita javascript/host estranho/fora do path/http", async () => {
    const { logoDoConsole } = await import("@/lib/expedicao-bff/console-marca");
    expect(logoDoConsole(LOGO_REAL, STORAGE)).toBe(LOGO_REAL);
    expect(logoDoConsole(`${STORAGE}/storage/v1/object/public/brand-logos/${ORG_A}/../platform/x.png`, STORAGE)).toBeNull();
    expect(logoDoConsole(`${STORAGE}/storage/v1/object/public/brand-logos/%2e%2e/platform/x.png`, STORAGE)).toBeNull();
    expect(logoDoConsole(`${LOGO_REAL}?x=1`, STORAGE)).toBeNull();
    expect(logoDoConsole(`${LOGO_REAL}#x`, STORAGE)).toBeNull();
    expect(logoDoConsole(`${STORAGE}/storage/v1/object/public/outro-bucket/x.png`, STORAGE)).toBeNull();
    expect(logoDoConsole("/images/logo.png", STORAGE)).toBe("/images/logo.png");
    expect(logoDoConsole("data:image/png;base64,AAAA", STORAGE)).toBe("data:image/png;base64,AAAA");
    expect(logoDoConsole("/\\evil.com/x.png", STORAGE)).toBeNull();
    expect(logoDoConsole("/\t/evil.com", STORAGE)).toBeNull();
    expect(logoDoConsole("/images/../x.png", STORAGE)).toBeNull();
    expect(logoDoConsole("/%2e%2e/x.png", STORAGE)).toBeNull();
    expect(logoDoConsole("/images/%2f/x.png", STORAGE)).toBeNull();
    expect(logoDoConsole("/images/x y.png", STORAGE)).toBeNull();
    expect(logoDoConsole("javascript:alert(1)", STORAGE)).toBeNull();
    expect(logoDoConsole("https://hostil.invalid/storage/v1/object/public/x.png", STORAGE)).toBeNull();
    expect(logoDoConsole(`${STORAGE}/storage/v1/object/sign/x.png`, STORAGE)).toBeNull();
    expect(logoDoConsole(`http://storage.staging.invalid/storage/v1/object/public/x.png`, STORAGE)).toBeNull();
    expect(logoDoConsole("//storage.staging.invalid/storage/v1/object/public/x.png", STORAGE)).toBeNull();
    expect(logoDoConsole(LOGO_REAL, "")).toBeNull();
    expect(logoDoConsole("https://user:pass@storage.staging.invalid/storage/v1/object/public/x.png", STORAGE)).toBeNull();
  });

  it("context devolve logo real do Storage não nulo quando a org tem logo_path", async () => {
    const anterior = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const win = window as unknown as { __PUBLIC_ENV__?: Record<string, string> };
    const anteriorWin = win.__PUBLIC_ENV__;
    process.env.NEXT_PUBLIC_SUPABASE_URL = STORAGE;
    win.__PUBLIC_ENV__ = { ...(anteriorWin ?? {}), NEXT_PUBLIC_SUPABASE_URL: STORAGE };
    try {
      seedSessao(TOKEN_A, fingerprintMfa([]));
      (estado.tables.organizations ?? [])[0]!.settings = {
        branding: {
          app_name: "Org Com Logo",
          logo_path: `${ORG_A}/11111111-1111-4111-8111-111111111111.png`,
        },
      };
      const res = await contextGet(
        req("/api/v1/expedicao/console/context", { headers: { cookie: `nexus_session=${TOKEN_A}` } }),
      );
      expect(res.status).toBe(200);
      const body = JSON.parse(await res.text()) as { data: Record<string, any> };
      expect(body.data.marca.logo_claro).toBe(LOGO_REAL);
      expect(body.data.marca.logo_escuro).toBe(LOGO_REAL);
    } finally {
      if (anterior === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_URL;
      else process.env.NEXT_PUBLIC_SUPABASE_URL = anterior;
      if (anteriorWin === undefined) delete win.__PUBLIC_ENV__;
      else win.__PUBLIC_ENV__ = anteriorWin;
    }
  });

  it("cookie nexus_session vazio ou malformado → 401 uniforme no-store", async () => {
    seedSessao(TOKEN_A, fingerprintMfa([]));
    for (const cookie of ["nexus_session=", "nexus_session=curto", "nexus_session=com espaco", `nexus_session=${"A".repeat(600)}`]) {
      const res = await contextGet(req("/api/v1/expedicao/console/context", { headers: { cookie } }));
      expect(res.status, cookie).toBe(401);
      expect(res.headers.get("cache-control")).toBe("no-store");
      const body = (await res.json()) as { error?: { code?: string } };
      expect(body.error?.code).toBe("unauthenticated");
    }
  });
});

describe("P3.1a marca.rampa_accent (contrato P3.2)", () => {
  const CHAVES = [
    "primary",
    "primary_hover",
    "primary_fg",
    "accent",
    "accent_fg",
    "accent_soft",
    "link",
    "link_hover",
    "focus",
  ] as const;
  const HEX = /^#(?:[0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/;

  function checarRampa(marca: Record<string, any>) {
    for (const tema of ["claro", "escuro"]) {
      const rampa = marca.rampa_accent[tema];
      for (const chave of CHAVES) {
        expect(typeof rampa[chave], `${tema}.${chave}`).toBe("string");
        expect(rampa[chave], `${tema}.${chave} hex`).toMatch(HEX);
      }
    }
  }

  it("context devolve marca com rampa_accent claro/escuro (9 papéis hex) e nome da organização", async () => {
    seedSessao(TOKEN_A, fingerprintMfa([]));
    (estado.tables.organizations ?? [])[0]!.settings = {
      branding: { app_name: "Frota Sintética", accent_hex: "#0f766e" },
    };
    const res = await contextGet(
      req("/api/v1/expedicao/console/context", { headers: { cookie: `nexus_session=${TOKEN_A}` } }),
    );
    expect(res.status).toBe(200);
    const body = JSON.parse(await res.text()) as { data: Record<string, any> };
    expect(body.data.marca.nome).toBe("Frota Sintética");
    expect(body.data.marca.favicon).toBe("/favicon.svg");
    checarRampa(body.data.marca);
    expect(body.data.marca.rampa_accent.claro.primary).toBe(body.data.marca.rampa_accent.claro.accent);
    expect(body.data.marca.rampa_accent.escuro.primary).toBe(body.data.marca.rampa_accent.escuro.accent);
  });

  it("cor inválida/sem marca cai em fallback neutro determinístico (hex válido, sem eco do valor cru)", async () => {
    seedSessao(TOKEN_A, fingerprintMfa([]));
    (estado.tables.organizations ?? [])[0]!.settings = {
      branding: { app_name: "Org X", accent_hex: "javascript:alert(1)" },
    };
    const r1 = await contextGet(
      req("/api/v1/expedicao/console/context", { headers: { cookie: `nexus_session=${TOKEN_A}` } }),
    );
    const r2 = await contextGet(
      req("/api/v1/expedicao/console/context", { headers: { cookie: `nexus_session=${TOKEN_A}` } }),
    );
    const t1 = await r1.text();
    expect(t1).not.toContain("javascript");
    const m1 = (JSON.parse(t1) as { data: Record<string, any> }).data.marca;
    const m2 = (JSON.parse(await r2.text()) as { data: Record<string, any> }).data.marca;
    checarRampa(m1);
    expect(m1.rampa_accent).toEqual(m2.rampa_accent);
  });

  it("bootstrap também devolve marca com rampa_accent", async () => {
    const res = await bootstrapPost(
      req("/api/v1/expedicao/console/bootstrap", { method: "POST", headers: { origin: ORIGEM } }),
    );
    expect(res.status).toBe(200);
    const body = JSON.parse(await res.text()) as { data: Record<string, any> };
    checarRampa(body.data.marca);
  });
});


describe("P0 hotfix — schema de organizations (sem name) e escopo flag/allowlist nas APIs do console", () => {
  function cookie(token: string): Record<string, string> {
    return { cookie: `nexus_session=${token}` };
  }
  function bootstrapReq() {
    return req("/api/v1/expedicao/console/bootstrap", { method: "POST", headers: { origin: ORIGEM } });
  }
  function conferir404Uniforme(res: Response): void {
    expect(res.status).toBe(404);
    expect(res.headers.get("content-type")).toContain("text/plain");
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(res.headers.get("pragma")).toBe("no-cache");
    expect(res.headers.get("expires")).toBe("0");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(res.headers.get("referrer-policy")).toBe("no-referrer");
    expect(res.headers.get("content-security-policy")).toContain("base-uri 'self'");
    expect(res.headers.get("x-request-id")).toBeTruthy();
    expect(res.headers.get("access-control-allow-origin")).toBeNull();
  }

  it("context: select em organizations usa display_name/legal_name (schema sem name) e organizationName vem de display_name", async () => {
    seedSessao(TOKEN_A, fingerprintMfa([]));
    const res = await contextGet(
      req("/api/v1/expedicao/console/context", { headers: cookie(TOKEN_A) }),
    );
    expect(res.status).toBe(200);
    const body = JSON.parse(await res.text()) as { data: Record<string, any> };
    expect(body.data.organizacao.nome).toBe("Org Sintética A");
    const sel = estado.selects.find((s) => s.table === "organizations");
    expect(sel).toBeTruthy();
    const cols = sel!.cols.split(",").map((c) => c.trim());
    expect(cols).toContain("display_name");
    expect(cols).not.toContain("name");
  });

  it("context: organizationName cai para legal_name quando display_name está vazio", async () => {
    seedSessao(TOKEN_A, fingerprintMfa([]));
    const org = (estado.tables.organizations ?? [])[0]!;
    org.display_name = "   ";
    org.legal_name = "Razão Legal Sintética LTDA";
    const res = await contextGet(
      req("/api/v1/expedicao/console/context", { headers: cookie(TOKEN_A) }),
    );
    expect(res.status).toBe(200);
    const body = JSON.parse(await res.text()) as { data: Record<string, any> };
    expect(body.data.organizacao.nome).toBe("Razão Legal Sintética LTDA");
  });

  it("context e bootstrap: flag desligada/ausente/inválida → 404 uniforme sem tocar banco/sessão", async () => {
    seedSessao(TOKEN_A, fingerprintMfa([]));
    for (const valor of [undefined, "", "false", "invalido", "1"]) {
      estado.env.EXPEDICAO_CONSOLE_EMBER_ENABLED = valor as unknown as string;
      estado.queries = [];
      estado.audits = [];
      const ctx = await contextGet(
        req("/api/v1/expedicao/console/context", { headers: cookie(TOKEN_A) }),
      );
      conferir404Uniforme(ctx);
      expect(await ctx.text()).toBe("Não encontrado.");
      expect(estado.queries).toEqual([]);
      expect(estado.audits).toEqual([]);
      const boot = await bootstrapPost(bootstrapReq());
      conferir404Uniforme(boot);
      expect(await boot.text()).toBe("Não encontrado.");
      expect(estado.queries).toEqual([]);
      expect(estado.audits).toEqual([]);
    }
    expect(estado.tables.expedicao_console_sessoes ?? []).toHaveLength(1);
  });

  it("context: org da sessão fora da allowlist ou allowlist vazia → 404 uniforme sem contexto/CSRF", async () => {
    seedSessao(TOKEN_A, fingerprintMfa([]));
    for (const lista of [ORG_B, "", " , invalido , "]) {
      estado.env.EXPEDICAO_CONSOLE_EMBER_ORGS = lista;
      const res = await contextGet(
        req("/api/v1/expedicao/console/context", { headers: cookie(TOKEN_A) }),
      );
      conferir404Uniforme(res);
      const texto = await res.text();
      expect(texto).toBe("Não encontrado.");
      expect(texto).not.toContain(TOKEN_A);
      expect(texto).not.toContain(ORG_A);
    }
  });

  it("context: flag ligada + org na allowlist segue o caminho normal", async () => {
    seedSessao(TOKEN_A, fingerprintMfa([]));
    estado.env.EXPEDICAO_CONSOLE_EMBER_ENABLED = "true";
    estado.env.EXPEDICAO_CONSOLE_EMBER_ORGS = ORG_A;
    const res = await contextGet(
      req("/api/v1/expedicao/console/context", { headers: cookie(TOKEN_A) }),
    );
    expect(res.status).toBe(200);
    const body = JSON.parse(await res.text()) as { data: Record<string, any> };
    expect(body.data.csrf_token).toBe(csrfSessao(TOKEN_A));
  });

  it("bootstrap: org ativa fora da allowlist → 404 uniforme antes de qualquer escrita/auditoria", async () => {
    for (const lista of [ORG_B, ""]) {
      estado.env.EXPEDICAO_CONSOLE_EMBER_ORGS = lista;
      estado.queries = [];
      estado.audits = [];
      const res = await bootstrapPost(bootstrapReq());
      conferir404Uniforme(res);
      expect(await res.text()).toBe("Não encontrado.");
      expect(estado.tables.expedicao_console_sessoes ?? []).toHaveLength(0);
      expect(estado.audits).toEqual([]);
      expect(estado.queries.some((t) => t === "expedicao_console_sessoes")).toBe(false);
    }
  });

  it("bootstrap: flag ligada + org na allowlist segue o caminho normal", async () => {
    estado.env.EXPEDICAO_CONSOLE_EMBER_ENABLED = "true";
    estado.env.EXPEDICAO_CONSOLE_EMBER_ORGS = ORG_A;
    const res = await bootstrapPost(bootstrapReq());
    expect(res.status).toBe(200);
    expect(res.headers.get("set-cookie") ?? "").toContain("nexus_session=");
    expect(estado.tables.expedicao_console_sessoes ?? []).toHaveLength(1);
  });

  it("logout: flag desligada → 404 uniforme sem revogar nem limpar cookie", async () => {
    seedSessao(TOKEN_A, fingerprintMfa([]));
    estado.env.EXPEDICAO_CONSOLE_EMBER_ENABLED = "false";
    estado.queries = [];
    const res = await logoutPost(
      req("/api/v1/expedicao/console/logout", {
        method: "POST",
        headers: {
          origin: ORIGEM,
          cookie: `nexus_session=${TOKEN_A}`,
          "x-csrf-token": csrfSessao(TOKEN_A),
        },
      }),
    );
    conferir404Uniforme(res);
    expect(await res.text()).toBe("Não encontrado.");
    expect(res.headers.get("set-cookie")).toBeNull();
    expect((estado.tables.expedicao_console_sessoes ?? [])[0]!.revogado_em).toBeNull();
    expect(estado.queries).toEqual([]);
  });

  it("logout: flag ligada continua limpando cookie e revogando a própria linha mesmo com org fora da allowlist", async () => {
    seedSessao(TOKEN_A, fingerprintMfa([]));
    estado.env.EXPEDICAO_CONSOLE_EMBER_ORGS = ORG_B;
    const res = await logoutPost(
      req("/api/v1/expedicao/console/logout", {
        method: "POST",
        headers: {
          origin: ORIGEM,
          cookie: `nexus_session=${TOKEN_A}`,
          "x-csrf-token": csrfSessao(TOKEN_A),
        },
      }),
    );
    expect(res.status).toBe(200);
    expect((estado.tables.expedicao_console_sessoes ?? [])[0]!.revogado_em).toBeTruthy();
    expect(res.headers.get("set-cookie") ?? "").toContain("Max-Age=0");
  });
});
