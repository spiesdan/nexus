/**
 * Gerência Fase 1 — admin não rebaixa nem revoga o dono da organização:
 * PATCH role e POST revoke → 409 state_conflict, sem write e sem audit de
 * mudança (o trigger em user_organizations é o backstop).
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

import { loadAuthUser, resolveActiveOrg } from "@/lib/auth/server";
import { audit } from "@/lib/audit";
import { createClient } from "@/lib/supabase/server";
import type { AuthUser } from "@/lib/auth/types";

vi.mock("@/lib/auth/server", () => ({
  loadAuthUser: vi.fn(),
  resolveActiveOrg: vi.fn(),
  mfaEmDivida: vi.fn(async () => false),
}));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/audit", () => ({
  audit: vi.fn(async () => undefined),
  isServiceRoleConfigured: () => false,
  hashEmail: (e: string) => e,
}));

const ADMIN_ID = "11111111-1111-4111-8111-111111111111";
const OWNER_ID = "33333333-3333-4333-8333-333333333333";
const MEMBERSHIP_ID = "44444444-4444-4444-8444-444444444444";
const ORG_ID = "22222222-2222-4222-8222-222222222222";

interface Estado {
  target: { id: string; user_id: string; role: string; revoked_at: string | null };
  adminCount: number;
  ownerUserId: string | null;
  updates: Array<Record<string, unknown>>;
}

function stub(state: Estado) {
  return {
    from: (table: string) => {
      if (table === "organizations") {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: () => Promise.resolve({ data: { owner_user_id: state.ownerUserId }, error: null }),
            }),
          }),
        };
      }
      if (table !== "user_organizations") throw new Error(`unexpected table ${table}`);
      return {
        select: (_c: string, opts?: { count?: string }) => {
          if (opts?.count) {
            const chain = {
              eq: () => chain,
              is: () => Promise.resolve({ count: state.adminCount, error: null }),
            };
            return chain;
          }
          const chain = {
            eq: () => chain,
            maybeSingle: () => Promise.resolve({ data: state.target, error: null }),
          };
          return chain;
        },
        update: (values: Record<string, unknown>) => ({
          eq: () => {
            state.updates.push(values);
            return Promise.resolve({ error: null });
          },
        }),
      };
    },
    rpc: async (fn: string) =>
      fn === "fn_user_role_in_org" ? { data: "admin", error: null } : { data: null, error: null },
  };
}

function adminSession(state: Estado) {
  const user: AuthUser = {
    id: ADMIN_ID,
    email: "admin@example.com",
    full_name: null,
    avatar_url: null,
    is_platform_admin: false,
    idioma: "pt-BR",
    organizations: [{ organization_id: ORG_ID, organization_name: "Org", role: "admin" }],
  };
  vi.mocked(loadAuthUser).mockResolvedValue(user);
  vi.mocked(resolveActiveOrg).mockResolvedValue({ orgId: ORG_ID, name: "Org", role: "admin" });
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  vi.mocked(createClient).mockResolvedValue(stub(state) as any);
}

function estadoBase(over: Partial<Estado> = {}): Estado {
  return {
    target: { id: MEMBERSHIP_ID, user_id: OWNER_ID, role: "admin", revoked_at: null },
    adminCount: 2,
    ownerUserId: OWNER_ID,
    updates: [],
    ...over,
  };
}

beforeEach(() => vi.clearAllMocks());

describe("admin não rebaixa/revoga o dono da organização", () => {
  it("PATCH role do dono para manager → 409 state_conflict sem write", async () => {
    const state = estadoBase();
    adminSession(state);
    const { PATCH } = await import("@/app/api/v1/team/[user_id]/route");
    const res = await PATCH(
      new NextRequest(`http://localhost/api/v1/team/${OWNER_ID}`, {
        method: "PATCH",
        body: JSON.stringify({ role: "manager" }),
      }),
      { params: Promise.resolve({ user_id: OWNER_ID }) },
    );
    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body.error.code).toBe("state_conflict");
    expect(body.error.message).toContain("responsável da organização");
    expect(state.updates).toHaveLength(0);
    expect(vi.mocked(audit).mock.calls.some(([e]) => e.action === "team.role_changed")).toBe(false);
  });

  it("POST revoke do dono → 409 state_conflict sem write", async () => {
    const state = estadoBase();
    adminSession(state);
    const { POST } = await import("@/app/api/v1/team/[user_id]/revoke/route");
    const res = await POST(
      new NextRequest(`http://localhost/api/v1/team/${OWNER_ID}/revoke`, { method: "POST" }),
      { params: Promise.resolve({ user_id: OWNER_ID }) },
    );
    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body.error.code).toBe("state_conflict");
    expect(body.error.message).toContain("responsável da organização");
    expect(state.updates).toHaveLength(0);
    expect(vi.mocked(audit).mock.calls.some(([e]) => e.action === "member.revoked")).toBe(false);
  });

  it("controle positivo: admin não-dono com 2 admins é rebaixado normalmente", async () => {
    const state = estadoBase({ ownerUserId: "99999999-9999-4999-8999-999999999999" });
    adminSession(state);
    const { PATCH } = await import("@/app/api/v1/team/[user_id]/route");
    const res = await PATCH(
      new NextRequest(`http://localhost/api/v1/team/${OWNER_ID}`, {
        method: "PATCH",
        body: JSON.stringify({ role: "manager" }),
      }),
      { params: Promise.resolve({ user_id: OWNER_ID }) },
    );
    expect(res.status).toBe(200);
    expect(state.updates).toHaveLength(1);
  });
});
