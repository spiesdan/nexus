/**
 * /app/gerencia — Gerência Fase 1: não-dono é redirecionado para /app sem
 * carregar dado; dono vê apenas o placeholder mínimo.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

import { requireAuth, resolveActiveOrg } from "@/lib/auth/server";
import { createClient } from "@/lib/supabase/server";
import type { AuthUser } from "@/lib/auth/types";

vi.mock("next/navigation", () => ({
  redirect: vi.fn((url: string) => {
    throw new Error(`REDIRECT:${url}`);
  }),
}));
vi.mock("@/lib/auth/server", () => ({
  requireAuth: vi.fn(),
  resolveActiveOrg: vi.fn(),
}));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));

const ORG_ID = "22222222-2222-4222-8222-222222222222";

function sessao(opts: { owner?: boolean; org?: boolean; error?: boolean } = {}) {
  const user: AuthUser = {
    id: "11111111-1111-4111-8111-111111111111",
    email: "u@example.com",
    full_name: null,
    avatar_url: null,
    is_platform_admin: false,
    idioma: "pt-BR",
    organizations: [{ organization_id: ORG_ID, organization_name: "Org", role: "admin" }],
  };
  vi.mocked(requireAuth).mockResolvedValue(user);
  vi.mocked(resolveActiveOrg).mockResolvedValue(
    opts.org === false ? null : { orgId: ORG_ID, name: "Org", role: "admin" },
  );
  vi.mocked(createClient).mockResolvedValue({
    rpc: vi.fn(async () =>
      opts.error ? { data: null, error: { message: "boom" } } : { data: opts.owner ?? false, error: null },
    ),
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
  } as any);
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("/app/gerencia", () => {
  it("não-dono (RPC false) é redirecionado para /app", async () => {
    sessao({ owner: false });
    const { default: Pagina } = await import("@/app/app/gerencia/page");
    await expect(Pagina()).rejects.toThrow("REDIRECT:/app");
  });

  it("dono vê apenas o placeholder mínimo", async () => {
    sessao({ owner: true });
    const { default: Pagina } = await import("@/app/app/gerencia/page");
    const el = await Pagina();
    const texto = JSON.stringify(el);
    expect(texto).toContain("Gerência");
    expect(texto).not.toContain("owner_user_id");
  });

  it("erro na RPC falha fechado (redirect /app)", async () => {
    sessao({ error: true });
    const { default: Pagina } = await import("@/app/app/gerencia/page");
    await expect(Pagina()).rejects.toThrow("REDIRECT:/app");
  });
});
