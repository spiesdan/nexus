/**
 * /app/gerencia — Gerência Fase 1: usa o gate requireOrgOwner (mesma decisão,
 * MFA como política de sessão e audit). Prova: não-dono/platform_admin → /app
 * com authz.denied not_org_owner; MFA em dívida → /app com mfa_required; dono
 * renderiza placeholder e audita gerencia.acesso_permitido; 401 sem sessão →
 * /login; erro da RPC → /app fail-closed.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

import { loadAuthUser, mfaEmDivida, resolveActiveOrg } from "@/lib/auth/server";
import { audit } from "@/lib/audit";
import { createClient } from "@/lib/supabase/server";
import type { AuthUser } from "@/lib/auth/types";

vi.mock("next/navigation", () => ({
  redirect: vi.fn((url: string) => {
    throw new Error(`REDIRECT:${url}`);
  }),
}));
vi.mock("@/lib/auth/server", () => ({
  loadAuthUser: vi.fn(),
  resolveActiveOrg: vi.fn(),
  mfaEmDivida: vi.fn(async () => false),
}));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));

const ORG_ID = "22222222-2222-4222-8222-222222222222";

function sessao(opts: {
  user?: boolean;
  org?: boolean;
  platformAdmin?: boolean;
  owner?: boolean;
  mfaDivida?: boolean;
  rpcError?: boolean;
} = {}) {
  const user: AuthUser | null =
    opts.user === false
      ? null
      : {
          id: "11111111-1111-4111-8111-111111111111",
          email: "u@example.com",
          full_name: null,
          avatar_url: null,
          is_platform_admin: opts.platformAdmin ?? false,
          idioma: "pt-BR",
          organizations: [{ organization_id: ORG_ID, organization_name: "Org", role: "admin" }],
        };
  vi.mocked(loadAuthUser).mockResolvedValue(user);
  vi.mocked(resolveActiveOrg).mockResolvedValue(
    opts.org === false ? null : { orgId: ORG_ID, name: "Org", role: "admin" },
  );
  vi.mocked(mfaEmDivida).mockResolvedValue(opts.mfaDivida ?? false);
  vi.mocked(createClient).mockResolvedValue({
    rpc: vi.fn(async () =>
      opts.rpcError
        ? { data: null, error: { message: "boom" } }
        : { data: opts.owner ?? false, error: null },
    ),
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
  } as any);
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(mfaEmDivida).mockResolvedValue(false);
});

describe("/app/gerencia — gate requireOrgOwner (MFA + audit)", () => {
  it("dono com MFA ok renderiza placeholder e audita gerencia.acesso_permitido", async () => {
    sessao({ owner: true });
    const { default: Pagina } = await import("@/app/app/gerencia/page");
    const el = await Pagina();
    expect(JSON.stringify(el)).toContain("Gerência");
    expect(
      vi.mocked(audit).mock.calls.some(([e]) => e.action === "gerencia.acesso_permitido"),
    ).toBe(true);
  });

  it("dono com MFA em dívida → /app e audit authz.denied mfa_required (não renderiza)", async () => {
    sessao({ owner: true, mfaDivida: true });
    const { default: Pagina } = await import("@/app/app/gerencia/page");
    await expect(Pagina()).rejects.toThrow("REDIRECT:/app");
    const denied = vi.mocked(audit).mock.calls.find(([e]) => e.action === "authz.denied")?.[0];
    expect(denied?.metadata).toEqual({ reason: "mfa_required" });
    expect(vi.mocked(audit).mock.calls.some(([e]) => e.action === "gerencia.acesso_permitido")).toBe(false);
  });

  it("não-dono e platform_admin sem posse → /app com audit not_org_owner", async () => {
    for (const opts of [{ owner: false }, { owner: false, platformAdmin: true }]) {
      vi.clearAllMocks();
      vi.mocked(mfaEmDivida).mockResolvedValue(false);
      sessao(opts);
      const { default: Pagina } = await import("@/app/app/gerencia/page");
      await expect(Pagina()).rejects.toThrow("REDIRECT:/app");
      const denied = vi.mocked(audit).mock.calls.find(([e]) => e.action === "authz.denied")?.[0];
      expect(denied?.metadata).toEqual({ reason: "not_org_owner" });
    }
  });

  it("sem sessão → /login; erro na RPC → /app fail-closed", async () => {
    sessao({ user: false });
    const { default: Pagina } = await import("@/app/app/gerencia/page");
    await expect(Pagina()).rejects.toThrow("REDIRECT:/login");

    sessao({ owner: true, rpcError: true });
    await expect(Pagina()).rejects.toThrow("REDIRECT:/app");
  });
});
