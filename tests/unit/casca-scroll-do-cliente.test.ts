import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

/**
 * A CASCA NÃO PODE DEIXAR O DOCUMENTO ROLAR PARA ALÉM DO MENU.
 *
 * O `main#conteudo` é quem rola. Mas um texto `sr-only` (Tailwind:
 * `position: absolute`) dentro de uma página sem ancestral posicionado usa o
 * bloco inicial como referência: fica no fundo do conteúdo, escapa do
 * `overflow-auto` do `main` e estica o `html`.
 *
 * Medido em produção em 15/12/2026 na ficha do cliente (o `span.sr-only`
 * "Página 1 de 2" do histórico de compras):
 *
 *   1440x900 → document.scrollingElement.scrollHeight 1503 (viewport 900)
 *   390x844  → document.scrollingElement.scrollHeight 1884 (viewport 844)
 *
 * Com isso a janela rolava e levava junto TopBar e Sidebar. Com `relative` no
 * `main`, todo `absolute` do conteúdo fica contido no próprio `main`.
 *
 * Este teste lê classes (como `barra-lateral-nao-flutua.test.ts`): é a rede
 * contra a volta do padrão. A prova de geometria é o e2e
 * `cliente-360-historico.spec.ts` no Chromium real.
 */

const CASCA = readFileSync("app/app/_components/AppShell.tsx", "utf8")
  .replace(/\/\*[\s\S]*?\*\//g, "")
  .replace(/\/\/.*$/gm, "");

function tagsMain(): string[] {
  return [...CASCA.matchAll(/<main\b[\s\S]*?>/g)].map((m) => m[0]);
}

function mainsSaoRelativos(tags: string[]): boolean {
  return tags.length === 2 && tags.every((tag) => /\brelative\b/.test(tag));
}

describe("o main da casca ancora o conteúdo absolute", () => {
  it("encontra os dois mains da casca (padrão e motorista)", () => {
    expect(tagsMain()).toHaveLength(2);
  });

  it("os dois mains são `relative`", () => {
    expect(
      mainsSaoRelativos(tagsMain()),
      "main sem `relative`: sr-only escapa e estica o documento",
    ).toBe(true);
  });

  it("MUTAÇÃO: sem `relative` em nenhum main o contrato reprova", () => {
    const mutado = tagsMain().map((tag) => tag.replaceAll(/\brelative\b/g, ""));
    expect(mainsSaoRelativos(mutado)).toBe(false);
  });
});
