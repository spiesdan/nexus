import { beforeEach, describe, expect, it, vi } from "vitest";

const set = vi.fn();

vi.mock("next/headers", () => ({
  cookies: async () => ({ set }),
}));
vi.mock("@/lib/supabase/cookie-secure", () => ({ cookieSecure: () => false }));

import * as fs from "node:fs";
import * as path from "node:path";

import { setSidebarCollapsed } from "@/app/actions/shell/setSidebarCollapsed";

/**
 * O cookie é a preferência do menu desktop: 1 = recolhido (rail), 0 = aberto.
 * O SSR de `app/app/layout.tsx` lê exatamente `=== "1"`. A inversão deste
 * sentido (recolher gravar 0) fazia o menu reabrir no F5.
 */
describe("setSidebarCollapsed — cookie sidebar_collapsed", () => {
  beforeEach(() => set.mockClear());

  it("recolher grava 1 (rail persiste no próximo carregamento)", async () => {
    await setSidebarCollapsed(true);
    expect(set).toHaveBeenCalledTimes(1);
    expect(set.mock.calls[0]?.[0]).toBe("sidebar_collapsed");
    expect(set.mock.calls[0]?.[1]).toBe("1");
    expect(set.mock.calls[0]?.[2]).toMatchObject({
      httpOnly: true,
      sameSite: "strict",
      path: "/",
    });
  });

  it("expandir grava 0 (expandido persiste no próximo carregamento)", async () => {
    await setSidebarCollapsed(false);
    expect(set).toHaveBeenCalledTimes(1);
    expect(set.mock.calls[0]?.[0]).toBe("sidebar_collapsed");
    expect(set.mock.calls[0]?.[1]).toBe("0");
  });
});

describe("AppShell — sentido do estado vindo do SidebarProvider", () => {
  it("aberta=false (recolher) grava recolhido=true; aberta=true grava false", () => {
    const fonte = fs.readFileSync(
      path.join(process.cwd(), "app", "app", "_components", "AppShell.tsx"),
      "utf8",
    );
    expect(fonte).toContain("const recolhido = !aberta;");
    expect(fonte).toContain("setCollapsed(recolhido);");
    expect(fonte).toContain("void setSidebarCollapsed(recolhido);");
    expect(fonte).not.toContain("setSidebarCollapsed(!aberta)");
  });
});
