import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Logout único (§1-A): as Server Actions de signout do Nexus revogam as linhas
 * de `expedicao_console_sessoes` do usuário e apagam o cookie `nexus_session`
 * (host-only), além do `active_org`.
 */
const mocks = vi.hoisted(() => ({
  redirect: vi.fn((url: string) => {
    throw new Error(`NEXT_REDIRECT:${url}`);
  }),
  deletarCookie: vi.fn(),
  audit: vi.fn(async () => undefined),
  revogarConsole: vi.fn(async () => undefined),
  user: { id: "u1" } as { id: string } | null,
  signOut: vi.fn(async () => ({ error: null })),
}));

vi.mock("next/navigation", () => ({ redirect: mocks.redirect }));
vi.mock("next/headers", () => ({
  headers: async () => new Headers({ "x-request-id": "req-test" }),
  cookies: async () => ({ delete: mocks.deletarCookie }),
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: {
      getUser: async () => ({ data: { user: mocks.user } }),
      signOut: mocks.signOut,
    },
  }),
}));
vi.mock("@/lib/audit", () => ({ audit: mocks.audit }));
vi.mock("@/lib/expedicao-bff/console-p3", () => ({
  COOKIE_SESSAO_P3: "nexus_session",
}));
vi.mock("@/lib/expedicao-bff/console-sessoes-revogacao", () => ({
  revogarSessoesConsoleDoUsuario: mocks.revogarConsole,
}));

import { signOut } from "@/app/actions/auth/signOut";
import { signOutEverywhere } from "@/app/actions/settings/signOutEverywhere";

beforeEach(() => {
  vi.clearAllMocks();
  mocks.redirect.mockImplementation((url: string) => {
    throw new Error(`NEXT_REDIRECT:${url}`);
  });
  mocks.audit.mockResolvedValue(undefined);
  mocks.revogarConsole.mockResolvedValue(undefined);
  mocks.signOut.mockResolvedValue({ error: null });
  mocks.user = { id: "u1" };
});

describe("logout único no signout do Nexus", () => {
  it("signOut revoga sessões do console, limpa nexus_session/active_org e segue para /login", async () => {
    await expect(signOut()).rejects.toThrow("NEXT_REDIRECT:/login");

    expect(mocks.signOut).toHaveBeenCalledTimes(1);
    expect(mocks.revogarConsole).toHaveBeenCalledWith("u1", "logout");
    expect(mocks.deletarCookie).toHaveBeenCalledWith("active_org");
    expect(mocks.deletarCookie).toHaveBeenCalledWith("nexus_session");
    expect(mocks.redirect).toHaveBeenCalledWith("/login");
    expect(mocks.audit).toHaveBeenCalledWith(
      expect.objectContaining({ action: "auth.logout", actorUserId: "u1" }),
    );
  });

  it("signOutEverywhere (global) também revoga sessões do console e limpa os cookies", async () => {
    await expect(signOutEverywhere()).rejects.toThrow("NEXT_REDIRECT:/login");

    expect(mocks.signOut).toHaveBeenCalledWith({ scope: "global" });
    expect(mocks.revogarConsole).toHaveBeenCalledWith("u1", "logout");
    expect(mocks.deletarCookie).toHaveBeenCalledWith("active_org");
    expect(mocks.deletarCookie).toHaveBeenCalledWith("nexus_session");
    expect(mocks.redirect).toHaveBeenCalledWith("/login");
    expect(mocks.audit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "auth.logout",
        actorUserId: "u1",
        metadata: { scope: "global" },
      }),
    );
  });

  it("sem usuário ainda limpa cookies e não revoga/audita", async () => {
    mocks.user = null;
    await expect(signOut()).rejects.toThrow("NEXT_REDIRECT:/login");
    expect(mocks.revogarConsole).not.toHaveBeenCalled();
    expect(mocks.deletarCookie).toHaveBeenCalledWith("active_org");
    expect(mocks.deletarCookie).toHaveBeenCalledWith("nexus_session");
    expect(mocks.audit).not.toHaveBeenCalled();
  });
});
