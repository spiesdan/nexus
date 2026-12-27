import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

import { SobreLicencas } from "@/components/expedicao/ajuda/sobre-licencas";
import { isPublicPath } from "@/lib/auth/public-paths";
import { resolverFontePublica } from "@/lib/expedicao-bff/fonte-publica";

const RE_ANCHOR_FONTE =
  /<a\b[^>]*href=["']([^"']+)["'][^>]*>[^<]*Código-fonte \(AGPL\)[^<]*<\/a>/i;

const FONTE = resolverFontePublica({
  EXPEDICAO_CODIGO_FONTE_URL:
    "https://github.com/spiesdan/nexus-expedicao/commit/6f6098d0f2f8a4dadb7d1c2853aaaff85953393f",
  EXPEDICAO_VERSAO: "0.1.5",
  EXPEDICAO_COMMIT: "c16e2486647f99a468923c45cb67985cccec8325",
  EXPEDICAO_DATA_BUILD: "2026-12-27",
});

describe("Sobre e licenças (LIC-01/03/05/P01) reutilizado em /sobre-e-licencas", () => {
  it("com fonte C-06 configurada: atribuição aprovada, link literal com href /commit/ e versão/commit/data", () => {
    const html = renderToStaticMarkup(<SobreLicencas fonte={FONTE} nomeDaMarca="Nexus" />);
    expect(html).toContain("Sobre e licenças");
    expect(html).toMatch(/AGPL-3\.0-or-later/i);
    expect(html).toContain("Fleetbase Pte Ltd");
    expect(html).toContain(
      "Derivado de Fleetbase/Fleet-Ops (copyright Fleetbase Pte Ltd. e autores), sob AGPL-3.0-or-later; não afiliado nem endossado pela Fleetbase.",
    );
    const m = html.match(RE_ANCHOR_FONTE);
    expect(m?.[1]).toMatch(/(\/commit\/[0-9a-f]{7,40}|\/tree\/|\/releases\/tag\/|\/source)/i);
    expect(html).toMatch(/vers(ão|ao)/i);
    expect(html).toMatch(/commit/i);
    expect(html).toMatch(/(data|build)/i);
    expect(html).toMatch(/pol[ií]tica/i);
    expect(html).toMatch(/termos/i);
    expect(html).toMatch(/controlador|Não configurado/i);
    expect(html).not.toMatch(/Nexus\s+(é\s+)?(o\s+)?controlador/i);
    expect(html).not.toMatch(/>\s*(Aceito|Consinto|Autorizo|Li e aceito)\s*</i);
    expect(html).not.toMatch(/<input[^>]+type=["']checkbox["'][^>]*checked/i);
  });

  it("sem fonte C-06 configurada: estado honesto 'Não configurado', sem URL inventada", () => {
    const html = renderToStaticMarkup(
      <SobreLicencas fonte={resolverFontePublica({})} nomeDaMarca="Nexus" />,
    );
    expect(html).toMatch(/Não configurado/);
    expect(html).not.toMatch(/href="https?:\/\//);
  });

  it("a página /sobre-e-licencas reutiliza o componente canônico (sem texto duplicado)", async () => {
    const { readFileSync } = await import("node:fs");
    const src = readFileSync("app/sobre-e-licencas/page.tsx", "utf8");
    expect(src).toContain('from "@/components/expedicao/ajuda/sobre-licencas"');
    expect(src).toContain("resolverFontePublica");
    // O texto da atribuição vive num lugar só (componente canônico).
    expect(src).not.toContain("Derivado de Fleetbase/Fleet-Ops");
  });

  it("página e login HTTP são públicos e ancorados (sem sub-path de carona)", () => {
    expect(isPublicPath("/sobre-e-licencas")).toBe(true);
    expect(isPublicPath("/sobre-e-licencas/extra")).toBe(false);
    expect(isPublicPath("/api/v1/auth/login")).toBe(true);
    expect(isPublicPath("/api/v1/auth/login/extra")).toBe(false);
    expect(isPublicPath("/api/v1/auth/login-outro")).toBe(false);
  });
});
