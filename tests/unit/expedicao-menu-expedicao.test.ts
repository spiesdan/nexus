/**
 * PR-F — item "Expedição" do menu do Nexus quando o console novo está ativo.
 *
 * Decisão do dono (02/01/2027): `/app/expedicao` continua sendo a tela antiga
 * (sem redirect). O item "Expedição" do menu aponta para a URL pública da zona
 * (`EXPEDICAO_CONSOLE_EMBER_URL` — nunca hardcoded) quando
 * `EXPEDICAO_CONSOLE_EMBER_ENABLED=true` **e** a organização da sessão está em
 * `EXPEDICAO_CONSOLE_EMBER_ORGS`; com flag off, org fora ou URL ausente/inválida
 * o item segue para `/app/expedicao` (rollback seguro).
 */
import { readFileSync } from "node:fs";
import path from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/env", () => ({
  env: {
    EXPEDICAO_CONSOLE_EMBER_ENABLED: "false",
    EXPEDICAO_CONSOLE_EMBER_ORGS: "",
    EXPEDICAO_CONSOLE_EMBER_URL: "",
  },
}));

import { env } from "@/lib/env";
import {
  consoleEmberAtivoParaOrg,
  HREF_MENU_EXPEDICAO_PADRAO,
  hrefDoBotaoNovoConsole,
  hrefDoMenuExpedicao,
  urlDaZonaExpedicao,
} from "@/lib/expedicao/menu-expedicao";
import {
  comHrefExpedicao,
  ehHrefExterno,
  HREF_EXPEDICAO_INTERNO,
  hrefParaAtivo,
  searchable,
  sidebarGroups,
} from "@/lib/navigation/registry";
import { destinosDoDock } from "@/components/shell/MobileDock";

const ORG_A = "0a000000-0000-4000-8000-000000000001";
const ORG_B = "0b000000-0000-4000-8000-000000000002";
const ZONA = "https://zona-expedicao.exemplo.test";
const LIGADO = { habilitada: "true", orgs: ORG_A, urlZona: ZONA };

function ler(relativo: string): string {
  return readFileSync(path.join(process.cwd(), relativo), "utf8");
}

afterEach(() => {
  env.EXPEDICAO_CONSOLE_EMBER_ENABLED = "false";
  env.EXPEDICAO_CONSOLE_EMBER_ORGS = "";
  env.EXPEDICAO_CONSOLE_EMBER_URL = "";
});

describe("PR-F — item Expedição do menu: flag + allowlist + URL configurada", () => {
  it("flag ligada + org na allowlist + URL configurada → href da zona", () => {
    expect(hrefDoMenuExpedicao(ORG_A, LIGADO)).toBe(ZONA);
    expect(hrefDoMenuExpedicao(ORG_A, { ...LIGADO, urlZona: `${ZONA}/` })).toBe(ZONA);
    expect(
      hrefDoMenuExpedicao(` ${ORG_A.toUpperCase()} `, {
        habilitada: " TRUE ",
        orgs: ` ${ORG_B}, ${ORG_A.toUpperCase()} `,
        urlZona: ` ${ZONA} `,
      }),
    ).toBe(ZONA);
  });

  it("flag desligada/ausente/inválida → /app/expedicao mesmo com URL e org na allowlist", () => {
    for (const habilitada of ["false", "", null, undefined, "1", "true-ish"]) {
      expect(
        hrefDoMenuExpedicao(ORG_A, { habilitada, orgs: ORG_A, urlZona: ZONA }),
        String(habilitada),
      ).toBe("/app/expedicao");
      expect(consoleEmberAtivoParaOrg(ORG_A, { habilitada, orgs: ORG_A, urlZona: ZONA })).toBe(
        false,
      );
    }
  });

  it("org fora da allowlist / allowlist vazia / só inválida → /app/expedicao", () => {
    expect(hrefDoMenuExpedicao(ORG_B, LIGADO)).toBe("/app/expedicao");
    expect(hrefDoMenuExpedicao(ORG_A, { ...LIGADO, orgs: "" })).toBe("/app/expedicao");
    expect(hrefDoMenuExpedicao(ORG_A, { ...LIGADO, orgs: " , nao-uuid , " })).toBe(
      "/app/expedicao",
    );
  });

  it("sem sessão/org → /app/expedicao", () => {
    for (const orgId of [null, undefined, "", "   "]) {
      expect(hrefDoMenuExpedicao(orgId, LIGADO)).toBe("/app/expedicao");
      expect(consoleEmberAtivoParaOrg(orgId, LIGADO)).toBe(false);
    }
  });

  it("URL ausente ou inválida → /app/expedicao (nunca link quebrado ou esquema perigoso)", () => {
    for (const urlZona of [
      "",
      "   ",
      null,
      undefined,
      "nao-e-url",
      "ftp://zona.exemplo.test",
      "http://zona.exemplo.test",
      "javascript:alert(1)",
      "https://usuario:senha@zona.exemplo.test",
      "https://zona.exemplo.test?x=1",
      "https://zona.exemplo.test#bloco",
      "https://zona.exemplo.test/a b",
    ]) {
      expect(
        hrefDoMenuExpedicao(ORG_A, { ...LIGADO, urlZona }),
        String(urlZona),
      ).toBe("/app/expedicao");
      expect(urlDaZonaExpedicao({ urlZona }), String(urlZona)).toBeNull();
    }
  });

  it("sem config explícita lê o env do servidor (default desligado)", () => {
    expect(hrefDoMenuExpedicao(ORG_A)).toBe("/app/expedicao");
    env.EXPEDICAO_CONSOLE_EMBER_ENABLED = "true";
    env.EXPEDICAO_CONSOLE_EMBER_ORGS = ORG_A;
    env.EXPEDICAO_CONSOLE_EMBER_URL = `${ZONA}/`;
    expect(hrefDoMenuExpedicao(ORG_A)).toBe(ZONA);
    expect(hrefDoMenuExpedicao(ORG_B)).toBe("/app/expedicao");
  });

  it("fallback é o caminho interno /app/expedicao (tela antiga)", () => {
    expect(HREF_MENU_EXPEDICAO_PADRAO).toBe("/app/expedicao");
    expect(HREF_EXPEDICAO_INTERNO).toBe("/app/expedicao");
  });

  it("botão Novo console da tela antiga usa a mesma regra: visível só com flag+allowlist+URL", () => {
    expect(hrefDoBotaoNovoConsole(ORG_A, LIGADO)).toBe(ZONA);
    expect(hrefDoBotaoNovoConsole(ORG_A, { ...LIGADO, urlZona: `${ZONA}/` })).toBe(ZONA);

    // flag off/ausente/inválida, org fora/sem org, URL ausente/inválida/http → oculto
    expect(hrefDoBotaoNovoConsole(ORG_A, { ...LIGADO, habilitada: "false" })).toBeNull();
    expect(hrefDoBotaoNovoConsole(ORG_A, { ...LIGADO, habilitada: "" })).toBeNull();
    expect(hrefDoBotaoNovoConsole(ORG_B, LIGADO)).toBeNull();
    expect(hrefDoBotaoNovoConsole(null, LIGADO)).toBeNull();
    for (const urlZona of ["", "   ", "nao-e-url", "http://zona.exemplo.test", "javascript:alert(1)"]) {
      expect(hrefDoBotaoNovoConsole(ORG_A, { ...LIGADO, urlZona }), String(urlZona)).toBeNull();
    }
  });
});

describe("PR-F — projeções do menu usam o href resolvido sem afetar o resto", () => {
  it("sidebar troca só o item Expedição; sem override nada muda", () => {
    const sem = sidebarGroups(true, "admin").flatMap((g) => g.items);
    expect(sem.find((d) => d.label === "Expedição")?.href).toBe("/app/expedicao");

    const com = sidebarGroups(true, "admin", ZONA).flatMap((g) => g.items);
    expect(com.find((d) => d.label === "Expedição")?.href).toBe(ZONA);
    expect(com.find((d) => d.label === "Pedidos")?.href).toBe(
      sem.find((d) => d.label === "Pedidos")?.href,
    );
    expect(com.filter((d) => d.href === ZONA)).toHaveLength(1);
  });

  it("⌘K/busca (searchable) e dock mobile também usam o href resolvido", () => {
    const telas = searchable(true, "admin", ZONA);
    expect(telas.find((d) => d.label === "Expedição")?.href).toBe(ZONA);

    const dock = destinosDoDock(true, "admin", ZONA);
    expect(dock.find((d) => d.label === "Expedição")?.href).toBe(ZONA);
    expect(dock.map((d) => hrefParaAtivo(d.href))).toEqual([
      "/app/indicadores",
      "/app/pedidos",
      "/app/expedicao",
      "/app/inbox",
    ]);
  });

  it("URL externa é reconhecida e o item segue ativo em /app/expedicao", () => {
    expect(ehHrefExterno(ZONA)).toBe(true);
    expect(ehHrefExterno("/app/expedicao")).toBe(false);
    expect(ehHrefExterno("/app/expedicao/console")).toBe(false);
    expect(hrefParaAtivo(ZONA)).toBe("/app/expedicao");
    expect(hrefParaAtivo("/app/pedidos")).toBe("/app/pedidos");
    expect(comHrefExpedicao(searchable(true, "admin")[0]!, ZONA)).toBe(searchable(true, "admin")[0]);
  });
});

describe("PR-F — fiação no servidor/cliente e ausência de hardcode", () => {
  it("layout resolve no servidor e passa o href pelo AuthProvider", () => {
    const layout = ler("app/app/layout.tsx");
    expect(layout).toContain('import { hrefDoMenuExpedicao } from "@/lib/expedicao/menu-expedicao"');
    expect(layout).toContain("const expedicaoHref = hrefDoMenuExpedicao(activeOrg?.orgId ?? null)");
    expect(layout).toContain("expedicaoHref={expedicaoHref}");

    const auth = ler("hooks/auth/AuthProvider.tsx");
    expect(auth).toContain("expedicaoHref");
  });

  it("menu (sidebar, dock, ⌘K e busca) passa o expedicaoHref recebido", () => {
    for (const arquivo of [
      "components/shell/Sidebar.tsx",
      "components/shell/MobileDock.tsx",
      "components/shell/CommandPalette.tsx",
      "app/app/busca/_client.tsx",
    ]) {
      const fonte = ler(arquivo);
      expect(fonte, arquivo).toContain("expedicaoHref");
      expect(fonte, arquivo).toContain("useAuth()");
    }
    expect(ler("components/shell/CommandPalette.tsx")).toContain("window.location.assign(href)");
    expect(ler("app/app/busca/_client.tsx")).toContain("window.location.assign(primeiro.href)");
  });

  it("não hardcoda o host da zona e mantém /app/expedicao como tela antiga sem redirect", () => {
    for (const arquivo of [
      "lib/expedicao/menu-expedicao.ts",
      "lib/navigation/registry.ts",
      "app/app/layout.tsx",
      "hooks/auth/AuthProvider.tsx",
      "components/shell/Sidebar.tsx",
      "components/shell/MobileDock.tsx",
      "components/shell/CommandPalette.tsx",
      "app/app/busca/_client.tsx",
    ]) {
      const fonte = ler(arquivo);
      expect(fonte, arquivo).not.toContain("expedicao.billhigiene.tech");
    }
    for (const arquivo of [
      "app/app/layout.tsx",
      "components/shell/Sidebar.tsx",
      "components/shell/MobileDock.tsx",
      "components/shell/CommandPalette.tsx",
      "app/app/busca/_client.tsx",
    ]) {
      expect(ler(arquivo), arquivo).not.toContain("EXPEDICAO_CONSOLE_EMBER_ENABLED");
    }

    const pagina = ler("app/app/expedicao/page.tsx");
    expect(pagina).not.toMatch(/redirect\s*\(\s*["'`]\/app\/expedicao\/(console|antigo)/);
    expect(pagina).not.toContain("/app/expedicao/console");
    expect(pagina).not.toContain("/app/expedicao/antigo");

    const cliente = ler("app/app/expedicao/_client.tsx");
    expect(cliente).not.toMatch(/EXPEDICAO_CONSOLE_EMBER/);
    expect(cliente).toContain("novoConsoleHref");
    expect(cliente).toContain('data-testid="expedicao-novo-console"');
    expect(cliente).toContain("href={novoConsoleHref}");
    expect(cliente).not.toContain("/app/expedicao/console");

    // O botão "Novo console" é resolvido no servidor pela mesma regra do menu;
    // sem flag+allowlist+URL o valor é null e nada é renderizado.
    expect(pagina).toContain("hrefDoBotaoNovoConsole");
    expect(pagina).toContain("hrefDoBotaoNovoConsole(activeOrg.orgId)");
    expect(pagina).toContain("novoConsoleHref={novoConsoleHref}");
  });

  it("variável de ambiente documentada no .env.example e em lib/env.ts", () => {
    expect(ler(".env.example")).toMatch(/^EXPEDICAO_CONSOLE_EMBER_URL=/m);
    expect(ler("lib/env.ts")).toContain("EXPEDICAO_CONSOLE_EMBER_URL");
  });
});
