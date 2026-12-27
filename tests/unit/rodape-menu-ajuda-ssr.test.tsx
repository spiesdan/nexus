// @vitest-environment node
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

import { SidebarProvider } from "@/components/ui/sidebar";
import { RodapeAjuda } from "@/components/shell/RodapeAjuda";

vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (chave: string) => chave }));

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("rodapé Ajuda no SSR inicial (process.env)", () => {
  it("com C-06 configurado renderiza <a href> literal no HTML estático", () => {
    vi.stubEnv("EXPEDICAO_CODIGO_FONTE_URL", "https://exemplo.invalid/nexus-expedicao/tree/abc1234");
    vi.stubEnv("EXPEDICAO_VERSAO", "5.6.0");
    vi.stubEnv("EXPEDICAO_COMMIT", "abc1234");
    vi.stubEnv("EXPEDICAO_DATA_BUILD", "2026-12-27T03:00:00Z");
    const html = renderToStaticMarkup(
      <SidebarProvider open>
        <RodapeAjuda />
      </SidebarProvider>,
    );
    expect(html).toMatch(
      /<a[^>]+href="https:\/\/exemplo\.invalid\/nexus-expedicao\/tree\/abc1234"[\s\S]*?Código-fonte \(AGPL\)[\s\S]*?<\/a>/,
    );
    expect(html).toContain('rel="noopener noreferrer"');
    expect(html).toMatch(/<a[^>]+href="\/ajuda\/sobre"[\s\S]*?Sobre e licenças/);
  });

  it("sem C-06 não inventa URL e mostra o estado honesto", () => {
    vi.stubEnv("EXPEDICAO_CODIGO_FONTE_URL", "");
    vi.stubEnv("EXPEDICAO_VERSAO", "");
    const html = renderToStaticMarkup(
      <SidebarProvider open>
        <RodapeAjuda />
      </SidebarProvider>,
    );
    expect(html).toContain("Código-fonte (AGPL)");
    expect(html).toContain("Não configurado");
    expect(html).not.toMatch(/<a[^>]+href="https?:/);
    expect(html).toMatch(/<a[^>]+href="\/ajuda\/sobre"[\s\S]*?Sobre e licenças/);
  });
});
