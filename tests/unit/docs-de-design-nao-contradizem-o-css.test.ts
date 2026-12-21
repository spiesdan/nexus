/**
 * O DOCUMENTO DE DESIGN NÃO PODE MANDAR DESFAZER O PRODUTO.
 *
 * ─── O QUE FOI MEDIDO (18/11/2026, antes de escrever este gate) ────────────
 *
 * `docs/design-system/README.md` se declarava "Documentação Canônica — v1.0,
 * status Ativa, Sage + Atkinson Hyperlegible + Aerada + Phosphor" e dizia, com
 * todas as letras: "Quando houver conflito entre código e doc, **a doc vence** —
 * ajuste o código".
 *
 * O produto, medido no CSS, é outro desde **2026-09-21** (commit `385e32bb`,
 * "Redesign Nexus UI"): accent **lavanda** (`--color-accent` = `#7e77f0`), fonte
 * **Inter** via `next/font`, e o capítulo 02 chegava a proibir o roxo
 * ("Não importe roxo, azul-bandeira, ciano") — a cor que o produto pinta.
 *
 * Ou seja: quem lesse a pasta canônica e obedecesse a regra reintroduziria Sage
 * num produto lavanda. Documento que envelhece calado é o mesmo defeito que este
 * repositório já pagou caro em outras frentes (AGENTS.md citando versões
 * vencidas, `09-telas-estados` medindo o `page.tsx`, a matriz de rotas gerada).
 *
 * ─── POR QUE UM GATE, E NÃO SÓ A CORREÇÃO ─────────────────────────────────
 *
 * A correção de hoje (faixa de status em cada capítulo + mapa decisão → CSS)
 * envelhece do mesmo jeito se nada a vigiar. As três asserções abaixo são o
 * contrato mínimo:
 *
 *   1. o `DESIGN.md` cita as DUAS cores que o CSS declara — a de referência
 *      (grau 500) e a funcional (grau 600). Trocar o accent no CSS sem atualizar
 *      o documento reprova;
 *   2. a pasta histórica se declara histórica e aponta para `DESIGN.md` e
 *      `app/globals.css`, e afirma que **o CSS vence**;
 *   3. nenhum capítulo usa a fórmula sem qualificação
 *      "Source of truth: `app/design/lib/tokens.ts`" — que é a frase que
 *      apontava para a maquete de abril como se fosse o produto.
 *
 * A asserção 3 é sobre o CABEÇALHO do capítulo (`> **Source of truth:**`), não
 * sobre a prosa: o README precisa CITAR a frase antiga para explicar por que ela
 * foi removida, e um teste que proibisse o texto em qualquer lugar puniria a
 * documentação honesta do próprio defeito.
 */
import fs from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

const RAIZ = process.cwd();

const ler = (...partes: string[]) => fs.readFileSync(path.join(RAIZ, ...partes), "utf8");

const CSS = ler("app", "globals.css");
const DESIGN = ler("DESIGN.md");
const PASTA = path.join(RAIZ, "docs", "design-system");

/** Valor literal de um token no bloco `:root` (primeira declaração do arquivo). */
function hexDoToken(prop: string): string | null {
  const m = new RegExp(`^\\s*${prop}\\s*:\\s*(#[0-9a-fA-F]{6})\\s*;`, "m").exec(CSS);
  return m ? m[1]!.toLowerCase() : null;
}

describe("a paleta declarada no DESIGN.md é a que o CSS pinta", () => {
  it("o CSS tem os dois graus da rampa que o documento cita (claro 900, escuro 200)", () => {
    // `--color-accent` é alias de `--color-accent-900` no claro e `--color-accent-200`
    // no escuro (paleta shadcn/ui neutral, direção de 19/12/2026).
    const raiz = /\n:root \{([\s\S]*?)\n\}/.exec(CSS)?.[1] ?? "";
    const escuro = /\n\[data-theme="dark"\] \{([\s\S]*?)\n\}/.exec(CSS)?.[1] ?? "";
    const aliasClaro = /^\s*--color-accent\s*:\s*var\(--color-accent-(\d{2,3})\)\s*;/m.exec(raiz);
    const aliasEscuro = /^\s*--color-accent\s*:\s*var\(--color-accent-(\d{2,3})\)\s*;/m.exec(escuro);
    expect(aliasClaro?.[1], "accent claro deixou de ser alias da rampa").toBe("900");
    expect(aliasEscuro?.[1], "accent escuro deixou de ser alias da rampa").toBe("200");
    expect(hexDoToken(`--color-accent-${aliasClaro![1]}`)).toBe("#171717");
    expect(DESIGN.toLowerCase()).toContain("#171717");
    expect(DESIGN.toLowerCase()).toContain("#e5e5e5");
  });

  it("o documento cita a paleta neutral e as exceções AA que o CSS pinta", () => {
    for (const hex of ["#ffffff", "#0a0a0a", "#fafafa", "#171717", "#e5e5e5", "#e7000b", "#ff6467", "#737373"]) {
      expect(DESIGN.toLowerCase(), hex).toContain(hex);
    }
    expect(CSS).toMatch(/--color-destructive:\s*#e7000b/);
    expect(CSS).toMatch(/--color-border-control:\s*#737373/);
  });
});

describe("a pasta histórica não se declara canônica", () => {
  const README = fs.readFileSync(path.join(PASTA, "README.md"), "utf8");

  it("diz que é histórico e nomeia a fonte canônica", () => {
    expect(README).toMatch(/HISTÓRICO|Histórico/);
    expect(README).toContain("DESIGN.md");
    expect(README).toContain("app/globals.css");
  });

  it("afirma que o CSS vence o documento", () => {
    // A regra invertida ("a doc vence — ajuste o código") é o que reintroduziria
    // a Sage: o documento descrevia uma paleta, o código pintava outra, e a
    // instrução mandava mudar o código. O contrato agora é o oposto.
    expect(README).toMatch(/o CSS vence/i);
  });

  it("todo capítulo que o produto superou carrega a faixa de status", () => {
    // 02 (paleta Sage) e 03 (tipografia Atkinson) são os dois que contradizem o
    // CSS de frente. Os demais continuam valendo como intenção, com o cabeçalho
    // apontando para a fonte real.
    for (const capitulo of ["02-palette-sage.md", "03-typography.md"]) {
      const texto = fs.readFileSync(path.join(PASTA, capitulo), "utf8");
      expect(texto, `${capitulo} sem faixa de status`).toMatch(/Histórico \(2026-04-28\)/);
    }
  });
});

describe("nenhum capítulo aponta a maquete como fonte do produto", () => {
  const capitulos = fs
    .readdirSync(PASTA)
    .filter((n) => n.endsWith(".md") && n !== "README.md");

  it.each(capitulos)("%s", (capitulo) => {
    const texto = fs.readFileSync(path.join(PASTA, capitulo), "utf8");
    // Só o CABEÇALHO interessa: é ele que quem lê encontra primeiro e usa para
    // saber onde a verdade mora. A prosa pode (e deve) citar a maquete antiga.
    const cabecalho = texto.split("\n").slice(0, 12).join("\n");
    const apontaParaMaquete =
      /^>\s*\*\*Source of truth:\*\*.*app\/design\/lib\/(tokens|fonts)\.ts/m.test(cabecalho);
    expect(
      apontaParaMaquete,
      `${capitulo}: o cabeçalho ainda declara a maquete de abril como fonte do produto`,
    ).toBe(false);
  });
});

describe("o screen-flow é plano, não o mapa vivo", () => {
  const FLOW = path.join(PASTA, "screen-flow");
  const README = fs.readFileSync(path.join(FLOW, "README.md"), "utf8");

  it("se declara plano e aponta o registro vivo de rotas", () => {
    expect(README).toMatch(/Plano de abril\/2026/);
    expect(README).toContain("lib/navigation/registry.ts");
    expect(README.toLowerCase()).not.toContain("árvore canônica");
  });

  it.each(
    fs.readdirSync(FLOW).filter((n) => n.endsWith(".md") && n !== "README.md"),
  )("%s carrega a faixa de plano", (arquivo) => {
    const texto = fs.readFileSync(path.join(FLOW, arquivo), "utf8");
    expect(texto.split("\n").slice(0, 14).join("\n")).toMatch(/Plano de abril\/2026/);
  });
});
