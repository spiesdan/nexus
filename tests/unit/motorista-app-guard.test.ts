import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { formatoDeTokenValido, hashDaCredencial } from "@/lib/motorista-app/credencial";

const serviceRole = { value: true };
const billing = { killSwitchGate: false, bloqueia: false };
const rate = { allowed: true };
const banco: Record<string, unknown> = {};

vi.mock("@/lib/audit", () => ({
  isServiceRoleConfigured: () => serviceRole.value,
  audit: vi.fn(async () => undefined),
}));
vi.mock("@/lib/billing/config", () => ({
  lerConfiguracaoBilling: () => ({ killSwitchGate: billing.killSwitchGate }),
}));
vi.mock("@/lib/ai/dispatcher/rate-limit", () => ({
  checkRateLimit: vi.fn(async () => ({
    allowed: rate.allowed,
    count: 1,
    limit: 600,
    window_sec: 60,
  })),
}));
vi.mock("@/lib/logger", () => ({
  logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() },
}));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => fakeAdmin(),
}));

function fakeAdmin() {
  let tabelaAtual = "";
  const builder: Record<string, unknown> = {};
  const encadear = () => builder;
  for (const m of ["select", "eq", "is", "gt", "order", "limit", "update"]) {
    builder[m] = (...args: unknown[]) => {
      if (m === "eq" && args[0] === "organization_id") return builder;
      return encadear();
    };
  }
  builder.from = (t: string) => {
    tabelaAtual = t;
    return builder;
  };
  builder.maybeSingle = async () => ({ data: banco[tabelaAtual] ?? null, error: null });
  builder.then = (resolve: (v: unknown) => void) =>
    resolve({ data: null, error: null, allowed: true });
  builder.rpc = async () => ({ data: billing.bloqueia, error: null });
  return builder;
}

import { requireMotoristaApp } from "@/lib/motorista-app/guard";

const TOKEN = "ndm_ab12cd34_" + "A".repeat(43);
const HASH = hashDaCredencial(TOKEN);
const ORG = "11111111-1111-4111-8111-111111111111";
const USER = "22222222-2222-4222-8222-222222222222";
const DRIVER = "33333333-3333-4333-8333-333333333333";

function req(headers: Record<string, string> = {}) {
  return new NextRequest("http://localhost/api/v1/motorista-app/drivers/me", { headers });
}

function credencial(over: Record<string, unknown> = {}) {
  return {
    id: "44444444-4444-4444-8444-444444444444",
    organization_id: ORG,
    user_id: USER,
    driver_id: DRIVER,
    scope: "motorista:app",
    expires_at: new Date(Date.now() + 60_000).toISOString(),
    revoked_at: null,
    last_seen_at: new Date().toISOString(),
    ...over,
  };
}

beforeEach(() => {
  serviceRole.value = true;
  billing.killSwitchGate = false;
  billing.bloqueia = false;
  rate.allowed = true;
  for (const k of Object.keys(banco)) delete banco[k];
  banco.motorista_app_credentials = credencial();
  banco.user_organizations = { role: "motorista" };
  banco.fleet_drivers = { id: DRIVER, nome: "Ana", telefone: null };
  banco.organizations = {
    id: ORG,
    display_name: "Org",
    timezone: "America/Sao_Paulo",
    locale: "pt-BR",
    status: "active",
  };
});

describe("requireMotoristaApp", () => {
  it("formato válido e contexto completo", async () => {
    expect(formatoDeTokenValido(TOKEN)).toBe(true);
    const auth = await requireMotoristaApp(req({ authorization: `Bearer ${TOKEN}` }), {
      requestId: "r1",
    });
    expect(auth.ok).toBe(true);
    if (auth.ok) {
      expect(auth.ctx.organizationId).toBe(ORG);
      expect(auth.ctx.driverId).toBe(DRIVER);
      expect(auth.ctx.userId).toBe(USER);
      expect(auth.ctx.tokenHash).toBe(HASH);
    }
  });

  it("sem Bearer, cookie, nod_ ou token malformado → 401 sem Set-Cookie", async () => {
    const casos: Array<Record<string, string>> = [
      {},
      { cookie: "sb-nexus-auth=abc" },
      { authorization: "Bearer nod_ab12cd34_segredo" },
      { authorization: "Bearer ndm_invalido" },
    ];
    for (const headers of casos) {
      const auth = await requireMotoristaApp(req(headers), { requestId: "r1" });
      expect(auth.ok).toBe(false);
      if (!auth.ok) {
        expect(auth.response.status).toBe(401);
        expect(auth.response.headers.get("cache-control")).toBe("no-store");
        expect(auth.response.headers.get("set-cookie")).toBeNull();
      }
    }
  });

  it("sem service role → 500; rate limit → 429 com Retry-After", async () => {
    serviceRole.value = false;
    const sem = await requireMotoristaApp(req({ authorization: `Bearer ${TOKEN}` }), {
      requestId: "r1",
    });
    expect(sem.ok).toBe(false);
    if (!sem.ok) expect(sem.response.status).toBe(500);

    serviceRole.value = true;
    rate.allowed = false;
    const limitado = await requireMotoristaApp(req({ authorization: `Bearer ${TOKEN}` }), {
      requestId: "r1",
    });
    expect(limitado.ok).toBe(false);
    if (!limitado.ok) {
      expect(limitado.response.status).toBe(429);
      expect(limitado.response.headers.get("retry-after")).not.toBeNull();
    }
  });

  it("revogado, expirado e escopo errado têm códigos estáveis", async () => {
    banco.motorista_app_credentials = credencial({ revoked_at: new Date().toISOString() });
    let auth = await requireMotoristaApp(req({ authorization: `Bearer ${TOKEN}` }), {
      requestId: "r1",
    });
    expect(!auth.ok && (await auth.response.json()).error.code).toBe("token_revoked");

    banco.motorista_app_credentials = credencial({
      expires_at: new Date(Date.now() - 1000).toISOString(),
    });
    auth = await requireMotoristaApp(req({ authorization: `Bearer ${TOKEN}` }), {
      requestId: "r1",
    });
    expect(!auth.ok && (await auth.response.json()).error.code).toBe("token_expired");

    banco.motorista_app_credentials = credencial({ scope: "outro" });
    auth = await requireMotoristaApp(req({ authorization: `Bearer ${TOKEN}` }), {
      requestId: "r1",
    });
    expect(!auth.ok && auth.response.status).toBe(403);
  });

  it("nega ao vivo: papel ≠ motorista, motorista desvinculado, org suspensa e billing", async () => {
    banco.user_organizations = { role: "admin" };
    let auth = await requireMotoristaApp(req({ authorization: `Bearer ${TOKEN}` }), {
      requestId: "r1",
    });
    expect(!auth.ok && (await auth.response.json()).error.code).toBe("forbidden_role");

    banco.user_organizations = { role: "motorista" };
    banco.fleet_drivers = null;
    auth = await requireMotoristaApp(req({ authorization: `Bearer ${TOKEN}` }), {
      requestId: "r1",
    });
    expect(!auth.ok && (await auth.response.json()).error.code).toBe("driver_not_linked");

    banco.fleet_drivers = { id: DRIVER, nome: "Ana", telefone: null };
    banco.organizations = { ...(banco.organizations as object), status: "suspended" };
    auth = await requireMotoristaApp(req({ authorization: `Bearer ${TOKEN}` }), {
      requestId: "r1",
    });
    expect(!auth.ok && (await auth.response.json()).error.code).toBe("tenant_suspended");

    banco.organizations = { ...(banco.organizations as object), status: "active" };
    billing.killSwitchGate = true;
    billing.bloqueia = true;
    auth = await requireMotoristaApp(req({ authorization: `Bearer ${TOKEN}` }), {
      requestId: "r1",
    });
    expect(!auth.ok && (await auth.response.json()).error.code).toBe("tenant_suspended");
  });
});
