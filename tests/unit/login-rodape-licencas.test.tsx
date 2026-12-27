// @vitest-environment node
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: {
      getUser: async () => ({ data: { user: null }, error: null }),
    },
  }),
}));

vi.mock("@/components/auth/LoginForm", () => ({
  LoginForm: () => <form data-testid="login-form" />,
}));

import LoginPage from "@/app/(public)/login/page";

const FONTE = {
  url: "https://exemplo.invalid/nexus-expedicao/tree/abc1234",
  versao: "5.6.0",
  commit: "abc1234",
  data: "2026-12-27T03:00:00Z",
};

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("rodapé do login — contrato público LIC-01/03/05/P01", () => {
  it("com C-06 configurado renderiza os links literais no HTML inicial, sem JS", async () => {
    vi.stubEnv("EXPEDICAO_CODIGO_FONTE_URL", FONTE.url);
    vi.stubEnv("EXPEDICAO_VERSAO", FONTE.versao);
    vi.stubEnv("EXPEDICAO_COMMIT", FONTE.commit);
    vi.stubEnv("EXPEDICAO_DATA_BUILD", FONTE.data);

    const html = renderToStaticMarkup(
      await LoginPage({ searchParams: Promise.resolve({}) }),
    );

    expect(html).toMatch(
      /<a[^>]+href="https:\/\/exemplo\.invalid\/nexus-expedicao\/tree\/abc1234"[^>]*>Código-fonte \(AGPL\)<\/a>/,
    );
    expect(html).toMatch(/target="_blank"/);
    expect(html).toMatch(/rel="noopener noreferrer"/);
    expect(html).toMatch(/<a[^>]+href="\/ajuda\/sobre"[^>]*>Sobre e licenças<\/a>/);
    expect(html).toMatch(/<a[^>]+href="\/legal\/privacy"[^>]*>Política de Privacidade<\/a>/);
    expect(html).toMatch(/<a[^>]+href="\/legal\/terms"[^>]*>Termos de Uso<\/a>/);
    expect(html).not.toMatch(/Fleetbase|fleetbase\.io|Fleet-Ops/);
    expect(html).not.toMatch(/>\s*(Aceito|Consinto|Autorizo|Li e aceito)\s*</);
    expect(html).not.toMatch(/<input[^>]+type="checkbox"/i);
  });

  it("sem C-06 não inventa URL e mantém o estado honesto e os links legais", async () => {
    vi.stubEnv("EXPEDICAO_CODIGO_FONTE_URL", "");
    vi.stubEnv("EXPEDICAO_VERSAO", "");

    const html = renderToStaticMarkup(
      await LoginPage({ searchParams: Promise.resolve({}) }),
    );

    expect(html).toContain("Código-fonte (AGPL): Não configurado");
    expect(html).not.toMatch(/<a[^>]+href="https?:/);
    expect(html).toMatch(/<a[^>]+href="\/ajuda\/sobre"[^>]*>Sobre e licenças<\/a>/);
    expect(html).toMatch(/<a[^>]+href="\/legal\/privacy"[^>]*>Política de Privacidade<\/a>/);
    expect(html).toMatch(/<a[^>]+href="\/legal\/terms"[^>]*>Termos de Uso<\/a>/);
    expect(html).not.toMatch(/Fleetbase|fleetbase\.io|Fleet-Ops/);
  });
});
