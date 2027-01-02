/* eslint-disable @typescript-eslint/no-explicit-any -- fake em memória do Supabase (teste) */
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * PR-N — porta do console Ember em `/app/expedicao/console`.
 *
 * Cobre: flag+allowlist (404 uniforme), envelope único (sessão Nexus sempre
 * exigida, mesmo com cookie opaco válido), redirect de login/MFA, vínculo/
 * papel/org/conexão ativa, emissão/renovação da sessão opaca host-only, proxy
 * interno GET/HEAD com SPA fallback/cache de assets, CSP/cabeçalhos em todas as
 * respostas, 405/403/travessia/encoded/limites, ausência de token em corpo/URL
 * e logout único (revogação do opaco → 401 no BFF do console).
 */
const estado = vi.hoisted(() => ({
  env: {
    EXPEDICAO_CONSOLE_EMBER_ENABLED: "true",
    EXPEDICAO_CONSOLE_EMBER_ORGS: "",
    EXPEDICAO_CONSOLE_CSRF_SECRET: "segredo-csrf-console-sintetico-1234567890",
    EXPEDICAO_BFF_ORIGEM: "https://crm.example.invalid",
    EXPEDICAO_BFF_CSRF_TOKEN: "csrf-legado-sintetico-123456",
  } as Record<string, string>,
  tables: {} as Record<string, Array<Record<string, any>>>,
  authUser: null as null | Record<string, any>,
  orgRole: "manager",
  semOrg: false,
  mfaDivida: false,
  bloqueioCobranca: false,
  fatores: [] as Array<Record<string, unknown>>,
  authUserCalls: 0,
  audits: [] as Array<Record<string, unknown>>,
  fetchMock: vi.fn(),
}));

vi.mock("@/lib/env", () => ({ env: estado.env }));
vi.mock("@/lib/audit", () => ({
  audit: async (evento: Record<string, unknown>) => {
    estado.audits.push(evento);
  },
}));
vi.mock("@/lib/auth/server", () => ({
  loadAuthUser: async () => {
    estado.authUserCalls++;
    return estado.authUser;
  },
  mfaEmDivida: async () => estado.mfaDivida,
  resolveActiveOrg: async () =>
    estado.authUser && !estado.semOrg
      ? {
          orgId: "0a000000-0000-4000-8000-000000000001",
          name: "Org Sintética A",
          role: estado.orgRole,
          motorista: false,
        }
      : null,
}));
vi.mock("@/lib/billing/gate-servidor", () => ({
  bloqueioPorCobranca: async () => estado.bloqueioCobranca,
}));
vi.mock("@/lib/expedicao-bff/cliente-zona", () => ({
  ClienteZonaIndisponivelError: class extends Error {},
  ClienteZonaRespostaInvalidaError: class extends Error {},
  carregarConexaoOrg: async (organizationId: string) => ({
    organizationId,
    companyUuid: "aa000000-0000-4000-8000-0000000000aa",
    origemUrl: null,
    credencial: null,
  }),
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
      const rows = linhas(q.table);
      if (q.op === "select") {
        let out = rows.filter((r) => passa(r, q.filtros));
        if (q.limite != null) out = out.slice(0, q.limite);
        return { data: single ? (out[0] ?? null) : out, error: null };
      }
      if (q.op === "insert") {
        const row = { id: `cs-${rows.length + 1}`, ...(q.payload ?? {}) };
        rows.push(row);
        return { data: row, error: null };
      }
      for (const row of rows) {
        if (passa(row, q.filtros)) Object.assign(row, q.payload ?? {});
      }
      return { data: null, error: null };
    };
    const from = (table: string): any => {
      const q: any = { table, op: "select", payload: null, filtros: [], limite: null };
      const builder: any = {
        select: () => builder,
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
import { GET as consoleGet, HEAD as consoleHead, POST as consolePost } from "@/app/app/expedicao/console/route";
import {
  GET as subGet,
  HEAD as subHead,
} from "@/app/app/expedicao/console/[...caminho]/route";
import { isPublicPath } from "@/lib/auth/public-paths";
import {
  allowlistConsoleEmber,
  CSP_CONSOLE_EMBER,
  PREFIXO_PORTA_CONSOLE_EMBER,
  portaConsoleEmberHabilitada,
  validarCaminhoConsole,
  URL_UPSTREAM_CONSOLE_EMBER,
} from "@/lib/expedicao-bff/console-ember-porta";
import { fingerprintMfa } from "@/lib/expedicao-bff/console-mfa";
import { hashTokenSessao } from "@/lib/expedicao-bff/console-p3";
import { revogarSessoesConsoleDoUsuario } from "@/lib/expedicao-bff/console-sessoes-revogacao";

const ORG_A = "0a000000-0000-4000-8000-000000000001";
const ORG_B = "0b000000-0000-4000-8000-000000000002";
const USER_A = "e0000000-0000-4000-8000-0000000000a1";
const TOKEN_A = "A".repeat(43);

function usuarioAuth(role = "manager", statusOrg = "active"): Record<string, any> {
  return {
    id: USER_A,
    email: "sintetico@example.invalid",
    is_platform_admin: false,
    organizations: [
      {
        organization_id: ORG_A,
        organization_name: "Org Sintética A",
        role,
        status: statusOrg,
        suspended_reason: null,
      },
    ],
  };
}

function prepararMembro(
  role = "manager",
  opts: { accepted?: boolean; revoked?: boolean; org?: string; user?: string } = {},
): void {
  const org = opts.org ?? ORG_A;
  const user = opts.user ?? USER_A;
  estado.orgRole = role;
  const rows = (estado.tables.user_organizations ??= []);
  const idx = rows.findIndex((r) => r.organization_id === org && r.user_id === user);
  const row = {
    organization_id: org,
    user_id: user,
    role,
    accepted_at: opts.accepted === false ? null : "2026-01-01T00:00:00.000Z",
    revoked_at: opts.revoked === true ? "2026-06-01T00:00:00.000Z" : null,
  };
  if (idx >= 0) rows[idx] = row;
  else rows.push(row);
}

function prepararConexao(ativa: boolean | null = true, org = ORG_A): void {
  const rows = (estado.tables.expedicao_conexoes ??= []);
  const idx = rows.findIndex((r) => r.organization_id === org);
  if (ativa === null) {
    if (idx >= 0) rows.splice(idx, 1);
    return;
  }
  const row = { organization_id: org, ativa };
  if (idx >= 0) rows[idx] = row;
  else rows.push(row);
}

function prepararOrg(org = ORG_A): void {
  const rows = (estado.tables.organizations ??= []);
  if (!rows.some((r) => r.id === org)) {
    rows.push({
      id: org,
      status: "active",
      display_name: "Org Sintética A",
      legal_name: "Org Sintética A LTDA",
      settings: null,
    });
  }
}

function seedSessao(token: string, extra: Record<string, unknown> = {}): Record<string, any> {
  const rows = (estado.tables.expedicao_console_sessoes ??= []);
  const row = {
    id: `cs-${rows.length + 1}`,
    organization_id: ORG_A,
    user_id: USER_A,
    token_hash: hashTokenSessao(token),
    expira_em: "2099-01-01T00:00:00.000Z",
    revogado_em: null,
    mfa_hash: fingerprintMfa([]),
    ...extra,
  };
  rows.push(row);
  return row;
}

function req(
  path: string,
  opts: { method?: string; headers?: Record<string, string>; base?: string } = {},
): NextRequest {
  return new NextRequest(`${opts.base ?? "https://crm.example.invalid"}${path}`, {
    method: opts.method ?? "GET",
    headers: opts.headers ?? {},
  });
}

function ctx(caminho: string[]) {
  return { params: Promise.resolve({ caminho }) };
}

function respostaUpstreamHtml(extra: Record<string, string> = {}): Response {
  return new Response(
    '<!doctype html><html><head><base href="/app/expedicao/console/"></head><body><div id=raiz></div></body></html>',
    {
      status: 200,
      headers: {
        "content-type": "text/html; charset=utf-8",
        "set-cookie": "upstream_evil=1; Path=/",
        "cache-control": "public, max-age=999",
        "access-control-allow-origin": "*",
        "content-security-policy": "default-src 'self'; base-uri 'none'",
        ...extra,
      },
    },
  );
}

function respostaUpstreamAsset(extra: Record<string, string> = {}): Response {
  return new Response("console.log('ok');", {
    status: 200,
    headers: {
      "content-type": "application/javascript; charset=utf-8",
      "set-cookie": "upstream_evil=1; Path=/",
      "cache-control": "public, max-age=999",
      "access-control-allow-origin": "*",
      ...extra,
    },
  });
}

/**
 * Redirect de login/MFA deve ser RELATIVO (`/login?...`): atrás do proxy
 * reverso `req.url` traz o host interno do container (ex.: 0.0.0.0:3000) e um
 * `Location` absoluto construído dali vazaria esse host ao navegador.
 */
function conferirLocationRelativo(res: Response): URL {
  const raw = res.headers.get("location") ?? "";
  expect(raw.startsWith("/")).toBe(true);
  expect(raw).not.toContain("://");
  expect(raw).not.toContain("0.0.0.0");
  return new URL(raw, "https://crm.example.invalid");
}

function conferirCabecalhosSeguranca(res: Response, cache: "no-store" | "imutavel" = "no-store"): void {
  expect(res.headers.get("content-security-policy")).toBe(CSP_CONSOLE_EMBER);
  expect(res.headers.get("x-content-type-options")).toBe("nosniff");
  expect(res.headers.get("referrer-policy")).toBe("no-referrer");
  expect(res.headers.get("x-request-id")).toBeTruthy();
  expect(res.headers.get("access-control-allow-origin")).toBeNull();
  if (cache === "no-store") {
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(res.headers.get("pragma")).toBe("no-cache");
    expect(res.headers.get("expires")).toBe("0");
  } else {
    expect(res.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");
  }
}

beforeEach(() => {
  estado.tables = {};
  estado.authUser = usuarioAuth();
  estado.orgRole = "manager";
  estado.semOrg = false;
  estado.mfaDivida = false;
  estado.bloqueioCobranca = false;
  estado.fatores = [];
  estado.authUserCalls = 0;
  estado.audits = [];
  estado.env.EXPEDICAO_CONSOLE_EMBER_ENABLED = "true";
  estado.env.EXPEDICAO_CONSOLE_EMBER_ORGS = ORG_A;
  prepararOrg();
  prepararMembro("manager");
  prepararConexao(true);
  estado.fetchMock.mockReset();
  estado.fetchMock.mockImplementation(async (url: string) => {
    if (String(url).endsWith("/index.html")) return respostaUpstreamHtml();
    if (String(url).startsWith(`${URL_UPSTREAM_CONSOLE_EMBER}/assets/`) && String(url).includes("app-1234abcd")) {
      return respostaUpstreamAsset();
    }
    return new Response("nao encontrado", { status: 404 });
  });
  vi.stubGlobal("fetch", estado.fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("flag + allowlist (404 uniforme)", () => {
  it.each(["false", "", "invalido", undefined])(
    "flag=%s → 404 uniforme com headers de segurança, sem auth/fetch",
    async (valor) => {
      estado.env.EXPEDICAO_CONSOLE_EMBER_ENABLED = valor as string;
      const res = await consoleGet(req("/app/expedicao/console"));
      expect(res.status).toBe(404);
      expect(await res.text()).toBe("Não encontrado.");
      conferirCabecalhosSeguranca(res);
      expect(estado.authUserCalls).toBe(0);
      expect(estado.fetchMock).not.toHaveBeenCalled();
    },
  );

  it("flag ligada com allowlist vazia/inválida → 404 uniforme para todos", async () => {
    estado.env.EXPEDICAO_CONSOLE_EMBER_ORGS = " , nao-uuid , ";
    const res = await consoleGet(req("/app/expedicao/console"));
    expect(res.status).toBe(404);
    expect(await res.text()).toBe("Não encontrado.");
    conferirCabecalhosSeguranca(res);
    expect(estado.authUserCalls).toBe(0);
    expect(estado.fetchMock).not.toHaveBeenCalled();
  });

  it("org fora da allowlist → 404 uniforme sem consultar conexão/proxy", async () => {
    estado.env.EXPEDICAO_CONSOLE_EMBER_ORGS = ORG_B;
    const res = await consoleGet(req("/app/expedicao/console"));
    expect(res.status).toBe(404);
    expect(await res.text()).toBe("Não encontrado.");
    conferirCabecalhosSeguranca(res);
    expect(estado.fetchMock).not.toHaveBeenCalled();
  });

  it("org na allowlist com outra org na lista também é aceita", async () => {
    estado.env.EXPEDICAO_CONSOLE_EMBER_ORGS = `${ORG_B}, ${ORG_A.toUpperCase()}`;
    const res = await consoleGet(req("/app/expedicao/console"));
    expect(res.status).toBe(200);
    expect(estado.fetchMock).toHaveBeenCalledTimes(1);
  });

  it("helpers de env: allowlist estrita e flag só true", () => {
    expect(portaConsoleEmberHabilitada("true")).toBe(true);
    expect(portaConsoleEmberHabilitada(" TRUE ")).toBe(true);
    expect(portaConsoleEmberHabilitada("1")).toBe(false);
    expect(portaConsoleEmberHabilitada("false")).toBe(false);
    expect([...allowlistConsoleEmber(`${ORG_A}, ${ORG_B.toUpperCase()} , lixo`)].sort()).toEqual(
      [ORG_A, ORG_B].sort(),
    );
    expect(allowlistConsoleEmber("").size).toBe(0);
  });
});

describe("envelope único — sessão Nexus sempre obrigatória", () => {
  it("sem sessão Nexus → redirect 307 /login?next=... (mesmo com cookie opaco válido)", async () => {
    seedSessao(TOKEN_A);
    estado.authUser = null;
    const res = await consoleGet(
      req("/app/expedicao/console", { headers: { cookie: `nexus_session=${TOKEN_A}` } }),
    );
    expect(res.status).toBe(307);
    const location = conferirLocationRelativo(res);
    expect(location.pathname).toBe("/login");
    expect(location.searchParams.get("next")).toBe("/app/expedicao/console");
    conferirCabecalhosSeguranca(res);
    expect(estado.fetchMock).not.toHaveBeenCalled();
    expect(estado.tables.expedicao_console_sessoes).toHaveLength(1);
  });

  it("subcaminho sem sessão Nexus leva o caminho atual em next", async () => {
    estado.authUser = null;
    const res = await subGet(req("/app/expedicao/console/pedidos/123"), ctx(["pedidos", "123"]));
    expect(res.status).toBe(307);
    const location = conferirLocationRelativo(res);
    expect(location.pathname).toBe("/login");
    expect(location.searchParams.get("next")).toBe("/app/expedicao/console/pedidos/123");
    conferirCabecalhosSeguranca(res);
    expect(estado.fetchMock).not.toHaveBeenCalled();
  });

  it("MFA em dívida → redirect /login/mfa?next=...", async () => {
    estado.mfaDivida = true;
    const res = await consoleGet(req("/app/expedicao/console"));
    expect(res.status).toBe(307);
    const location = conferirLocationRelativo(res);
    expect(location.pathname).toBe("/login/mfa");
    expect(location.searchParams.get("next")).toBe("/app/expedicao/console");
    conferirCabecalhosSeguranca(res);
    expect(estado.fetchMock).not.toHaveBeenCalled();
  });

  it("fator MFA pendente na revalidação ao vivo → redirect /login/mfa", async () => {
    estado.fatores = [{ id: "f1", factor_type: "totp", status: "unverified", created_at: "x", updated_at: "x" }];
    const res = await consoleGet(req("/app/expedicao/console"));
    expect(res.status).toBe(307);
    expect(conferirLocationRelativo(res).pathname).toBe("/login/mfa");
    expect(estado.fetchMock).not.toHaveBeenCalled();
  });

  it("atrás do proxy reverso (req.url interno 0.0.0.0:3000) o Location é relativo e ignora X-Forwarded-Host", async () => {
    estado.authUser = null;
    const res = await consoleGet(
      req("/app/expedicao/console", {
        base: "http://0.0.0.0:3000",
        headers: { "x-forwarded-host": "hostil.invalid", "x-forwarded-proto": "https" },
      }),
    );
    expect(res.status).toBe(307);
    const raw = res.headers.get("location") ?? "";
    expect(raw).toBe("/login?next=%2Fapp%2Fexpedicao%2Fconsole");
    expect(raw).not.toContain("0.0.0.0");
    expect(raw).not.toContain("hostil.invalid");
    expect(raw).not.toContain("://");
    conferirCabecalhosSeguranca(res);
    expect(estado.fetchMock).not.toHaveBeenCalled();
  });

  it("MFA em dívida com req.url interno também devolve Location relativo", async () => {
    estado.mfaDivida = true;
    const res = await consoleGet(req("/app/expedicao/console", { base: "http://0.0.0.0:3000" }));
    expect(res.status).toBe(307);
    const raw = res.headers.get("location") ?? "";
    expect(raw).toBe("/login/mfa?next=%2Fapp%2Fexpedicao%2Fconsole");
    expect(raw).not.toContain("0.0.0.0");
    conferirCabecalhosSeguranca(res);
  });

  it("sem org ativa, org suspensa, vínculo não aceito/revogado, papel motorista ou conexão inativa → 404 uniforme", async () => {
    estado.semOrg = true;
    let res = await consoleGet(req("/app/expedicao/console"));
    expect(res.status).toBe(404);
    conferirCabecalhosSeguranca(res);

    estado.semOrg = false;
    estado.authUser = usuarioAuth("manager", "suspended");
    res = await consoleGet(req("/app/expedicao/console"));
    expect(res.status).toBe(404);

    estado.authUser = usuarioAuth();
    prepararMembro("manager", { accepted: false });
    res = await consoleGet(req("/app/expedicao/console"));
    expect(res.status).toBe(404);

    prepararMembro("manager", { revoked: true });
    res = await consoleGet(req("/app/expedicao/console"));
    expect(res.status).toBe(404);

    prepararMembro("motorista");
    estado.authUser = usuarioAuth("motorista");
    res = await consoleGet(req("/app/expedicao/console"));
    expect(res.status).toBe(404);

    prepararMembro("viewer");
    estado.authUser = usuarioAuth("viewer");
    prepararConexao(false);
    res = await consoleGet(req("/app/expedicao/console"));
    expect(res.status).toBe(404);

    prepararConexao(null);
    res = await consoleGet(req("/app/expedicao/console"));
    expect(res.status).toBe(404);
    expect(estado.fetchMock).not.toHaveBeenCalled();
    expect(estado.tables.expedicao_console_sessoes ?? []).toHaveLength(0);
  });

  it("viewer+ é aceito (viewer, agent, vendedor, manager, admin)", async () => {
    for (const role of ["viewer", "agent", "vendedor", "manager", "admin"]) {
      prepararMembro(role);
      estado.authUser = usuarioAuth(role);
      const res = await consoleGet(req("/app/expedicao/console"));
      expect(res.status, role).toBe(200);
    }
  });

  it("bloqueio de cobrança → 404 uniforme sem proxy", async () => {
    estado.bloqueioCobranca = true;
    const res = await consoleGet(req("/app/expedicao/console"));
    expect(res.status).toBe(404);
    conferirCabecalhosSeguranca(res);
    expect(estado.fetchMock).not.toHaveBeenCalled();
  });
});

describe("sessão opaca nexus_session — emissão/renovação host-only", () => {
  it("GET do documento sem cookie emite sessão (256 bits, hash no banco, cookie 20 min sem Domain) e não vaza token", async () => {
    const rows = (estado.tables.expedicao_console_sessoes ??= []);
    const res = await consoleGet(req("/app/expedicao/console"));
    expect(res.status).toBe(200);
    conferirCabecalhosSeguranca(res);
    expect(res.headers.get("content-type")).toContain("text/html");
    expect(res.headers.get("set-cookie") ?? "").not.toContain("upstream_evil");
    expect(res.headers.get("set-cookie")).toContain("nexus_session=");
    const setCookie = res.headers.get("set-cookie") ?? "";
    expect(setCookie).toContain("HttpOnly");
    expect(setCookie).toContain("Secure");
    expect(setCookie.toLowerCase()).toContain("samesite=strict");
    expect(setCookie).toContain("Path=/");
    expect(setCookie).toContain("Max-Age=1200");
    expect(setCookie).not.toContain("Domain=");
    const token = /nexus_session=([^;]+)/.exec(setCookie)?.[1] ?? "";
    expect(token.length).toBeGreaterThanOrEqual(43);
    expect(rows).toHaveLength(1);
    const row = rows[0]!;
    expect(row.organization_id).toBe(ORG_A);
    expect(row.user_id).toBe(USER_A);
    expect(row.token_hash).toBe(hashTokenSessao(token));
    expect(row.token_hash).not.toBe(token);
    expect(row.mfa_hash).toBe(fingerprintMfa([]));
    const expira = new Date(String(row.expira_em)).getTime();
    expect(expira - Date.now()).toBeGreaterThan(19 * 60_000);
    expect(expira - Date.now()).toBeLessThanOrEqual(20 * 60_000 + 5_000);
    const corpo = await res.text();
    expect(corpo).toContain('<div id=raiz>');
    expect(corpo).not.toContain(token);
    expect(res.headers.get("location")).toBeNull();
    expect(estado.audits).toEqual([
      expect.objectContaining({
        action: "expedicao.console_ember_sessao_emitida",
        actorUserId: USER_A,
        organizationId: ORG_A,
      }),
    ]);
    expect(JSON.stringify(estado.audits)).not.toContain(token);
    expect(estado.fetchMock).toHaveBeenCalledWith(
      `${URL_UPSTREAM_CONSOLE_EMBER}/index.html`,
      expect.objectContaining({ method: "GET", redirect: "manual", cache: "no-store" }),
    );
  });

  it("cookie opaco válido para o mesmo usuário/org é reusado sem nova linha nem Set-Cookie", async () => {
    seedSessao(TOKEN_A);
    const res = await consoleGet(
      req("/app/expedicao/console", { headers: { cookie: `nexus_session=${TOKEN_A}` } }),
    );
    expect(res.status).toBe(200);
    expect(estado.tables.expedicao_console_sessoes).toHaveLength(1);
    expect(res.headers.get("set-cookie")).toBeNull();
  });

  it("cookie revogado/expirado/do outro usuário ou org é substituído por um novo", async () => {
    seedSessao(TOKEN_A, { revogado_em: "2026-12-31T00:00:00.000Z" });
    const res = await consoleGet(
      req("/app/expedicao/console", { headers: { cookie: `nexus_session=${TOKEN_A}` } }),
    );
    expect(res.status).toBe(200);
    const setCookie = res.headers.get("set-cookie") ?? "";
    const nova = /nexus_session=([^;]+)/.exec(setCookie)?.[1] ?? "";
    expect(nova.length).toBeGreaterThanOrEqual(43);
    expect(nova).not.toBe(TOKEN_A);
    expect(estado.tables.expedicao_console_sessoes).toHaveLength(2);
    expect(estado.tables.expedicao_console_sessoes![0]!.revogado_em).toBeTruthy();
  });

  it("HEAD não cria sessão nem devolve Set-Cookie", async () => {
    const res = await consoleHead(req("/app/expedicao/console", { method: "HEAD" }));
    expect(res.status).toBe(200);
    expect(res.headers.get("set-cookie")).toBeNull();
    expect(estado.tables.expedicao_console_sessoes ?? []).toHaveLength(0);
    expect(estado.fetchMock).toHaveBeenCalledWith(
      `${URL_UPSTREAM_CONSOLE_EMBER}/index.html`,
      expect.objectContaining({ method: "HEAD" }),
    );
    expect(await res.text()).toBe("");
    conferirCabecalhosSeguranca(res);
  });
});

describe("proxy: SPA fallback, assets e upstream", () => {
  it("caminhos sem extensão servem index.html no-store sem repassar Set-Cookie/CORS/cache do upstream", async () => {
    const res = await subGet(req("/app/expedicao/console/pedidos/123"), ctx(["pedidos", "123"]));
    expect(res.status).toBe(200);
    conferirCabecalhosSeguranca(res);
    expect(res.headers.get("set-cookie") ?? "").not.toContain("upstream_evil");
    // CSP final é SEMPRE a do Nexus (base-uri 'self'), nunca a do nginx do
    // console (base-uri 'none' bloquearia o <base href> do build prefixado).
    expect(res.headers.get("content-security-policy")).toContain("base-uri 'self'");
    expect(res.headers.get("content-security-policy")).not.toContain("base-uri 'none'");
    const html = await res.text();
    expect(html).toContain('<base href="/app/expedicao/console/">');
    expect(html).toContain('<div id=raiz>');
    expect(estado.fetchMock).toHaveBeenCalledWith(
      `${URL_UPSTREAM_CONSOLE_EMBER}/index.html`,
      expect.objectContaining({ method: "GET" }),
    );
  });

  it("asset com hash em /assets é proxy do caminho e cache imutável", async () => {
    const res = await subGet(
      req("/app/expedicao/console/assets/app-1234abcd.js"),
      ctx(["assets", "app-1234abcd.js"]),
    );
    expect(res.status).toBe(200);
    conferirCabecalhosSeguranca(res, "imutavel");
    expect(res.headers.get("content-type")).toContain("application/javascript");
    expect(res.headers.get("set-cookie") ?? "").not.toContain("upstream_evil");
    expect(estado.fetchMock).toHaveBeenCalledWith(
      `${URL_UPSTREAM_CONSOLE_EMBER}/assets/app-1234abcd.js`,
      expect.objectContaining({ method: "GET" }),
    );
    expect(await res.text()).toContain("console.log");
  });

  it("asset sem hash (ex.: favicon.ico) não recebe cache imutável", async () => {
    estado.fetchMock.mockResolvedValueOnce(
      new Response("icon", { status: 200, headers: { "content-type": "image/x-icon" } }),
    );
    const res = await subGet(req("/app/expedicao/console/favicon.ico"), ctx(["favicon.ico"]));
    expect(res.status).toBe(200);
    conferirCabecalhosSeguranca(res);
  });

  it("asset inexistente no upstream → 404 uniforme para GET e HEAD", async () => {
    const res = await subGet(
      req("/app/expedicao/console/assets/nao-existe-12345678.js"),
      ctx(["assets", "nao-existe-12345678.js"]),
    );
    expect(res.status).toBe(404);
    expect(await res.text()).toBe("Não encontrado.");
    conferirCabecalhosSeguranca(res);

    const head = await subHead(
      req("/app/expedicao/console/assets/nao-existe-12345678.js", { method: "HEAD" }),
      ctx(["assets", "nao-existe-12345678.js"]),
    );
    expect(head.status).toBe(404);
    expect(await head.text()).toBe("");
    conferirCabecalhosSeguranca(head);
  });

  it("upstream fora do ar/erro/timeout → 502 no-store com headers de segurança", async () => {
    estado.fetchMock.mockRejectedValueOnce(new Error("ECONNREFUSED"));
    let res = await consoleGet(req("/app/expedicao/console"));
    expect(res.status).toBe(502);
    expect(await res.text()).toBe("Console indisponível.");
    conferirCabecalhosSeguranca(res);
    expect(estado.tables.expedicao_console_sessoes ?? []).toHaveLength(0);

    estado.fetchMock.mockResolvedValueOnce(new Response("erro", { status: 500 }));
    res = await consoleGet(req("/app/expedicao/console"));
    expect(res.status).toBe(502);
    conferirCabecalhosSeguranca(res);
  });

  it("upstream 404 no documento não emite sessão nem cookie", async () => {
    estado.fetchMock.mockResolvedValueOnce(new Response("sem index", { status: 404 }));
    const res = await consoleGet(req("/app/expedicao/console"));
    expect(res.status).toBe(404);
    expect(res.headers.get("set-cookie")).toBeNull();
    expect(estado.tables.expedicao_console_sessoes ?? []).toHaveLength(0);
    conferirCabecalhosSeguranca(res);
  });

  it("HEAD em asset também repassa HEAD e devolve corpo vazio", async () => {
    const res = await subHead(
      req("/app/expedicao/console/assets/app-1234abcd.js", { method: "HEAD" }),
      ctx(["assets", "app-1234abcd.js"]),
    );
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("");
    conferirCabecalhosSeguranca(res, "imutavel");
    expect(estado.fetchMock).toHaveBeenCalledWith(
      `${URL_UPSTREAM_CONSOLE_EMBER}/assets/app-1234abcd.js`,
      expect.objectContaining({ method: "HEAD" }),
    );
  });
});

describe("bloqueios: método, Bearer/API key, travessia/encoded e limites", () => {
  it("POST/PUT/PATCH/DELETE/OPTIONS → 405 com Allow GET, HEAD e sem proxy", async () => {
    for (const method of ["POST", "PUT", "PATCH", "DELETE", "OPTIONS"]) {
      const res = await consolePost(req("/app/expedicao/console", { method }));
      expect(res.status, method).toBe(405);
      expect(res.headers.get("allow")).toBe("GET, HEAD");
      expect(await res.text()).toBe("Método não permitido.");
      conferirCabecalhosSeguranca(res);
    }
    expect(estado.fetchMock).not.toHaveBeenCalled();
  });

  it("flag desligada devolve 404 uniforme também em POST", async () => {
    estado.env.EXPEDICAO_CONSOLE_EMBER_ENABLED = "false";
    const res = await consolePost(req("/app/expedicao/console", { method: "POST" }));
    expect(res.status).toBe(404);
    expect(await res.text()).toBe("Não encontrado.");
  });

  it("Bearer/API key (flb_/exs_) → 403 sem chamar auth/banco/fetch", async () => {
    for (const token of [`flb_${"x".repeat(30)}`, `exs_${"y".repeat(40)}`, "qualquer"]) {
      const res = await consoleGet(
        req("/app/expedicao/console", { headers: { authorization: `Bearer ${token}` } }),
      );
      expect(res.status).toBe(403);
      expect(await res.text()).toBe("Acesso negado.");
      conferirCabecalhosSeguranca(res);
    }
    expect(estado.authUserCalls).toBe(0);
    expect(estado.fetchMock).not.toHaveBeenCalled();
  });

  it("travessia/percent-encoding/barra invertida/barra dupla → 400 sem auth/fetch", async () => {
    const caminhos = [
      "/app/expedicao/console/..%2fadmin",
      "/app/expedicao/console/%5c..%5cadmin",
      "/app/expedicao/console/a%2fb",
      "/app/expedicao/console/a%252e%252e/b",
      "/app/expedicao/console//a",
      "/app/expedicao/console/a%5cb",
    ];
    for (const caminho of caminhos) {
      const res = await subGet(req(caminho), ctx(["..", "admin"]));
      expect(res.status, caminho).toBe(400);
      conferirCabecalhosSeguranca(res);
    }
    expect(estado.authUserCalls).toBe(0);
    expect(estado.fetchMock).not.toHaveBeenCalled();

    // Normalização do NextRequest tira o prefixo do console: nunca vira 200.
    const normalizado = await consoleGet(req("/app/expedicao/console/%2e%2e/admin"));
    expect(normalizado.status).toBe(404);
    expect(estado.fetchMock).not.toHaveBeenCalled();
  });

  it("validarCaminhoConsole cobre dot-segments, params decodificados, tamanho e classificação", () => {
    expect(validarCaminhoConsole(PREFIXO_PORTA_CONSOLE_EMBER)).toMatchObject({
      ok: true,
      ehDocumento: true,
      caminhoUpstream: "/index.html",
    });
    expect(validarCaminhoConsole(`${PREFIXO_PORTA_CONSOLE_EMBER}/`)).toMatchObject({
      ok: true,
      ehDocumento: true,
    });
    expect(validarCaminhoConsole(`${PREFIXO_PORTA_CONSOLE_EMBER}/pedidos/42`)).toMatchObject({
      ok: true,
      ehDocumento: true,
      caminhoUpstream: "/index.html",
    });
    expect(
      validarCaminhoConsole(`${PREFIXO_PORTA_CONSOLE_EMBER}/assets/app-1234abcd.js`, [
        "assets",
        "app-1234abcd.js",
      ]),
    ).toMatchObject({
      ok: true,
      ehDocumento: false,
      assetHasheado: true,
      caminhoUpstream: "/assets/app-1234abcd.js",
    });
    expect(
      validarCaminhoConsole(`${PREFIXO_PORTA_CONSOLE_EMBER}/assets/app.js`, ["assets", "app.js"]),
    ).toMatchObject({ ok: true, ehDocumento: false, assetHasheado: false });

    expect(validarCaminhoConsole(`${PREFIXO_PORTA_CONSOLE_EMBER}/../x`)).toEqual({ ok: false, status: 400 });
    expect(validarCaminhoConsole(`${PREFIXO_PORTA_CONSOLE_EMBER}/a/./b`)).toEqual({ ok: false, status: 400 });
    expect(validarCaminhoConsole(`${PREFIXO_PORTA_CONSOLE_EMBER}/%2e%2e/x`)).toEqual({ ok: false, status: 400 });
    expect(validarCaminhoConsole(`${PREFIXO_PORTA_CONSOLE_EMBER}/a\\b`)).toEqual({ ok: false, status: 400 });
    expect(validarCaminhoConsole(`${PREFIXO_PORTA_CONSOLE_EMBER}/a`, ["..", "a"])).toEqual({
      ok: false,
      status: 400,
    });
    expect(validarCaminhoConsole(`${PREFIXO_PORTA_CONSOLE_EMBER}/a`, ["a/../b"])).toEqual({
      ok: false,
      status: 400,
    });
    expect(validarCaminhoConsole("/app/expedicao/outro")).toEqual({ ok: false, status: 404 });
    expect(validarCaminhoConsole(`${PREFIXO_PORTA_CONSOLE_EMBER}/${"a".repeat(600)}`)).toEqual({
      ok: false,
      status: 414,
    });
    expect(validarCaminhoConsole(`${PREFIXO_PORTA_CONSOLE_EMBER}/${"a/".repeat(40)}`)).toEqual({
      ok: false,
      status: 414,
    });
  });

  it("caminho longo demais → 414 sem proxy", async () => {
    const res = await subGet(
      req(`${PREFIXO_PORTA_CONSOLE_EMBER}/${"a".repeat(600)}`),
      ctx(["a".repeat(600)]),
    );
    expect(res.status).toBe(414);
    expect(await res.text()).toBe("URI longa demais.");
    conferirCabecalhosSeguranca(res);
    expect(estado.fetchMock).not.toHaveBeenCalled();
  });
});

describe("PUBLIC_PATHS da porta do console", () => {
  it("libera só /app/expedicao/console e subcaminhos seguros", () => {
    expect(isPublicPath("/app/expedicao/console")).toBe(true);
    expect(isPublicPath("/app/expedicao/console/")).toBe(true);
    expect(isPublicPath("/app/expedicao/console/pedidos")).toBe(true);
    expect(isPublicPath("/app/expedicao/console/assets/app-1234abcd.js")).toBe(true);

    expect(isPublicPath("/app/expedicao")).toBe(false);
    expect(isPublicPath("/app/expedicao/consolex")).toBe(false);
    expect(isPublicPath("/app/expedicao/console/../admin")).toBe(false);
    expect(isPublicPath("/app/expedicao/console/%2e%2e/admin")).toBe(false);
    expect(isPublicPath("/app/expedicao/console/a%2fb")).toBe(false);
    expect(isPublicPath("/app/expedicao/console/a\\b")).toBe(false);
    expect(isPublicPath("/app/expedicao/console//a")).toBe(false);
    expect(isPublicPath("/app/expedicao/console/a/../b")).toBe(false);
  });
});

describe("logout único — revogação do opaco derruba o BFF do console", () => {
  it("sessão opaca válida responde 200 no context; após revogação do usuário responde 401", async () => {
    prepararOrg();
    prepararMembro("manager");
    seedSessao(TOKEN_A);
    const cookie = `nexus_session=${TOKEN_A}`;

    const antes = await contextGet(
      req("/api/v1/expedicao/console/context", { headers: { cookie } }),
    );
    expect(antes.status).toBe(200);

    await revogarSessoesConsoleDoUsuario(USER_A, "logout");
    const row = estado.tables.expedicao_console_sessoes![0]!;
    expect(row.revogado_em).toBeTruthy();
    expect(row.revogado_motivo).toBe("logout");

    const depois = await contextGet(
      req("/api/v1/expedicao/console/context", { headers: { cookie } }),
    );
    expect(depois.status).toBe(401);
    expect(depois.headers.get("cache-control")).toBe("no-store");
  });

  it("a revogação atinge todas as sessões ativas do usuário e não toca as já revogadas", async () => {
    const r1 = seedSessao(TOKEN_A);
    const r2 = seedSessao("B".repeat(43));
    const r3 = seedSessao("C".repeat(43), {
      revogado_em: "2026-12-30T00:00:00.000Z",
      revogado_motivo: "logout_anterior",
    });
    await revogarSessoesConsoleDoUsuario(USER_A, "logout");
    expect(r1.revogado_em).toBeTruthy();
    expect(r2.revogado_em).toBeTruthy();
    expect(r3.revogado_motivo).toBe("logout_anterior");
  });
});
