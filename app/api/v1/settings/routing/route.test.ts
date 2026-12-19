/**
 * B-6 — PATCH /api/v1/settings/routing:
 *  - trava de papel manager+ (abaixo disso 401/403 sem escrita/auditoria);
 *  - rate limit 30/60s por org+usuário (429 rate_limited sem efeito);
 *  - manager/admin gravam merge não-destrutivo e auditam routing.config_changed;
 *  - default do schema é manual.
 */
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  requireRole: vi.fn(),
  checkRateLimit: vi.fn(),
  audit: vi.fn(),
  createAdminClient: vi.fn(),
  createClient: vi.fn(),
}));

vi.mock("@/lib/auth/require-role", () => ({ requireRole: mocks.requireRole }));
vi.mock("@/lib/ai/dispatcher/rate-limit", () => ({ checkRateLimit: mocks.checkRateLimit }));
vi.mock("@/lib/audit", () => ({ audit: mocks.audit }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: mocks.createAdminClient }));
vi.mock("@/lib/supabase/server", () => ({ createClient: mocks.createClient }));

import { GET, PATCH } from "./route";
import { routingConfigSchema } from "@/lib/schemas/routing";

const ORG = "11111111-1111-4111-8111-111111111111";
const USER = "22222222-2222-4222-8222-222222222222";

function authOk(role: string) {
  return {
    ok: true as const,
    user: { id: USER },
    org: { orgId: ORG, role, name: "Org" },
  };
}

type AdminEstado = {
  settings: Record<string, unknown>;
  updates: unknown[];
  updatesFiltros: unknown[][];
};

function adminFake(estado: AdminEstado) {
  return {
    from: (tabela: string) => {
      const filtros: unknown[][] = [];
      const chain: Record<string, unknown> = {};
      chain.select = () => chain;
      chain.eq = (...args: unknown[]) => {
        filtros.push(args);
        return chain;
      };
      chain.maybeSingle = async () => {
        if (tabela === "organizations") {
          return { data: { settings: estado.settings }, error: null };
        }
        return { data: null, error: null };
      };
      chain.update = (v: unknown) => {
        estado.updates.push(v);
        estado.updatesFiltros.push(filtros);
        return chain;
      };
      chain.then = (resolve: (v: unknown) => unknown) =>
        Promise.resolve({ data: null, error: null }).then(resolve);
      return chain;
    },
  };
}

function patchReq(body: unknown): NextRequest {
  return new NextRequest("http://localhost/api/v1/settings/routing", {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

let estado: AdminEstado;

beforeEach(() => {
  vi.clearAllMocks();
  estado = {
    settings: {
      outra_chave: "preservar",
      visibility_mode: "all",
      routing: { mode: "manual", max_retries: 5, backoff_seconds: 60 },
    },
    updates: [],
    updatesFiltros: [],
  };
  mocks.requireRole.mockResolvedValue(authOk("manager") as never);
  mocks.checkRateLimit.mockResolvedValue({
    allowed: true,
    count: 1,
    limit: 30,
    window_sec: 60,
  } as never);
  mocks.createAdminClient.mockReturnValue(adminFake(estado) as never);
  mocks.createClient.mockResolvedValue(adminFake(estado) as never);
  mocks.audit.mockResolvedValue(undefined as never);
});

describe("GET /api/v1/settings/routing — default manual", () => {
  it("org sem settings.routing responde mode manual", async () => {
    estado.settings = { visibility_mode: "all" };
    const res = await GET(new NextRequest("http://localhost/api/v1/settings/routing"));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { data: { mode: string } };
    expect(body.data.mode).toBe("manual");
  });
});

describe("PATCH /api/v1/settings/routing — papéis abaixo de manager", () => {
  it.each(["agent", "vendedor", "ai_operator", "viewer"])(
    "%s recebe 403 sem escrita/auditoria/rate-limit",
    async (role) => {
      mocks.requireRole.mockResolvedValue({
        ok: false,
        response: new Response(JSON.stringify({ error: { code: "forbidden" } }), { status: 403 }),
      } as never);
      const res = await PATCH(patchReq({ mode: "round_robin" }));
      expect(res.status).toBe(403);
      expect(mocks.requireRole).toHaveBeenCalledWith(
        "manager",
        expect.objectContaining({ resource: "settings_routing" }),
      );
      expect(mocks.checkRateLimit).not.toHaveBeenCalled();
      expect(mocks.createAdminClient).not.toHaveBeenCalled();
      expect(estado.updates).toEqual([]);
      expect(mocks.audit).not.toHaveBeenCalled();
      expect(role).toBeTruthy();
    },
  );

  it("sem sessão recebe 401 sem escrita/auditoria", async () => {
    mocks.requireRole.mockResolvedValue({
      ok: false,
      response: new Response(JSON.stringify({ error: { code: "unauthenticated" } }), {
        status: 401,
      }),
    } as never);
    const res = await PATCH(patchReq({ mode: "round_robin" }));
    expect(res.status).toBe(401);
    expect(estado.updates).toEqual([]);
    expect(mocks.audit).not.toHaveBeenCalled();
  });
});

describe("PATCH /api/v1/settings/routing — manager/admin", () => {
  it.each(["manager", "admin"])("%s grava merge não-destrutivo e audita", async (role) => {
    mocks.requireRole.mockResolvedValue(authOk(role) as never);
    const res = await PATCH(
      patchReq({ mode: "round_robin", max_retries: 3, backoff_seconds: 30 }),
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as { data: { mode: string; max_retries: number } };
    expect(body.data.mode).toBe("round_robin");
    expect(body.data.max_retries).toBe(3);

    expect(estado.updates).toEqual([
      {
        settings: {
          outra_chave: "preservar",
          visibility_mode: "all",
          routing: { mode: "round_robin", max_retries: 3, backoff_seconds: 30 },
        },
      },
    ]);
    // update filtrado pela org da sessão
    expect(estado.updatesFiltros[0]).toContainEqual(["id", ORG]);

    expect(mocks.checkRateLimit).toHaveBeenCalledWith(
      `routing-config:${ORG}:${USER}`,
      30,
      60,
    );
    expect(mocks.audit).toHaveBeenCalledTimes(1);
    expect(mocks.audit.mock.calls[0]?.[0]).toMatchObject({
      action: "routing.config_changed",
      actorUserId: USER,
      organizationId: ORG,
      resourceType: "organization",
      resourceId: ORG,
      requestId: expect.any(String),
      metadata: {
        papel: role,
        routing: { mode: "round_robin", max_retries: 3, backoff_seconds: 30 },
      },
    });
  });

  it("mantém visibility_mode quando não vem no corpo e a altera quando vem", async () => {
    const res = await PATCH(patchReq({ mode: "round_robin", visibility_mode: "own" }));
    expect(res.status).toBe(200);
    expect(estado.updates[0]).toMatchObject({
      settings: {
        outra_chave: "preservar",
        visibility_mode: "own",
        routing: { mode: "round_robin", max_retries: 5, backoff_seconds: 60 },
      },
    });
    expect(mocks.audit.mock.calls[0]?.[0]).toMatchObject({
      metadata: expect.objectContaining({ visibility_mode: "own" }),
    });
  });
});

describe("PATCH /api/v1/settings/routing — rate limit", () => {
  it("acima de 30/60s recebe 429 rate_limited sem escrita/auditoria", async () => {
    mocks.checkRateLimit.mockResolvedValue({
      allowed: false,
      count: 31,
      limit: 30,
      window_sec: 60,
    } as never);
    const res = await PATCH(patchReq({ mode: "round_robin" }));
    expect(res.status).toBe(429);
    const body = (await res.json()) as { error: { code: string } };
    expect(body.error.code).toBe("rate_limited");
    expect(mocks.checkRateLimit).toHaveBeenCalledWith(
      `routing-config:${ORG}:${USER}`,
      30,
      60,
    );
    expect(mocks.createAdminClient).not.toHaveBeenCalled();
    expect(estado.updates).toEqual([]);
    expect(mocks.audit).not.toHaveBeenCalled();
  });
});

describe("schema de roteamento", () => {
  it("default do modo é manual", () => {
    expect(routingConfigSchema.parse({}).mode).toBe("manual");
  });
});
