import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";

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
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (chave: string) => chave }));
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

const marca: Branding = { name: "Marca Exemplo", logoUrl: null, initial: "M" };
const FONTE = {
  url: "https://exemplo.invalid/nexus-expedicao/tree/abc1234",
  versao: "5.6.0",
  commit: "abc1234",
  data: "2026-12-27T03:00:00Z",
};

function comoAdmin() {
  auth.user = { is_platform_admin: false };
  auth.activeOrg = { orgId: "org-1", name: "Org", role: "admin" } as ActiveOrg;
}

function renderCom(value: React.ReactNode, provider = {}) {
  return render(
    <MarcaDaInstalacaoProvider marca={marca}>
      <SidebarProvider {...provider}>{value}</SidebarProvider>
    </MarcaDaInstalacaoProvider>,
  );
}

function definirPublicEnv(valor: Record<string, unknown> | undefined) {
  const win = window as unknown as { __PUBLIC_ENV__?: unknown };
  if (valor === undefined) delete win.__PUBLIC_ENV__;
  else win.__PUBLIC_ENV__ = valor;
}

beforeEach(() => {
  nav.pathname = "/app/inbox";
  comoAdmin();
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
  definirPublicEnv(undefined);
});

afterEach(() => {
  cleanup();
  definirPublicEnv(undefined);
});

describe("rodapé do menu — Ajuda e C-06 (Z3)", () => {
  it("sem configuração: mostra os dois literais, estado honesto sem link falso, abaixo de Configurações e acima da versão", () => {
    renderCom(<Sidebar />);
    const footer = screen.getByTestId("rodape-ajuda");
    const naoConfig = screen.getByTestId("rodape-codigo-fonte-nao-configurado");
    expect(footer).toContainElement(naoConfig);
    expect(naoConfig).toHaveTextContent("Código-fonte (AGPL)");
    expect(naoConfig).toHaveTextContent("Não configurado");
    expect(naoConfig).toHaveAttribute("title", "Informação de versão/fonte não configurada");
    expect(screen.queryByRole("link", { name: "Código-fonte (AGPL)" })).toBeNull();
    const sobre = within(footer).getByRole("link", { name: "Sobre e licenças" });
    expect(sobre).toHaveAttribute("href", "/ajuda/sobre");

    const config = screen.getByRole("link", { name: /Configurações/ });
    const versao = screen.getByTestId("version-footer");
    expect(
      config.compareDocumentPosition(naoConfig) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      naoConfig.compareDocumentPosition(sobre) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      sobre.compareDocumentPosition(versao) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it("com C-06 configurado: <a href> real, target/rel seguros e versão/commit no título", () => {
    definirPublicEnv({ FONTE_PUBLICA: FONTE });
    renderCom(<Sidebar />);
    const link = screen.getByRole("link", { name: "Código-fonte (AGPL)" });
    expect(link.tagName).toBe("A");
    expect(link).toHaveAttribute("href", FONTE.url);
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAttribute("rel", "noopener noreferrer");
    expect(link.getAttribute("title")).toContain("versão 5.6.0");
    expect(link.getAttribute("title")).toContain("abc1234");
    expect(screen.getByRole("link", { name: "Sobre e licenças" })).toHaveAttribute(
      "href",
      "/ajuda/sobre",
    );
  });

  it("C-06 inválido (http) cai no estado honesto e não cria link", () => {
    definirPublicEnv({ FONTE_PUBLICA: { ...FONTE, url: "http://inseguro.invalid/repo" } });
    renderCom(<Sidebar />);
    expect(screen.getByTestId("rodape-codigo-fonte-nao-configurado")).toHaveTextContent(
      "Código-fonte (AGPL)",
    );
    expect(screen.queryByRole("link", { name: "Código-fonte (AGPL)" })).toBeNull();
  });

  it("rail recolhido: ícones viram links com aria-label e tooltip no foco; estado honesto tem aria-label", async () => {
    definirPublicEnv({ FONTE_PUBLICA: FONTE });
    renderCom(<Sidebar />, { defaultOpen: false });
    const fonte = screen.getByRole("link", { name: "Código-fonte (AGPL)" });
    expect(fonte).toHaveAttribute("href", FONTE.url);
    expect(fonte).toHaveAttribute("aria-label", "Código-fonte (AGPL)");
    const sobre = screen.getByRole("link", { name: "Sobre e licenças" });
    expect(sobre).toHaveAttribute("href", "/ajuda/sobre");
    expect(sobre).toHaveAttribute("aria-label", "Sobre e licenças");
    fireEvent.focus(fonte);
    expect(await screen.findByRole("tooltip", {}, { timeout: 1500 })).toHaveTextContent(
      "Código-fonte (AGPL)",
    );

    cleanup();
    definirPublicEnv(undefined);
    renderCom(<Sidebar />, { defaultOpen: false });
    const nota = screen.getByRole("note", { name: "Código-fonte (AGPL): Não configurado" });
    expect(nota).toHaveAttribute("aria-label", "Código-fonte (AGPL): Não configurado");
    expect(screen.queryByRole("link", { name: /Código-fonte/ })).toBeNull();
    const sobreRail = screen.getByRole("link", { name: "Sobre e licenças" });
    expect(sobreRail).toHaveAttribute("aria-label", "Sobre e licenças");
    fireEvent.focus(sobreRail);
    expect(await screen.findByRole("tooltip", {}, { timeout: 1500 })).toHaveTextContent(
      "Sobre e licenças",
    );
  });

  it("gaveta mobile: mostra os dois itens, fecha ao navegar e devolve foco", async () => {
    Object.defineProperty(window, "innerWidth", { writable: true, configurable: true, value: 390 });
    renderCom(
      <>
        <MobileSidebar />
        <Sidebar />
      </>,
    );
    const gatilho = await screen.findByRole("button", { name: "Abrir navegação" });
    fireEvent.click(gatilho);
    const dialog = await screen.findByRole("dialog");
    const footer = within(dialog).getByTestId("rodape-ajuda");
    expect(footer).toHaveTextContent("Código-fonte (AGPL)");
    expect(footer).toHaveTextContent("Não configurado");
    expect(footer).toHaveTextContent("Sobre e licenças");
    const sobre = within(dialog).getByRole("link", { name: "Sobre e licenças" });
    expect(sobre).toHaveAttribute("href", "/ajuda/sobre");
    // Alvos de toque ≥44 px vêm das classes do primitivo (h-11 no mobile).
    expect(sobre.className).toContain("h-11");
    expect(
      within(dialog).getByTestId("rodape-codigo-fonte-nao-configurado").className,
    ).toContain("h-11");

    const fechar = within(dialog).getByRole("button", { name: "Fechar menu" });
    fireEvent.click(fechar);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(gatilho));
  });
});
