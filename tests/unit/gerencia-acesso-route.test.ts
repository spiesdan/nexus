/**
 * GET /api/v1/gerencia/acesso (Gerência · Fase 1).
 * 200 só dono; 403 admin não-dono/outra org/platform_admin; 401 sem sessão.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

import { loadAuthUser, mfaEmDivida, resolveActiveOrg } from "@/lib/auth/server";
import { createClient } from "@/lib/supabase/server";
import type { AuthUser, Role } from "@/lib/auth/types";

vi.mock("@/lib/auth/server", () => ({
  loadAuthUser: vi.fn(),
  resolveActiveOrg: vi.fn(),
  mfaEmDivida: vi.fn(async () => false),
}));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));

const USER_ID = "11111111-1111-4111-8111-111111111111";
const ORG_ID = "22222222-2222-4222-8222-222222222222";

function preparar(opts: { role?: Role | null; platformAdmin?: boolean; owner?: boolean } = {}) {
  const role = opts.role === undefined ? "admin" : opts.role;
  const user: AuthUser | null =
    role !== null || opts.platformAdmin
      ? {
          id: USER_ID,
          email: "u@example.com",
          full_name: null,
          avatar_url: null,
          is_platform_admin: opts.platformAdmin ?? false,
          idioma: "pt-BR" as const,
          organizations: role
            ? [{ organization_id: ORG_ID, organization_name: "Org", role }]
            : [],
        }
      : null;
  vi.mocked(loadAuthUser).mockResolvedValue(user);
  vi.mocked(resolveActiveOrg).mockResolvedValue(
    role ? { orgId: ORG_ID, name: "Org", role } : null,
  );
  vi.mocked(createClient).mockResolvedValue({
    rpc: vi.fn(async () => ({ data: opts.owner ?? false, error: null })),
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
  } as any);
}

function req() {
  return new NextRequest("http://localhost/api/v1/gerencia/acesso", { method: "GET" });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(mfaEmDivida).mockResolvedValue(false);
});

describe("GET /api/v1/gerencia/acesso", () => {
  it("200 só para o dono: { ok, data: { owner: true } }", async () => {
    preparar({ owner: true });
    const { GET } = await import("@/app/api/v1/gerencia/acesso/route");
    const res = await GET(req());
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toEqual({ data: { owner: true } });
    expect(res.headers.get("x-request-id")).toBeTruthy();
  });

  it("403 para admin não-dono, platform_admin e outra org", async () => {
    const { GET } = await import("@/app/api/v1/gerencia/acesso/route");
    for (const opts of [
      { role: "admin" as Role, owner: false },
      { role: "admin" as Role, platformAdmin: true, owner: false },
      { role: "manager" as Role, owner: false },
    ]) {
      preparar(opts);
      const res = await GET(req());
      expect(res.status).toBe(403);
      const body = await res.json();
      expect(body.error.code).toBe("forbidden_role");
    }
  });

  it("401 sem sessão", async () => {
    preparar({ role: null });
    const { GET } = await import("@/app/api/v1/gerencia/acesso/route");
    const res = await GET(req());
    expect(res.status).toBe(401);
    expect((await res.json()).error.code).toBe("unauthenticated");
  });
});
