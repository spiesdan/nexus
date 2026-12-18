/**
 * GATE DA ORDEM DOS ITENS — o mais novo fica no TOPO.
 *
 * O componente já prova o DOM e o payload. Este gate lê a fonte e tranca a
 * regra para que nenhuma "limpeza" volte a lista para ascendente (antigo
 * primeiro) nem faça a edição renderizar os novos no fim da tabela.
 *
 * Contrato com o Backend:
 *  - `posicao` asc = ordem de exibição (topo → base, mais novo primeiro);
 *  - o POST recebe `itens` na ordem visual e o `criar-pedido` grava índice 0..n;
 *  - detalhe, impressão, PDF, orçamento e cliente-360 continuam lendo asc;
 *  - pedidos já salvos não são migrados/invertidos.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const RAIZ = process.cwd();
const ler = (relativo: string) => readFileSync(join(RAIZ, relativo), "utf8");

function semComentario(texto: string): string {
  return texto
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .replace(/\{\/\*[\s\S]*?\*\/\}/g, " ")
    .replace(/^\s*\/\/.*$/gm, " ");
}

function corpoDe(texto: string, inicio: string, fim: string): string {
  const i = texto.indexOf(inicio);
  const j = texto.indexOf(fim, i + inicio.length);
  expect(i, `marcador de início ${inicio}`).toBeGreaterThanOrEqual(0);
  expect(j, `marcador de fim ${fim}`).toBeGreaterThan(i);
  return texto.slice(i, j);
}

/** A função `adicionar` devolve a linha nova no começo do array. */
function adicionarNoTopo(fonte: string): boolean {
  const codigo = semComentario(fonte);
  const fn = corpoDe(codigo, "function adicionar(", "function mudarLinha(");
  return /return \[nova, \.\.\.ls\];/.test(fn) && !/return \[\.\.\.ls,/.test(fn);
}

/** Na edição, o corpo da tabela renderiza `novos` antes de `visiveis`. */
function novosAntesDosExistentes(fonte: string): boolean {
  const codigo = semComentario(fonte);
  const corpo = corpoDe(codigo, "<TableBody", "</TableBody>");
  const novos = corpo.indexOf("{novos.map(");
  const visiveis = corpo.indexOf("{visiveis.map(");
  return novos >= 0 && visiveis > novos;
}

const EDITOR = ler("app/app/pedidos/novo/_editor.tsx");
const EDITAR_ITENS = ler("app/app/pedidos/[id]/_editar-itens.tsx");

describe("gate: item novo no topo", () => {
  it("o criador de pedido usa prepend e não append", () => {
    expect(adicionarNoTopo(EDITOR)).toBe(true);
  });

  it("MUTAÇÃO: voltar `[...ls, nova]` (antigo primeiro) reprova", () => {
    const comDefeito = EDITOR.replace("return [nova, ...ls];", "return [...ls, nova];");
    expect(comDefeito).not.toBe(EDITOR);
    expect(adicionarNoTopo(comDefeito)).toBe(false);
  });

  it("todos os caminhos de adição do editor passam pela mesma função `adicionar`", () => {
    expect(EDITOR).toContain("aoAdicionar={(p, q) => adicionar(p, q)}");
    expect(EDITOR).toContain("aoAdicionar={adicionar}");
    expect(EDITOR).toContain("onClick={() => adicionar(p, 1)}");
    expect(EDITOR).toContain("if (p) adicionar(p, r.qtd);");
    expect(EDITOR).toContain("for (const item of itens) adicionar(item.produto, item.quantidade);");
  });

  it("o rascunho restaura as linhas exatamente na ordem gravada (não inverte legado)", () => {
    expect(EDITOR).toContain("setLinhas(Array.isArray(s.linhas) ? s.linhas : []);");
    const trecho = corpoDe(EDITOR, "function aplicarRascunho(", "// Fechar/recarregar");
    expect(trecho).not.toContain(".reverse(");
  });

  it("a edição de pedido existente renderiza os novos acima dos existentes", () => {
    expect(novosAntesDosExistentes(EDITAR_ITENS)).toBe(true);
  });

  it("MUTAÇÃO: voltar `visiveis` antes de `novos` na tabela reprova", () => {
    const corpo = corpoDe(EDITAR_ITENS, "<TableBody", "</TableBody>");
    const antigo = corpo
      .replace(/\{novos\.map\(/g, "__NOVOS__")
      .replace(/\{visiveis\.map\(/g, "__VISIVEIS__")
      .replace(/__NOVOS__/g, "{visiveis.map(")
      .replace(/__VISIVEIS__/g, "{novos.map(");
    const comDefeito = EDITAR_ITENS.replace(corpo, antigo);
    expect(novosAntesDosExistentes(comDefeito)).toBe(false);
  });

  it("a edição coloca o novo item no começo do array `novos`, que vira o PATCH `adicionar`", () => {
    const codigo = semComentario(EDITAR_ITENS);
    expect(codigo).toMatch(/setNovos\(\(v\) => \[\s*\{\s*chave: novoId\(\)/);
    expect(codigo).toMatch(/\},\s*\.\.\.v,\s*\]\)/);
    expect(codigo).toContain("const adicionar = novos.map((n) => ({");
  });

  it("o servidor grava posicao = índice do payload e todas as leituras seguem asc", () => {
    const criar = ler("lib/comercial/criar-pedido.ts");
    expect(criar).toContain(
      "p_itens: itensMontados.map((item, posicao) => ({ ...item, posicao })),",
    );
    expect(criar).toContain("posicao: pos,");

    for (const arquivo of [
      "app/api/v1/commercial-orders/[id]/route.ts",
      "app/app/pedidos/[id]/page.tsx",
      "app/app/pedidos/imprimir/page.tsx",
      "lib/comercial/montar-pedidos.ts",
      "lib/comercial/orcamento-publico.ts",
      "lib/comercial/cliente-360.ts",
      "app/api/v1/commercial-orders/[id]/duplicar/route.ts",
    ]) {
      const fonte = ler(arquivo);
      expect(fonte, `${arquivo} precisa ler posicao asc`).toMatch(
        /\.order\("posicao"(?:\s*,\s*\{\s*ascending:\s*true\s*\})?\)/,
      );
      expect(fonte, `${arquivo} não pode inverter a leitura`).not.toMatch(
        /\.order\("posicao"\s*,\s*\{\s*ascending:\s*false\s*\}\)/,
      );
    }
  });
});
