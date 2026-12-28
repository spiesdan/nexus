/**
 * Gerência · Fase 1 — gate do dono da organização.
 *
 * Prova: 401 sem sessão; 403 sem org; 200 só dono; 403 admin não-dono;
 * 403 platform_admin (sem bypass); 403 outra org; 403 mfa_required; 500
 * fail-closed em erro da RPC; audit authz.denied (not_org_owner/mfa_required)
 * e gerencia.acesso_permitido sem PII.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

import { requireOrgOwner } from "@/lib/auth/require-org-owner";
import { loadAuthUser, mfaEmDivida, resolveActiveOrg } from "@/lib/auth/server";
import { audit } from "@/lib/audit";
import { createClient } from "@/lib/supabase/server";
import type { AuthUser, Role } from "@/lib/auth/types";

vi.mock("@/lib/auth/server", () => ({
  mfaEmDivida: vi.fn(async () => false),
  loadAuthUser: vi.fn(),
  resolveActiveOrg: vi.fn(),
}));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));

const USER_ID = "11111111-1111-4111-8111-111111111111";
const ORG_ID = "22222222-2222-4222-8222-222222222222";

function authUser(role: Role | null, platformAdmin = false): AuthUser {
  return {
    id: USER_ID,
    email: "user@example.com",
    full_name: null,
    avatar_url: null,
    is_platform_admin: platformAdmin,
    idioma: "pt-BR" as const,
    organizations: role
      ? [{ organization_id: ORG_ID, organization_name: "Org", role }]
      : [],
  };
}

function sessao(opts: {
  role?: Role | null;
  platformAdmin?: boolean;
  org?: boolean;
  owner?: boolean | null;
  rpcError?: string;
} = {}) {
  const role = opts.role === undefined ? "admin" : opts.role;
  const temOrg = opts.org !== false && role !== null;
  vi.mocked(loadAuthUser).mockResolvedValue(
    role !== null || opts.platformAdmin ? authUser(role, opts.platformAdmin ?? false) : null,
  );
  vi.mocked(resolveActiveOrg).mockResolvedValue(
    temOrg ? { orgId: ORG_ID, name: "Org", role: role ?? "admin" } : null,
  );
  const rpc = vi.fn(async (fn: string) =>
    fn === "fn_is_org_owner"
      ? opts.rpcError
        ? { data: null, error: { message: opts.rpcError } }
        : { data: opts.owner ?? false, error: null }
      : { data: null, error: null },
  );
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  vi.mocked(createClient).mockResolvedValue({ rpc } as any);
  return { rpc };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(mfaEmDivida).mockResolvedValue(false);
});

describe("requireOrgOwner — dono da organização", () => {
  it("401 sem sessão", async () => {
    sessao({ role: null });
    const res = await requireOrgOwner({ requestId: "req-1", resource: "gerencia" });
    expect(res.ok).toBe(false);
    if (res.ok) throw new Error("unreachable");
    expect(res.response.status).toBe(401);
    expect((await res.response.json()).error.code).toBe("unauthenticated");
  });

  it("403 forbidden_tenant sem organização ativa", async () => {
    sessao({ role: "admin", org: false });
    const res = await requireOrgOwner();
    expect(res.ok).toBe(false);
    if (res.ok) throw new Error("unreachable");
    expect(res.response.status).toBe(403);
    expect((await res.response.json()).error.code).toBe("forbidden_tenant");
  });

  it("200 para o dono (fn_is_org_owner true) e audita gerencia.acesso_permitido sem PII", async () => {
    const { rpc } = sessao({ owner: true });
    const res = await requireOrgOwner({ requestId: "req-2", resource: "gerencia" });
    expect(res.ok).toBe(true);
    expect(rpc).toHaveBeenCalledWith("fn_is_org_owner", { p_org: ORG_ID });
    expect(audit).toHaveBeenCalledTimes(1);
    const entry = vi.mocked(audit).mock.calls[0]![0];
    expect(entry.action).toBe("gerencia.acesso_permitido");
    expect(entry.actorUserId).toBe(USER_ID);
    expect(entry.organizationId).toBe(ORG_ID);
    expect(entry.metadata).toEqual({});
    expect(JSON.stringify(entry)).not.toContain("@");
  });

  it("403 admin não-dono (RPC false) + audit authz.denied motivo not_org_owner", async () => {
    sessao({ role: "admin", owner: false });
    const res = await requireOrgOwner({ requestId: "req-3", resource: "gerencia" });
    expect(res.ok).toBe(false);
    if (res.ok) throw new Error("unreachable");
    expect(res.response.status).toBe(403);
    const body = await res.response.json();
    expect(body.error.code).toBe("forbidden_role");
    expect(body.error.message).not.toContain("organização");
    const entry = vi.mocked(audit).mock.calls.find(([e]) => e.action === "authz.denied")![0];
    expect(entry.metadata).toEqual({ reason: "not_org_owner" });
    expect(entry.resourceType).toBe("gerencia");
  });

  it("403 platform_admin sem bypass (RPC false; gate não olha is_platform_admin)", async () => {
    sessao({ role: "admin", platformAdmin: true, owner: false });
    const res = await requireOrgOwner({ requestId: "req-4" });
    expect(res.ok).toBe(false);
    if (res.ok) throw new Error("unreachable");
    expect(res.response.status).toBe(403);
  });

  it("403 mfa_required quando o dono está com MFA em dívida", async () => {
    sessao({ owner: true });
    vi.mocked(mfaEmDivida).mockResolvedValue(true);
    const res = await requireOrgOwner({ requestId: "req-5", resource: "gerencia" });
    expect(res.ok).toBe(false);
    if (res.ok) throw new Error("unreachable");
    expect(res.response.status).toBe(403);
    expect((await res.response.json()).error.code).toBe("mfa_required");
    const entry = vi.mocked(audit).mock.calls.find(([e]) => e.action === "authz.denied")![0];
    expect(entry.metadata).toEqual({ reason: "mfa_required" });
  });

  it("500 fail-closed em erro da RPC (não vaza mensagem do banco)", async () => {
    sessao({ owner: true, rpcError: "boom detalhado" });
    const res = await requireOrgOwner({ requestId: "req-6" });
    expect(res.ok).toBe(false);
    if (res.ok) throw new Error("unreachable");
    expect(res.response.status).toBe(500);
    const body = await res.response.json();
    expect(body.error.code).toBe("internal_error");
    expect(JSON.stringify(body)).not.toContain("boom detalhado");
  });
});
