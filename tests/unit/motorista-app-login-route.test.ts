import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const ORG = "11111111-1111-4111-8111-111111111111";
const USER = "22222222-2222-4222-8222-222222222222";
const DRIVER = "33333333-3333-4333-8333-333333333333";

const estado = {
  signIn: {
    data: { user: { id: USER }, session: { access_token: "x" } },
    error: null as null | { message: string },
  },
  fatores: { totp: [] as Array<{ status: string }>, all: [] as Array<{ factor_type: string; status: string }> },
  listas: {} as Record<string, unknown[]>,
  unicos: {} as Record<string, unknown>,
  inseridos: [] as Record<string, unknown>[],
  rateLogin: false,
  contaBloqueada: false,
  registrarFalha: vi.fn(),
  signOut: vi.fn(),
};

vi.mock("next/headers", () => ({
  headers: async () => new Headers(),
  cookies: async () => ({ getAll: () => [], set: () => undefined }),
}));
vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({
    auth: {
      signInWithPassword: vi.fn(async () => estado.signIn),
      mfa: {
        listFactors: vi.fn(async () => ({ data: estado.fatores })),
      },
      signOut: vi.fn(async () => {
        estado.signOut();
        return { error: null };
      }),
    },
  }),
}));
vi.mock("@/lib/env", () => ({
  env: {
    NEXT_PUBLIC_SUPABASE_URL: "http://supabase.local",
    NEXT_PUBLIC_SUPABASE_ANON_KEY: "anon-key",
  },
}));
vi.mock("@/lib/audit", () => ({
  audit: vi.fn(async () => undefined),
  hashEmail: (e: string) => `hash:${e}`,
  isServiceRoleConfigured: () => true,
}));
vi.mock("@/lib/auth/rate-limit", () => ({
  AUTH_LIMITS: { login: { ip: 60, id: 5, windowSec: 300 } },
  authRateLimited: vi.fn(async () => estado.rateLogin),
  contaBloqueadaPorFalhas: vi.fn(async () => estado.contaBloqueada),
  registrarFalhaDeLogin: vi.fn(async () => {
    estado.registrarFalha();
  }),
}));
vi.mock("@/lib/ai/dispatcher/rate-limit", () => ({
  checkRateLimit: vi.fn(async () => ({ allowed: true, count: 1, limit: 60, window_sec: 3600 })),
}));
vi.mock("@/lib/billing/config", () => ({
  lerConfiguracaoBilling: () => ({ killSwitchGate: false }),
}));
vi.mock("@/lib/legal/controlador", () => ({
  controladorDaInstalacao: () => ({ name: "Operadora Exemplo" }),
  controladorDaInstalacaoCompleto: () => true,
}));
vi.mock("@/lib/logger", () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => fakeAdmin() }));

function fakeAdmin() {
  let tabela = "";
  let op = "select";
  let payload: unknown = null;
  const b: Record<string, unknown> = {};
  const chain = () => b;
  b.from = (t: string) => {
    tabela = t;
    op = "select";
    payload = null;
    return b;
  };
  for (const m of ["select", "eq", "is", "gt", "order", "limit"]) {
    b[m] = () => chain();
  }
  b.insert = (p: unknown) => {
    op = "insert";
    payload = p;
    estado.inseridos.push(p as Record<string, unknown>);
    return b;
  };
  b.update = (p: unknown) => {
    op = "update";
    payload = p;
    return b;
  };
  b.maybeSingle = async () => ({ data: estado.unicos[tabela] ?? null, error: null });
  b.single = async () => ({
    data: op === "insert" ? { id: "cred-1", ...(payload as object) } : (estado.unicos[tabela] ?? null),
    error: null,
  });
  b.then = (resolve: (v: unknown) => void) => {
    if (op === "insert") return resolve({ data: null, error: null });
    if (op === "update") return resolve({ data: null, error: null });
    return resolve({ data: estado.listas[tabela] ?? [], error: null });
  };
  return b;
}

import { POST } from "@/app/api/v1/motorista-app/drivers/login/route";

function req(body: Record<string, unknown>) {
  return new NextRequest("http://localhost/api/v1/motorista-app/drivers/login", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  estado.signIn = {
    data: { user: { id: USER }, session: { access_token: "x" } },
    error: null,
  };
  estado.fatores = { totp: [], all: [] };
  estado.listas = {
    user_organizations: [{ organization_id: ORG, role: "motorista" }],
    motorista_app_credentials: [],
  };
  estado.unicos = {
    fleet_drivers: { id: DRIVER, nome: "Ana", telefone: "5511999999999", user_id: USER, ativo: true },
    organizations: {
      id: ORG,
      display_name: "Org",
      timezone: "America/Sao_Paulo",
      locale: "pt-BR",
      status: "active",
    },
  };
  estado.inseridos = [];
  estado.rateLogin = false;
  estado.contaBloqueada = false;
  estado.signOut.mockClear();
  estado.registrarFalha.mockClear();
});

describe("POST /api/v1/motorista-app/drivers/login", () => {
  it("papel motorista + vínculo ativo: emite ndm_, TTL 12h e nenhum Set-Cookie", async () => {
    const res = await POST(req({ email: "ana@exemplo.com", password: "senha-forte-123" }));
    expect(res.status).toBe(201);
    expect(res.headers.get("set-cookie")).toBeNull();
    expect(res.headers.get("cache-control")).toBe("no-store");
    const body = (await res.json()) as {
      data: {
        token: string;
        token_type: string;
        expires_at: string;
        driver: { id: string };
        organization: { id: string };
      };
    };
    expect(body.data.token).toMatch(/^ndm_[0-9a-f]{8}_[A-Za-z0-9_-]{43}$/);
    expect(body.data.token_type).toBe("Bearer");
    expect(body.data.driver.id).toBe(DRIVER);
    expect(body.data.organization.id).toBe(ORG);
    const ttl = Date.parse(body.data.expires_at) - Date.now();
    expect(ttl).toBeGreaterThan(11.9 * 3600 * 1000);
    expect(ttl).toBeLessThanOrEqual(12 * 3600 * 1000 + 2000);
    expect(estado.inseridos).toHaveLength(1);
    expect(estado.inseridos[0]).toMatchObject({
      organization_id: ORG,
      user_id: USER,
      driver_id: DRIVER,
      scope: "motorista:app",
    });
    expect(JSON.stringify(estado.inseridos[0])).not.toContain(body.data.token);
    expect(estado.signOut).toHaveBeenCalled();
  });

  it("recusa no servidor qualquer papel diferente de motorista", async () => {
    estado.listas.user_organizations = [];
    const res = await POST(req({ email: "admin@exemplo.com", password: "senha-forte-123" }));
    expect(res.status).toBe(403);
    const body = (await res.json()) as { error: { code: string } };
    expect(body.error.code).toBe("forbidden_role");
    expect(estado.inseridos).toHaveLength(0);
    expect(res.headers.get("set-cookie")).toBeNull();
  });

  it("conta motorista sem vínculo ativo em fleet_drivers → driver_not_linked", async () => {
    estado.unicos.fleet_drivers = null;
    const res = await POST(req({ email: "ana@exemplo.com", password: "senha-forte-123" }));
    expect(res.status).toBe(403);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe("driver_not_linked");
    expect(estado.inseridos).toHaveLength(0);
  });

  it("senha errada é 401 uniforme, registra falha e não emite token", async () => {
    estado.signIn = { data: null as never, error: { message: "Invalid login credentials" } };
    const res = await POST(req({ email: "ana@exemplo.com", password: "errada" }));
    expect(res.status).toBe(401);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe("invalid_credentials");
    expect(estado.registrarFalha).toHaveBeenCalled();
    expect(estado.inseridos).toHaveLength(0);
  });

  it("MFA verificada → mfa_required sem token", async () => {
    estado.fatores = { totp: [{ status: "verified" }], all: [] };
    const res = await POST(req({ email: "ana@exemplo.com", password: "senha-forte-123" }));
    expect(res.status).toBe(403);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe("mfa_required");
    expect(estado.inseridos).toHaveLength(0);
    expect(estado.signOut).toHaveBeenCalled();
  });

  it("lockout compartilhado → 429 com Retry-After", async () => {
    estado.contaBloqueada = true;
    const res = await POST(req({ email: "ana@exemplo.com", password: "senha-forte-123" }));
    expect(res.status).toBe(429);
    expect(res.headers.get("retry-after")).toBe("300");
    expect(estado.inseridos).toHaveLength(0);
  });
});
