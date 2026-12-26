import fs from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

/**
 * Papéis semânticos (F0, Plano 02) — o alias não pode pintar diferente.
 *
 * O bloco de papéis em app/globals.css só pode conter `var(--color-*)`: nenhum
 * hex novo, nenhum valor alterado. Os testes abaixo resolvem a cadeia de
 * `var()` nos dois temas, comparam cada papel ao token canônico que ele
 * espelha e recalculam os contrastes que a decisão de design usa (na paleta
 * shadcn/ui neutral de 19/12/2026, `accent-fg/accent` claro = 17,18:1 e
 * escuro = 14,23:1; passa AA e chega a AAA).
 */
const RAIZ = process.cwd();
const CSS = fs.readFileSync(path.join(RAIZ, "app", "globals.css"), "utf8");

type Tema = "light" | "dark";

function blocos(seletor: string): string[] {
  const rx = new RegExp(`^${seletor.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*\\{`, "gm");
  const out: string[] = [];
  for (const m of CSS.matchAll(rx)) {
    const inicio = m.index ?? 0;
    const fim = CSS.indexOf("\n}", inicio);
    out.push(CSS.slice(inicio, fim < 0 ? CSS.length : fim));
  }
  return out;
}

function declaracoes(seletor: string): Map<string, string> {
  const mapa = new Map<string, string>();
  for (const b of blocos(seletor)) {
    for (const m of b.matchAll(/^\s*(--[a-z0-9-]+)\s*:\s*([^;]+);/gim)) {
      mapa.set(m[1]!, m[2]!.trim());
    }
  }
  return mapa;
}

function tema(t: Tema): Map<string, string> {
  const mapa = new Map<string, string>();
  for (const [k, v] of declaracoes(":root")) mapa.set(k, v);
  const alvo = t === "light" ? '[data-theme="light"]' : '[data-theme="dark"]';
  for (const [k, v] of declaracoes(alvo)) mapa.set(k, v);
  return mapa;
}

const LIGHT = tema("light");
const DARK = tema("dark");

function resolver(mapa: Map<string, string>, nome: string, passos = 0): string {
  const valor = mapa.get(nome);
  if (valor === undefined) throw new Error(`token ausente: ${nome}`);
  const ref = /^var\((--[a-z0-9-]+)\)$/i.exec(valor);
  if (ref) {
    if (passos > 10) throw new Error(`ciclo de var() em ${nome}`);
    return resolver(mapa, ref[1]!, passos + 1);
  }
  return valor;
}

function rgb(cor: string): [number, number, number, number?] {
  const hex = /^#([0-9a-f]{6})$/i.exec(cor.trim());
  if (hex) {
    const n = hex[1]!;
    return [
      parseInt(n.slice(0, 2), 16),
      parseInt(n.slice(2, 4), 16),
      parseInt(n.slice(4, 6), 16),
    ];
  }
  const rgba = /^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:[,/\s]+([\d.]+))?\s*\)$/i.exec(
    cor.trim(),
  );
  if (rgba) {
    return [
      Number(rgba[1]),
      Number(rgba[2]),
      Number(rgba[3]),
      rgba[4] === undefined ? 1 : Number(rgba[4]),
    ];
  }
  throw new Error(`cor não reconhecida: ${cor}`);
}

function luminancia(cor: string, fundo?: string): number {
  const [r0, g0, b0, a = 1] = rgb(cor);
  let r = r0;
  let g = g0;
  let b = b0;
  if (a < 1) {
    if (!fundo) throw new Error("cor com alfa precisa de fundo para compor");
    const [fr, fg, fb] = rgb(fundo);
    r = r * a + fr * (1 - a);
    g = g * a + fg * (1 - a);
    b = b * a + fb * (1 - a);
  }
  const lin = (c: number) => {
    const v = c / 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

function contraste(fg: string, bg: string, fundoDaComposicao?: string): number {
  const a = luminancia(fg, fundoDaComposicao ?? bg);
  const b = luminancia(bg, fundoDaComposicao ?? bg);
  const [hi, lo] = a >= b ? [a, b] : [b, a];
  return Number(((hi + 0.05) / (lo + 0.05)).toFixed(2));
}

const ESPERADO: Record<Tema, Record<string, string>> = {
  light: {
    "--surface-0": "--color-bg",
    "--surface-1": "--color-surface",
    "--surface-2": "--color-surface-elevated",
    "--ink": "--color-text",
    "--ink-muted": "--color-text-muted",
    "--ink-subtle": "--color-text-subtle",
    "--line-hairline": "--color-border",
    "--line-strong": "--color-border-strong",
    "--line-control": "--color-border-control",
    "--focus-ring": "--color-border-control",
    "--accent": "--color-accent",
    "--accent-fg": "--color-accent-fg",
    "--accent-hover": "--color-accent-hover",
    "--accent-ink": "--color-accent-ink",
    "--accent-soft": "--color-accent-soft",
    "--status-success-bg": "--color-success-bg",
    "--status-success-fg": "--color-success-fg",
    "--status-warning-bg": "--color-warning-bg",
    "--status-warning-fg": "--color-warning-fg",
    "--status-error-bg": "--color-error-bg",
    "--status-error-fg": "--color-error-fg",
    "--status-info-bg": "--color-info-bg",
    "--status-info-fg": "--color-info-fg",
  },
  dark: {
    "--surface-0": "--color-bg",
    "--surface-1": "--color-surface",
    "--surface-2": "--color-surface-elevated",
    "--ink": "--color-text",
    "--ink-muted": "--color-text-muted",
    "--ink-subtle": "--color-text-subtle",
    "--line-hairline": "--color-border",
    "--line-strong": "--color-border-strong",
    "--line-control": "--color-border-control",
    "--focus-ring": "--color-border-control",
    "--accent": "--color-accent",
    "--accent-fg": "--color-accent-fg",
    "--accent-hover": "--color-accent-hover",
    "--accent-ink": "--color-accent-ink",
    "--accent-soft": "--color-accent-soft",
    "--status-success-bg": "--color-success-bg",
    "--status-success-fg": "--color-success-fg",
    "--status-warning-bg": "--color-warning-bg",
    "--status-warning-fg": "--color-warning-fg",
    "--status-error-bg": "--color-error-bg",
    "--status-error-fg": "--color-error-fg",
    "--status-info-bg": "--color-info-bg",
    "--status-info-fg": "--color-info-fg",
  },
};

describe("papéis semânticos F0 — aliases fiéis ao token canônico", () => {
  for (const t of ["light", "dark"] as const) {
    it(`todo papel de ${t} resolve para o mesmo valor do token canônico`, () => {
      const mapa = t === "light" ? LIGHT : DARK;
      for (const [papel, canonico] of Object.entries(ESPERADO[t])) {
        expect(resolver(mapa, papel), `${t}: ${papel} ≠ ${canonico}`).toBe(
          resolver(mapa, canonico),
        );
      }
    });
  }

  it("o bloco de papéis não declara hex nem rgba literal — só var()", () => {
    const inicio = CSS.indexOf("Papéis semânticos — aliases de leitura");
    const fim = CSS.indexOf("Ponte token → utilitário", inicio);
    expect(inicio).toBeGreaterThan(0);
    expect(fim).toBeGreaterThan(inicio);
    const bloco = CSS.slice(inicio, fim);
    expect(bloco).not.toMatch(/#[0-9a-f]{3,8}\b/i);
    expect(bloco).not.toMatch(/rgba?\(/i);
  });

  it("os tokens canônicos são a paleta shadcn/ui neutral (direção de 19/12/2026)", () => {
    const light = {
      "--color-bg": "#ffffff",
      "--color-surface": "#ffffff",
      "--color-surface-elevated": "#f5f5f5",
      "--color-text": "#0a0a0a",
      "--color-text-muted": "#525252",
      "--color-text-subtle": "#525252",
      "--color-border": "#e5e5e5",
      "--color-border-strong": "#d4d4d4",
      "--color-border-control": "#737373",
      "--color-accent-50": "#fafafa",
      "--color-accent-100": "#f5f5f5",
      "--color-accent-200": "#e5e5e5",
      "--color-accent-300": "#d4d4d4",
      "--color-accent-400": "#a1a1a1",
      "--color-accent-500": "#737373",
      "--color-accent-600": "#525252",
      "--color-accent-700": "#404040",
      "--color-accent-800": "#262626",
      "--color-accent-900": "#171717",
      "--color-accent-950": "#0a0a0a",
      "--color-accent": "var(--color-accent-900)",
      "--color-accent-fg": "var(--color-accent-50)",
      "--color-accent-soft": "var(--color-accent-100)",
      "--color-accent-hover": "var(--color-accent-800)",
      "--color-accent-ink": "var(--color-accent-900)",
      "--color-destructive": "#e7000b",
      "--color-destructive-fg": "#fafafa",
    };
    const dark = {
      "--color-bg": "#0a0a0a",
      "--color-surface": "#171717",
      "--color-surface-elevated": "#262626",
      "--color-text": "#fafafa",
      "--color-text-muted": "#a1a1a1",
      "--color-text-subtle": "#a1a1a1",
      "--color-border": "rgba(255, 255, 255, 0.10)",
      "--color-border-strong": "rgba(255, 255, 255, 0.20)",
      "--color-border-control": "#737373",
      "--color-accent": "var(--color-accent-200)",
      "--color-accent-fg": "var(--color-accent-900)",
      "--color-accent-soft": "var(--color-accent-800)",
      "--color-accent-hover": "var(--color-accent-300)",
      "--color-accent-ink": "var(--color-accent-200)",
      "--color-destructive": "#ff6467",
      "--color-destructive-fg": "#171717",
    };
    for (const [k, v] of Object.entries(light)) expect(LIGHT.get(k), `light ${k}`).toBe(v);
    for (const [k, v] of Object.entries(dark)) expect(DARK.get(k), `dark ${k}`).toBe(v);
  });
});

describe("contrastes dos papéis — calculados dos hex, não medidos em tela", () => {
  const pares: Array<{ nome: string; t: Tema; fg: string; bg: string; esperado: number }> = [
    { nome: "ink/surface-1", t: "light", fg: "--ink", bg: "--surface-1", esperado: 19.8 },
    { nome: "ink/surface-1", t: "dark", fg: "--ink", bg: "--surface-1", esperado: 17.18 },
    { nome: "ink-muted/surface-1", t: "light", fg: "--ink-muted", bg: "--surface-1", esperado: 7.81 },
    { nome: "ink-muted/surface-1", t: "dark", fg: "--ink-muted", bg: "--surface-1", esperado: 6.94 },
    { nome: "ink-muted/surface-2", t: "light", fg: "--ink-muted", bg: "--surface-2", esperado: 7.17 },
    { nome: "ink-muted/surface-2", t: "dark", fg: "--ink-muted", bg: "--surface-2", esperado: 5.86 },
    { nome: "ink-subtle/surface-1", t: "light", fg: "--ink-subtle", bg: "--surface-1", esperado: 7.81 },
    { nome: "ink-subtle/surface-1", t: "dark", fg: "--ink-subtle", bg: "--surface-1", esperado: 6.94 },
    { nome: "line-hairline/surface-1", t: "light", fg: "--line-hairline", bg: "--surface-1", esperado: 1.26 },
    { nome: "line-hairline/surface-1", t: "dark", fg: "--line-hairline", bg: "--surface-1", esperado: 1.32 },
    { nome: "line-control/surface-1", t: "light", fg: "--line-control", bg: "--surface-1", esperado: 4.74 },
    { nome: "line-control/surface-1", t: "dark", fg: "--line-control", bg: "--surface-1", esperado: 3.78 },
    { nome: "line-control/surface-0 (Input)", t: "light", fg: "--line-control", bg: "--surface-0", esperado: 4.74 },
    { nome: "line-control/surface-0 (Input)", t: "dark", fg: "--line-control", bg: "--surface-0", esperado: 4.18 },
    { nome: "line-control/surface-2 (muted)", t: "light", fg: "--line-control", bg: "--surface-2", esperado: 4.35 },
    { nome: "line-control/surface-2 (muted)", t: "dark", fg: "--line-control", bg: "--surface-2", esperado: 3.19 },
    { nome: "accent-fg/accent", t: "light", fg: "--accent-fg", bg: "--accent", esperado: 17.18 },
    { nome: "accent-fg/accent", t: "dark", fg: "--accent-fg", bg: "--accent", esperado: 14.23 },
    { nome: "accent-ink/surface-1", t: "light", fg: "--accent-ink", bg: "--surface-1", esperado: 17.93 },
    { nome: "accent-ink/surface-1", t: "dark", fg: "--accent-ink", bg: "--surface-1", esperado: 14.23 },
    { nome: "accent-ink/accent-soft", t: "light", fg: "--accent-ink", bg: "--accent-soft", esperado: 16.44 },
    { nome: "accent-ink/accent-soft", t: "dark", fg: "--accent-ink", bg: "--accent-soft", esperado: 12.01 },
  ];

  it.each(pares)("$nome ($t) = $esperado:1", ({ t, fg, bg, esperado }) => {
    const mapa = t === "light" ? LIGHT : DARK;
    expect(contraste(resolver(mapa, fg), resolver(mapa, bg))).toBeCloseTo(esperado, 2);
  });

  const status: Array<{ nome: string; t: Tema; esperado: number }> = [
    { nome: "success", t: "light", esperado: 5.66 },
    { nome: "warning", t: "light", esperado: 5.24 },
    { nome: "error", t: "light", esperado: 6.5 },
    { nome: "info", t: "light", esperado: 6.12 },
    { nome: "success", t: "dark", esperado: 6.51 },
    { nome: "warning", t: "dark", esperado: 6.61 },
    { nome: "error", t: "dark", esperado: 5.61 },
    { nome: "info", t: "dark", esperado: 6.77 },
  ];

  it.each(status)("status $nome ($t): tinta sobre lavagem composta = $esperado:1", ({ nome, t, esperado }) => {
    const mapa = t === "light" ? LIGHT : DARK;
    const fg = resolver(mapa, `--status-${nome}-fg`);
    const bg = resolver(mapa, `--status-${nome}-bg`);
    const surface = resolver(mapa, "--surface-1");
    // A D2 arredonda a lavagem composta para hex antes de calcular; a diferença
    // de 0,01–0,04 é só esse arredondamento. O piso AA/AAA e a ordem não mudam.
    expect(Math.abs(contraste(fg, bg, surface) - esperado)).toBeLessThanOrEqual(0.05);
  });

  it("piso AA de texto (4,5:1) e de componente (3:1) nos pares de papel", () => {
    for (const t of ["light", "dark"] as const) {
      const mapa = t === "light" ? LIGHT : DARK;
      const c = (fg: string, bg: string) => contraste(resolver(mapa, fg), resolver(mapa, bg));
      expect(c("--ink", "--surface-1")).toBeGreaterThanOrEqual(4.5);
      expect(c("--ink-muted", "--surface-1")).toBeGreaterThanOrEqual(4.5);
      expect(c("--ink-subtle", "--surface-1")).toBeGreaterThanOrEqual(4.5);
      expect(c("--line-control", "--surface-1")).toBeGreaterThanOrEqual(3);
      expect(c("--line-control", "--surface-0")).toBeGreaterThanOrEqual(3);
    }
  });

  it("accent-fg/accent atinge AAA nos dois temas com o primary neutro do shadcn", () => {
    // 17,18 no claro e 14,23 no escuro (calculado dos hex). Não é selo de
    // conformidade global: é só este par.
    for (const mapa of [LIGHT, DARK]) {
      const r = contraste(resolver(mapa, "--accent-fg"), resolver(mapa, "--accent"));
      expect(r).toBeGreaterThanOrEqual(7);
    }
  });
  it("alvos que a direção adiou NÃO existem como alias em F0", () => {
    for (const proibido of ["--surface-3", "--selected-bg", "--selected-border"]) {
      expect(LIGHT.has(proibido), proibido).toBe(false);
      expect(DARK.has(proibido), proibido).toBe(false);
    }
  });

  it("--focus-ring é o neutro fixo #737373 nos dois temas (direção §3)", () => {
    for (const mapa of [LIGHT, DARK]) {
      expect(resolver(mapa, "--focus-ring")).toBe("#737373");
      expect(resolver(mapa, "--focus-ring")).toBe(resolver(mapa, "--line-control"));
    }
  });

  it("tokens oficiais de sidebar (shadcn/ui neutral) existem nos dois temas", () => {
    const claro = {
      "--sidebar": "#fafaf9",
      "--sidebar-foreground": "#0a0a0a",
      "--sidebar-primary": "#171717",
      "--sidebar-primary-foreground": "#fafafa",
      "--sidebar-accent": "#f0efed",
      "--sidebar-accent-foreground": "#0a0a0a",
      "--sidebar-border": "#e7e5e2",
      "--sidebar-ring": "#737373",
      "--sidebar-active": "#ecebe8",
      "--sidebar-active-foreground": "#0a0a0a",
      "--sidebar-icon": "#737373",
      "--sidebar-label": "#6b6b6b",
      "--sidebar-divider": "#efedea",
    };
    const escuro = {
      "--sidebar": "#131313",
      "--sidebar-foreground": "#fafafa",
      "--sidebar-primary": "#e5e5e5",
      "--sidebar-primary-foreground": "#171717",
      "--sidebar-accent": "#1f1f1f",
      "--sidebar-accent-foreground": "#fafafa",
      "--sidebar-border": "rgba(255, 255, 255, 0.10)",
      "--sidebar-ring": "#a1a1a1",
      "--sidebar-active": "#262626",
      "--sidebar-active-foreground": "#fafafa",
      "--sidebar-icon": "#8b8b8b",
      "--sidebar-label": "#8b8b8b",
      "--sidebar-divider": "rgba(255, 255, 255, 0.06)",
    };
    for (const [k, v] of Object.entries(claro)) expect(resolver(LIGHT, k), `light ${k}`).toBe(v);
    for (const [k, v] of Object.entries(escuro)) expect(resolver(DARK, k), `dark ${k}`).toBe(v);
  });

  it("pares de texto e anel do sidebar passam o piso AA nos dois temas", () => {
    for (const t of ["light", "dark"] as const) {
      const mapa = t === "light" ? LIGHT : DARK;
      const c = (fg: string, bg: string) => contraste(resolver(mapa, fg), resolver(mapa, bg));
      expect(c("--sidebar-foreground", "--sidebar"), `${t} sidebar fg`).toBeGreaterThanOrEqual(4.5);
      expect(
        c("--sidebar-primary-foreground", "--sidebar-primary"),
        `${t} sidebar primary`,
      ).toBeGreaterThanOrEqual(4.5);
      expect(
        c("--sidebar-accent-foreground", "--sidebar-accent"),
        `${t} sidebar accent`,
      ).toBeGreaterThanOrEqual(4.5);
      // Texto do item ativo, rótulo de grupo (12 px) e accent/active.
      expect(c("--sidebar-active-foreground", "--sidebar-active"), `${t} sidebar active`).toBeGreaterThanOrEqual(4.5);
      expect(c("--sidebar-label", "--sidebar"), `${t} sidebar label`).toBeGreaterThanOrEqual(4.5);
      expect(c("--sidebar-label", "--sidebar-accent"), `${t} sidebar label/accent`).toBeGreaterThanOrEqual(4.5);
      // Anel de foco sobre o fundo do sidebar, hover (accent) e ativo.
      expect(c("--sidebar-ring", "--sidebar"), `${t} sidebar ring`).toBeGreaterThanOrEqual(3);
      expect(c("--sidebar-ring", "--sidebar-accent"), `${t} sidebar ring/accent`).toBeGreaterThanOrEqual(3);
      expect(c("--sidebar-ring", "--sidebar-active"), `${t} sidebar ring/active`).toBeGreaterThanOrEqual(3);
      // Ícone inativo e marcador ativo (componentes: piso 3:1).
      expect(c("--sidebar-icon", "--sidebar"), `${t} sidebar icon`).toBeGreaterThanOrEqual(3);
      expect(c("--sidebar-icon", "--sidebar-accent"), `${t} sidebar icon/accent`).toBeGreaterThanOrEqual(3);
      expect(c("--sidebar-primary", "--sidebar-active"), `${t} sidebar marker/active`).toBeGreaterThanOrEqual(3);
    }
  });

  it("novos papéis de sidebar têm contraste calculado igual à spec §4.2", () => {
    const pares: Array<{ nome: string; t: Tema; fg: string; bg: string; esperado: number }> = [
      { nome: "foreground/sidebar", t: "light", fg: "--sidebar-foreground", bg: "--sidebar", esperado: 18.96 },
      { nome: "foreground/sidebar", t: "dark", fg: "--sidebar-foreground", bg: "--sidebar", esperado: 17.8 },
      { nome: "label/sidebar", t: "light", fg: "--sidebar-label", bg: "--sidebar", esperado: 5.1 },
      { nome: "label/sidebar", t: "dark", fg: "--sidebar-label", bg: "--sidebar", esperado: 5.45 },
      { nome: "foreground/active", t: "light", fg: "--sidebar-foreground", bg: "--sidebar-active", esperado: 16.61 },
      { nome: "foreground/active", t: "dark", fg: "--sidebar-foreground", bg: "--sidebar-active", esperado: 14.5 },
      { nome: "icon/sidebar", t: "light", fg: "--sidebar-icon", bg: "--sidebar", esperado: 4.54 },
      { nome: "icon/sidebar", t: "dark", fg: "--sidebar-icon", bg: "--sidebar", esperado: 5.45 },
      { nome: "ring/sidebar", t: "light", fg: "--sidebar-ring", bg: "--sidebar", esperado: 4.54 },
      { nome: "ring/sidebar", t: "dark", fg: "--sidebar-ring", bg: "--sidebar", esperado: 7.19 },
      { nome: "primary-foreground/primary", t: "light", fg: "--sidebar-primary-foreground", bg: "--sidebar-primary", esperado: 17.18 },
      { nome: "primary-foreground/primary", t: "dark", fg: "--sidebar-primary-foreground", bg: "--sidebar-primary", esperado: 14.23 },
    ];
    for (const { t, fg, bg, esperado } of pares) {
      const mapa = t === "light" ? LIGHT : DARK;
      expect(contraste(resolver(mapa, fg), resolver(mapa, bg))).toBeCloseTo(esperado, 2);
    }
  });

  it("sidebar ganha ponte em @theme inline para os utilitários", () => {
    const tema = CSS.slice(CSS.indexOf("@theme inline"));
    for (const nome of [
      "sidebar",
      "sidebar-foreground",
      "sidebar-primary",
      "sidebar-primary-foreground",
      "sidebar-accent",
      "sidebar-accent-foreground",
      "sidebar-border",
      "sidebar-ring",
      "sidebar-active",
      "sidebar-active-foreground",
      "sidebar-icon",
      "sidebar-label",
      "sidebar-divider",
    ]) {
      expect(tema, nome).toContain(`--color-${nome}: var(--${nome});`);
    }
  });

  it("--accent-soft é opaco: #f5f5f5 no claro e #262626 no escuro (shadcn neutral)", () => {
    expect(resolver(LIGHT, "--accent-soft")).toBe("#f5f5f5");
    expect(resolver(DARK, "--accent-soft")).toBe("#262626");
  });
});

describe("CSS composto — colisão com uimaxxing.css e canais RGB", () => {
  const UIMAXXING = fs.readFileSync(path.join(RAIZ, "app", "uimaxxing.css"), "utf8");

  type BlocoCss = { seletor: string; corpo: string; indice: number };
  const SELETOR_ALVO =
    /(:root\[data-theme="light"\]|\[data-theme="light"\]|\[data-theme="dark"\]|:root)\s*\{/g;

  function blocosCompostos(css: string): BlocoCss[] {
    const out: BlocoCss[] = [];
    for (const m of css.matchAll(SELETOR_ALVO)) {
      const inicio = m.index ?? 0;
      const fim = css.indexOf("\n}", inicio);
      out.push({
        seletor: m[1]!,
        corpo: css.slice(inicio, fim < 0 ? css.length : fim),
        indice: inicio,
      });
    }
    return out;
  }

  const especificidade = (sel: string) => (sel === ':root[data-theme="light"]' ? 20 : 10);

  /** Cascata aproximada dos seletores de tema: uimaxxing.css é importado antes de globals.css. */
  function mapaComposto(tema: Tema): Map<string, string> {
    const escolhas = new Map<string, { valor: string; esp: number; ordem: number }>();
    let ordem = 0;
    for (const css of [UIMAXXING, CSS]) {
      for (const bloco of blocosCompostos(css).sort((a, b) => a.indice - b.indice)) {
        const aplica =
          bloco.seletor === ":root" ||
          (tema === "dark" && bloco.seletor === '[data-theme="dark"]') ||
          (tema === "light" &&
            (bloco.seletor === '[data-theme="light"]' ||
              bloco.seletor === ':root[data-theme="light"]'));
        if (!aplica) continue;
        for (const m of bloco.corpo.matchAll(/^\s*(--[a-z0-9-]+)\s*:\s*([^;]+);/gim)) {
          const nome = m[1]!;
          const valor = m[2]!.trim();
          const candidato = { valor, esp: especificidade(bloco.seletor), ordem: ordem++ };
          const atual = escolhas.get(nome);
          if (
            !atual ||
            candidato.esp > atual.esp ||
            (candidato.esp === atual.esp && candidato.ordem > atual.ordem)
          ) {
            escolhas.set(nome, candidato);
          }
        }
      }
    }
    return new Map([...escolhas].map(([k, v]) => [k, v.valor]));
  }

  function resolverComposto(mapa: Map<string, string>, nome: string, passos = 0): string {
    const valor = mapa.get(nome);
    if (valor === undefined) throw new Error(`token composto ausente: ${nome}`);
    const ref = /^var\((--[a-z0-9-]+)\)$/i.exec(valor);
    if (ref) {
      if (passos > 10) throw new Error(`ciclo de var() em ${nome}`);
      return resolverComposto(mapa, ref[1]!, passos + 1);
    }
    return valor;
  }

  for (const t of ["light", "dark"] as const) {
    it(`cada papel resolve para o canônico no CSS composto (${t})`, () => {
      const mapa = mapaComposto(t);
      for (const [papel, canonico] of Object.entries(ESPERADO[t])) {
        expect(resolverComposto(mapa, papel), `${t}: ${papel} ≠ ${canonico}`).toBe(
          resolverComposto(mapa, canonico),
        );
      }
    });
  }

  it("nenhum papel de globals.css reusa variável já declarada em outro CSS do app", () => {
    const papeis = new Set(Object.keys(ESPERADO.light));
    const arquivos: string[] = [];
    for (const base of ["app", "components"]) {
      for (const rel of fs.readdirSync(path.join(RAIZ, base), { recursive: true }) as string[]) {
        if (!rel.endsWith(".css")) continue;
        const completo = path.join(base, rel);
        if (completo === path.join("app", "globals.css")) continue;
        arquivos.push(completo);
      }
    }
    expect(arquivos.length).toBeGreaterThan(0);
    const colisoes: string[] = [];
    for (const rel of arquivos) {
      const texto = fs.readFileSync(path.join(RAIZ, rel), "utf8");
      for (const m of texto.matchAll(/^\s*(--[a-z0-9-]+)\s*:/gim)) {
        if (papeis.has(m[1]!)) colisoes.push(`${rel}: ${m[1]}`);
      }
    }
    expect(colisoes, `colisão de nome de papel: ${colisoes.join(", ")}`).toEqual([]);
    expect(papeis.has("--ink")).toBe(true);
  });

  it("variáveis usadas em rgb(var(--x) / α) no uimaxxing.css seguem canais nos dois temas", () => {
    const usados = [
      ...new Set(
        [...UIMAXXING.matchAll(/rgb\(\s*var\((--[a-z0-9-]+)\)/g)].map((m) => m[1]!),
      ),
    ];
    expect(usados).toContain("--raise-tint");
    expect(usados).not.toContain("--ink");
    for (const t of ["light", "dark"] as const) {
      const mapa = mapaComposto(t);
      for (const nome of usados) {
        const valor = resolverComposto(mapa, nome);
        expect(valor, `${t}: ${nome} deveria ser canais RGB, veio "${valor}"`).toMatch(
          /^\d{1,3}\s+\d{1,3}\s+\d{1,3}$/,
        );
      }
    }
  });

  it("--ink é texto (#0a0a0a/#fafafa) e --raise-tint preserva os canais originais (17 17 24 / 255 255 255)", () => {
    const claro = mapaComposto("light");
    const escuro = mapaComposto("dark");
    expect(resolverComposto(claro, "--ink")).toBe("#0a0a0a");
    expect(resolverComposto(escuro, "--ink")).toBe("#fafafa");
    expect(resolverComposto(claro, "--raise-tint")).toBe("17 17 24");
    expect(resolverComposto(escuro, "--raise-tint")).toBe("255 255 255");
  });
});
