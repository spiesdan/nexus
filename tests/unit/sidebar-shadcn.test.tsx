import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";

const triggerByName = (name: string) =>
  screen.getAllByRole("button", { name }).find((b) => b.hasAttribute("aria-controls")) as HTMLButtonElement;
import { readFileSync } from "node:fs";
import path from "node:path";

import { Sidebar } from "@/components/shell/Sidebar";
import { MobileSidebar } from "@/components/shell/MobileSidebar";
import { SidebarProvider } from "@/components/ui/sidebar";
import type { ActiveOrg, AuthUser } from "@/lib/auth/types";
import type { Branding } from "@/lib/branding";
import { MarcaDaInstalacaoProvider } from "@/lib/branding/contexto";

const nav = vi.hoisted(() => ({ pathname: "/app/inbox" }));
vi.mock("next/navigation", () => ({ usePathname: () => nav.pathname }));
vi.mock("@/app/actions/shell/setSidebarCollapsed", () => ({ setSidebarCollapsed: vi.fn() }));
vi.mock("@/components/connections/ConnectionHealthDot", () => ({ ConnectionHealthDot: () => null }));
vi.mock("@/components/shell/VersionFooter", () => ({
  VersionFooter: ({ collapsed }: { collapsed: boolean }) => (
    <p data-testid="version-footer">{collapsed ? "5.6" : "versão 5.6.0"}</p>
  ),
}));

const auth = vi.hoisted(() => ({
  user: { is_platform_admin: false } as Pick<AuthUser, "is_platform_admin">,
  activeOrg: null as ActiveOrg | null,
}));
vi.mock("@/hooks/auth/AuthProvider", () => ({
  useAuth: () => auth,
  usePermission: () => false,
}));

const marca: Branding = { name: "Nexus", logoUrl: null, initial: "N" };

function comoPapel(role: ActiveOrg["role"] | null, admin = false) {
  auth.user = { is_platform_admin: admin };
  auth.activeOrg = role ? ({ orgId: "org-1", name: "Org", role } as ActiveOrg) : null;
}

function renderCom(value: React.ReactNode, provider = {}) {
  return render(
    <MarcaDaInstalacaoProvider marca={marca}>
      <SidebarProvider {...provider}>{value}</SidebarProvider>
    </MarcaDaInstalacaoProvider>,
  );
}

beforeEach(() => {
  nav.pathname = "/app/inbox";
  comoPapel("admin");
  Object.defineProperty(window, "innerWidth", { writable: true, configurable: true, value: 1440 });
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({
    matches: window.innerWidth < 1024,
    media: query,
    onchange: null,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    addListener: vi.fn(),
    removeListener: vi.fn(),
    dispatchEvent: vi.fn(),
  }));
});

afterEach(cleanup);

describe("Sidebar shadcn (spec DESIGN-SIDEBAR-SHADCN §2–§6)", () => {
  it("expandido: 8 títulos h2 na ordem, 18 links no nav, Configurações fora do nav e nav é o contêiner rolável", () => {
    renderCom(<Sidebar />);
    const navigation = screen.getByRole("navigation", { name: "Navegação principal" });
    const headings = within(navigation)
      .getAllByRole("heading")
      .map((h) => h.textContent?.trim());
    expect(headings).toEqual([
      "Visão geral",
      "Vendas",
      "Atendimento",
      "Inteligência",
      "Operação",
      "Financeiro",
      "Fiscal",
      "Equipe",
    ]);
    expect(within(navigation).getAllByRole("link")).toHaveLength(18);
    expect(screen.queryByRole("link", { name: /Follow-ups/ })).not.toBeNull();
    const config = screen.getByRole("link", { name: "Configurações" });
    expect(config.getAttribute("href")).toBe("/app/settings");
    expect(navigation.contains(config)).toBe(false);
    expect(navigation.className).toContain("overflow-y-auto");
    const content = navigation.closest('[data-slot="sidebar-content"]');
    expect(content?.className).toContain("overflow-hidden");
    expect(content?.className).not.toContain("overflow-y-auto");
    expect(screen.queryByText("3")).toBeNull();
    expect(screen.getByTestId("version-footer").textContent).toContain("versão 5.6.0");
  });

  it("viewer/agent: mesmos 8 títulos, 17 links sem Follow-ups, hub de IA presente", () => {
    comoPapel("agent");
    renderCom(<Sidebar />);
    const navigation = screen.getByRole("navigation", { name: "Navegação principal" });
    expect(within(navigation).getAllByRole("heading")).toHaveLength(8);
    expect(within(navigation).getAllByRole("link")).toHaveLength(17);
    expect(within(navigation).queryByRole("link", { name: /Follow-ups/ })).toBeNull();
    expect(within(navigation).getByRole("link", { name: /Ver tudo em IA/ }).getAttribute("href")).toBe("/app/ai");
  });

  it("rail: 56px (classes), 18 links, zero h2, expandir no rodapé, tooltip no foco", async () => {
    renderCom(<Sidebar />, { defaultOpen: false });
    const navigation = screen.getByRole("navigation", { name: "Navegação principal" });
    expect(screen.queryAllByRole("heading")).toHaveLength(0);
    expect(within(navigation).getAllByRole("link")).toHaveLength(18);
    const aside = document.querySelector('[data-slot="sidebar"]');
    expect(aside?.className).toContain("w-14");
    expect(aside?.className).toContain("min-w-14");
    expect(aside?.className).toContain("motion-reduce:transition-none");
    expect(triggerByName("Expandir menu")).toBeTruthy();
    expect(screen.getByTestId("version-footer").textContent).toBe("5.6");

    const inbox = within(navigation).getByRole("link", { name: "Inbox" });
    expect(inbox.className).toContain("h-9");
    expect(inbox.className).toContain("w-9");
    fireEvent.focus(inbox);
    expect(await screen.findByRole("tooltip", {}, { timeout: 1500 })).toHaveTextContent("Inbox");
  });

  it("Configurações é ativa por prefixo e fica fora do nav; /app e /app/ai são igualdade exata", () => {
    nav.pathname = "/app/settings/tenant/agenda";
    renderCom(<Sidebar />);
    expect(screen.getByRole("link", { name: "Configurações" })).toHaveAttribute("aria-current", "page");

    nav.pathname = "/app/ai/followups";
    cleanup();
    renderCom(<Sidebar />);
    expect(screen.getByRole("link", { name: /Follow-ups/ })).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("link", { name: /Ver tudo em IA/ })).not.toHaveAttribute("aria-current");

    nav.pathname = "/app";
    cleanup();
    renderCom(<Sidebar />);
    expect(screen.getByRole("link", { name: "Indicadores" })).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("link", { name: "Meu Dia" })).not.toHaveAttribute("aria-current");
  });

  it("recolher pelo header move o foco para Expandir menu; expandir devolve para Recolher menu", async () => {
    renderCom(<Sidebar />);
    fireEvent.click(triggerByName("Recolher menu"));
    const expandir = await waitFor(() => triggerByName("Expandir menu"));
    await waitFor(() => expect(document.activeElement).toBe(expandir));
    fireEvent.click(expandir);
    const recolher = await waitFor(() => triggerByName("Recolher menu"));
    await waitFor(() => expect(document.activeElement).toBe(recolher));
  });

  it("⌘B/Ctrl+B alterna expandido/rail", async () => {
    renderCom(<Sidebar />);
    expect(screen.getAllByRole("heading")).toHaveLength(8);
    fireEvent.keyDown(window, { key: "b", ctrlKey: true });
    expect(await waitFor(() => triggerByName("Expandir menu"))).toBeTruthy();
    expect(screen.queryAllByRole("heading")).toHaveLength(0);
    fireEvent.keyDown(window, { key: "b", ctrlKey: true });
    expect(await waitFor(() => triggerByName("Recolher menu"))).toBeTruthy();
    expect(screen.getAllByRole("heading")).toHaveLength(8);
  });

  it("mobile (<1024): gatilho 44x44 abre a gaveta com h2/18 links/linhas 44px e fechar/Esc devolvem o foco", async () => {
    Object.defineProperty(window, "innerWidth", { writable: true, configurable: true, value: 390 });
    renderCom(
      <>
        <MobileSidebar />
        <Sidebar />
      </>,
    );
    const trigger = await screen.findByRole("button", { name: "Abrir navegação" });
    expect(trigger.className).toContain("h-11");
    expect(trigger.className).toContain("w-11");
    expect(screen.queryByRole("navigation", { name: "Navegação principal" })).toBeNull();
    fireEvent.click(trigger);
    const dialog = await screen.findByRole("dialog");
    const navigation = within(dialog).getByRole("navigation", { name: "Navegação principal" });
    expect(within(navigation).getAllByRole("heading")).toHaveLength(8);
    expect(within(navigation).getAllByRole("link")).toHaveLength(18);
    expect(within(navigation).getByRole("link", { name: "Inbox" }).className).toContain("h-11");
    const fechar = within(dialog).getByRole("button", { name: "Fechar menu" });
    expect(fechar.className).toContain("h-11");
    fireEvent.click(fechar);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(trigger));
  });

  it("sem lucide no menu/shell e usa Phosphor via lib/ui/icons", () => {
    for (const rel of ["components/shell/Sidebar.tsx", "components/ui/sidebar.tsx", "components/shell/MobileSidebar.tsx"]) {
      const txt = readFileSync(path.join(process.cwd(), rel), "utf8");
      expect(txt).not.toMatch(/from ["']lucide-react["']/);
      expect(txt).not.toMatch(/PanelLeft/);
    }
  });
});
