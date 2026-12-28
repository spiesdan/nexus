// @vitest-environment node
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * G2 v1.16.1 — B6 (ADV-LIC-01/03/05/P01): a anon key pública do Supabase era
 * inlinada no HTML de `/sobre-e-licencas` pelo `<PublicEnvScript/>` do layout
 * raiz, mesmo a página não usando Supabase no browser. Telas públicas de
 * conteúdo não recebem mais o script; as demais (ex.: /login) continuam iguais.
 */
const { headersMock } = vi.hoisted(() => ({ headersMock: vi.fn() }));

vi.mock("next/headers", () => ({ headers: headersMock }));

vi.mock("@/lib/env", () => ({
  env: {
    NEXT_PUBLIC_SUPABASE_URL: "https://supabase.exemplo.invalid",
    NEXT_PUBLIC_SUPABASE_ANON_KEY: "anon-publica-sintetica-nao-usar",
    SENTRY_DSN: "off",
  },
}));

import { PublicEnvScript } from "@/app/public-env-script";
import { deveInjetarEnvPublico } from "@/lib/branding/env-publico-rotas";

const MARCA = { name: "Nexus", logoUrl: null } as const;

function comCaminho(pathname: string | null): void {
  headersMock.mockResolvedValue(
    new Headers(pathname === null ? {} : { "x-pathname": pathname }),
  );
}

beforeEach(() => {
  headersMock.mockReset();
});

describe("PublicEnvScript — rotas públicas de conteúdo sem anon key no HTML", () => {
  it("/sobre-e-licencas e /ajuda/sobre não renderizam o script nem a anon key", async () => {
    for (const rota of ["/sobre-e-licencas", "/sobre-e-licencas/", "/ajuda/sobre"]) {
      comCaminho(rota);
      const el = await PublicEnvScript({ marca: MARCA });
      expect(el, rota).toBeNull();
      expect(renderToStaticMarkup(el), rota).not.toContain("anon-publica-sintetica");
    }
  });

  it("/login continua recebendo o env público em runtime", async () => {
    comCaminho("/login");
    const el = await PublicEnvScript({ marca: MARCA });
    expect(el).not.toBeNull();
    const html = renderToStaticMarkup(el);
    expect(html).toContain("window.__PUBLIC_ENV__=");
    expect(html).toContain("NEXT_PUBLIC_SUPABASE_ANON_KEY");
    expect(html).toContain("anon-publica-sintetica-nao-usar");
  });

  it("sem x-pathname (render fora do proxy) mantém a injeção por padrão", async () => {
    comCaminho(null);
    const el = await PublicEnvScript({ marca: MARCA });
    expect(el).not.toBeNull();
  });

  it("deveInjetarEnvPublico é exato nas rotas isentas e aberto nas demais", () => {
    expect(deveInjetarEnvPublico("/sobre-e-licencas")).toBe(false);
    expect(deveInjetarEnvPublico("/sobre-e-licencas/")).toBe(false);
    expect(deveInjetarEnvPublico("/ajuda/sobre")).toBe(false);
    expect(deveInjetarEnvPublico("/ajuda/sobre/extra")).toBe(true);
    expect(deveInjetarEnvPublico("/login")).toBe(true);
    expect(deveInjetarEnvPublico("/app/inbox")).toBe(true);
    expect(deveInjetarEnvPublico(null)).toBe(true);
  });
});
