import fs from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

/**
 * Papéis semânticos (F0, Plano 02) — o alias não pode pintar diferente.
 *
 * O bloco de papéis em app/globals.css só pode conter `var(--color-*)`: nenhum
 * hex novo, nenhum valor alterado. Os testes abaixo resolvem a cadeia de
 * `var()` nos dois temas, comparam cada papel ao token canônico que ele
 * espelha e recalculam os contrastes que a decisão de design usa (incluindo
 * `accent-fg/accent` claro = 4,80:1 — passa AA, NÃO chega a AAA).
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

  it("os tokens canônicos do baseline continuam com os mesmos valores (0 diff visual)", () => {
    const light = {
      "--color-bg": "#f6f7f9",
      "--color-surface": "#ffffff",
      "--color-surface-elevated": "#fafafa",
      "--color-text": "#181925",
      "--color-text-muted": "#666666",
      "--color-text-subtle": "#6f6f6f",
      "--color-border": "#e7e9ee",
      "--color-border-strong": "#d6dae2",
      "--color-border-control": "#848c98",
      "--color-accent-600": "#7e77f0",
      "--color-accent-fg": "#181925",
      "--color-accent-ink": "var(--color-accent-700)",
    };
    const dark = {
      "--color-bg": "#151515",
      "--color-surface": "#1c1c1c",
      "--color-surface-elevated": "#262626",
      "--color-text": "#f4f4f4",
      "--color-text-muted": "#909090",
      "--color-text-subtle": "#8d8d8d",
      "--color-border": "#313131",
      "--color-border-strong": "#424242",
      "--color-border-control": "#747a82",
      "--color-accent-400": "#a4a5ff",
      "--color-accent-fg": "#151515",
      "--color-accent-ink": "var(--color-accent-400)",
    };
    for (const [k, v] of Object.entries(light)) expect(LIGHT.get(k), `light ${k}`).toBe(v);
    for (const [k, v] of Object.entries(dark)) expect(DARK.get(k), `dark ${k}`).toBe(v);
  });
});

describe("contrastes dos papéis — calculados dos hex, não medidos em tela", () => {
  const pares: Array<{ nome: string; t: Tema; fg: string; bg: string; esperado: number }> = [
    { nome: "ink/surface-1", t: "light", fg: "--ink", bg: "--surface-1", esperado: 17.43 },
    { nome: "ink/surface-1", t: "dark", fg: "--ink", bg: "--surface-1", esperado: 15.49 },
    { nome: "ink-muted/surface-1", t: "light", fg: "--ink-muted", bg: "--surface-1", esperado: 5.74 },
    { nome: "ink-muted/surface-1", t: "dark", fg: "--ink-muted", bg: "--surface-1", esperado: 5.34 },
    { nome: "ink-subtle/surface-1", t: "light", fg: "--ink-subtle", bg: "--surface-1", esperado: 5.02 },
    { nome: "ink-subtle/surface-1", t: "dark", fg: "--ink-subtle", bg: "--surface-1", esperado: 5.13 },
    { nome: "line-hairline/surface-1", t: "light", fg: "--line-hairline", bg: "--surface-1", esperado: 1.21 },
    { nome: "line-hairline/surface-1", t: "dark", fg: "--line-hairline", bg: "--surface-1", esperado: 1.31 },
    { nome: "line-control/surface-1", t: "light", fg: "--line-control", bg: "--surface-1", esperado: 3.39 },
    { nome: "line-control/surface-1", t: "dark", fg: "--line-control", bg: "--surface-1", esperado: 3.93 },
    { nome: "line-control/surface-0 (Input)", t: "light", fg: "--line-control", bg: "--surface-0", esperado: 3.17 },
    { nome: "line-control/surface-0 (Input)", t: "dark", fg: "--line-control", bg: "--surface-0", esperado: 4.22 },
    { nome: "accent-fg/accent", t: "light", fg: "--accent-fg", bg: "--accent", esperado: 4.8 },
    { nome: "accent-fg/accent", t: "dark", fg: "--accent-fg", bg: "--accent", esperado: 8.18 },
    { nome: "accent-ink/surface-1", t: "light", fg: "--accent-ink", bg: "--surface-1", esperado: 5.56 },
    { nome: "accent-ink/surface-1", t: "dark", fg: "--accent-ink", bg: "--surface-1", esperado: 7.63 },
  ];

  it.each(pares)("$nome ($t) = $esperado:1", ({ t, fg, bg, esperado }) => {
    const mapa = t === "light" ? LIGHT : DARK;
    expect(contraste(resolver(mapa, fg), resolver(mapa, bg))).toBeCloseTo(esperado, 2);
  });

  const status: Array<{ nome: string; t: Tema; esperado: number }> = [
    { nome: "success", t: "light", esperado: 5.66 },
    { nome: "warning", t: "light", esperado: 5.25 },
    { nome: "error", t: "light", esperado: 6.5 },
    { nome: "info", t: "light", esperado: 6.11 },
    { nome: "success", t: "dark", esperado: 6.13 },
    { nome: "warning", t: "dark", esperado: 6.21 },
    { nome: "error", t: "dark", esperado: 5.32 },
    { nome: "info", t: "dark", esperado: 6.42 },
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

  it("accent-fg/accent no claro passa AA e NÃO chega a AAA (decisão D7, sem selo)", () => {
    const claro = contraste(resolver(LIGHT, "--accent-fg"), resolver(LIGHT, "--accent"));
    expect(claro).toBeGreaterThanOrEqual(4.5);
    expect(claro).toBeLessThan(7);
  });
  it("alvos que a direção adiou NÃO existem como alias em F0", () => {
    for (const proibido of ["--surface-3", "--focus-ring", "--selected-bg", "--selected-border"]) {
      expect(LIGHT.has(proibido), proibido).toBe(false);
      expect(DARK.has(proibido), proibido).toBe(false);
    }
  });

  it("--accent-soft escuro compõe #323240 sobre surface-1", () => {
    const [r, g, b, a = 1] = rgb(resolver(DARK, "--accent-soft"));
    const [sr, sg, sb] = rgb(resolver(DARK, "--surface-1"));
    const hex = (c: number) => Math.round(c).toString(16).padStart(2, "0");
    const composto = "#" + hex(r * a + sr * (1 - a)) + hex(g * a + sg * (1 - a)) + hex(b * a + sb * (1 - a));
    expect(composto).toBe("#323240");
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

  it("--ink é texto (#181925/#f4f4f4) e --raise-tint preserva os canais originais (17 17 24 / 255 255 255)", () => {
    const claro = mapaComposto("light");
    const escuro = mapaComposto("dark");
    expect(resolverComposto(claro, "--ink")).toBe("#181925");
    expect(resolverComposto(escuro, "--ink")).toBe("#f4f4f4");
    expect(resolverComposto(claro, "--raise-tint")).toBe("17 17 24");
    expect(resolverComposto(escuro, "--raise-tint")).toBe("255 255 255");
  });
});
