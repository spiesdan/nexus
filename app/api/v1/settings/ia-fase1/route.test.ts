import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const requireRole = vi.hoisted(() => vi.fn());
const createClient = vi.hoisted(() => vi.fn());
const createAdminClient = vi.hoisted(() => vi.fn());
const audit = vi.hoisted(() => vi.fn());

vi.mock("@/lib/auth/require-role", () => ({ requireRole }));
vi.mock("@/lib/supabase/server", () => ({ createClient }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient }));
vi.mock("@/lib/audit", () => ({ audit }));

const ORG_ID = "11111111-1111-4111-8111-111111111111";
const USER_ID = "22222222-2222-4222-8222-222222222222";

function req(body?: unknown, method = "PATCH"): NextRequest {
  return new NextRequest("http://x/api/v1/settings/ia-fase1", {
    method,
    ...(body !== undefined
      ? { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }
      : {}),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  requireRole.mockResolvedValue({
    ok: true,
    org: { orgId: ORG_ID, name: "Org", role: "manager" },
    user: { id: USER_ID },
  });
});

describe("/api/v1/settings/ia-fase1", () => {
  it("GET devolve flags desligadas por padrão", async () => {
    createClient.mockResolvedValue({
      from: () => {
        const b = {
          select: () => b,
          eq: () => b,
          maybeSingle: async () => ({ data: { settings: {} }, error: null }),
        };
        return b;
      },
    });
    const { GET } = await import("./route");
    const res = await GET(req(undefined, "GET"));
    expect(res.status).toBe(200);
    expect(((await res.json()) as { data: unknown }).data).toEqual({ o01: false, o02: false, o08: false });
    expect(requireRole).toHaveBeenCalledWith("viewer", expect.objectContaining({ resource: "settings_ia_fase1" }));
  });

  it("PATCH exige manager, mescla settings, salva só a org ativa e audita", async () => {
    const update = vi.fn(() => ({ eq: async () => ({ error: null }) }));
    const admin = {
      from: () => ({
        select: () => ({
          eq: () => ({
            maybeSingle: async () => ({
              data: { settings: { outro: 1, ia_fase1: { o01: false, o02: false, o08: false } } },
              error: null,
            }),
          }),
        }),
        update,
      }),
    };
    createAdminClient.mockReturnValue(admin);
    const { PATCH } = await import("./route");
    const res = await PATCH(req({ o08: true }));
    expect(res.status).toBe(200);
    expect(requireRole).toHaveBeenCalledWith("manager", expect.objectContaining({ resource: "settings_ia_fase1" }));
    expect(update).toHaveBeenCalledWith({
      settings: { outro: 1, ia_fase1: { o01: false, o02: false, o08: true } },
    });
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "ia_fase1.config_changed",
        actorUserId: USER_ID,
        organizationId: ORG_ID,
        metadata: { flags: { o01: false, o02: false, o08: true } },
      }),
    );
  });

  it("PATCH vazio ou com chave extra é 400/422 sem escrita", async () => {
    const update = vi.fn();
    createAdminClient.mockReturnValue({ from: () => ({ select: vi.fn(), update }) });
    const { PATCH } = await import("./route");
    expect((await PATCH(req({}))).status).toBe(400);
    expect((await PATCH(req({ o01: true, organization_id: "x" }))).status).toBe(422);
    expect(update).not.toHaveBeenCalled();
  });

  it("GET/PATCH negados pelo requireRole não consultam dados", async () => {
    requireRole.mockResolvedValue({
      ok: false,
      response: new Response(JSON.stringify({ error: { code: "forbidden_role" } }), { status: 403 }),
    });
    const { GET, PATCH } = await import("./route");
    expect((await GET(req(undefined, "GET"))).status).toBe(403);
    expect((await PATCH(req({ o01: true }))).status).toBe(403);
    expect(createAdminClient).not.toHaveBeenCalled();
  });
});
