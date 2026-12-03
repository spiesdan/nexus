import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { rotuloDaPill } from "@/app/app/pedidos/_pills";
import { ROTULO_DO_STATUS } from "@/lib/schemas/pedidos";

/**
 * "EM ORÇAMENTO" É O ESTADO, NÃO O DOCUMENTO.
 *
 * O pedido nasce em `rascunho` no banco; a tela diz **Em orçamento** (mesma
 * forma de "Em análise", entre Aprovado/Faturado/Expedido/Entregue). O rótulo
 * vive em UM mapa (`ROTULO_DO_STATUS`) e todas as superfícies o consomem —
 * lista, pill, ficha, impressão, histórico, editor e orçamento público.
 *
 * A cópia local do navegador continua sendo "rascunho": ela não é um pedido
 * salvo, e chamá-la de orçamento seria mentira. Por isso o diálogo de conflito
 * mantém a palavra; o chip de status, não.
 */
const RAIZ = process.cwd();
const ler = (rel: string) => readFileSync(join(RAIZ, rel), "utf8");

const PILL = ler("app/app/pedidos/_pills.tsx");
const CLIENT = ler("app/app/pedidos/_client.tsx");
const EDITOR = ler("app/app/pedidos/novo/_editor.tsx");
const NOVO = ler("app/app/pedidos/novo/page.tsx");
const LISTA = ler("app/app/pedidos/page.tsx");
const IMPRIMIR = ler("app/app/pedidos/imprimir/_imprimir.tsx");
const CONTATO = ler("app/app/contacts/[id]/_compras.tsx");
const PUBLICO = ler("lib/comercial/orcamento-publico.ts");
const PDF = ler("lib/comercial/pedido-pdf.tsx");

describe("rótulo do status rascunho = Em orçamento", () => {
  it("o mapa é a fonte única e diz 'Em orçamento'", () => {
    expect(ROTULO_DO_STATUS.rascunho).toBe("Em orçamento");
  });

  it("a pill lê o mapa, sem override textual", () => {
    expect(rotuloDaPill("rascunho")).toBe(ROTULO_DO_STATUS.rascunho);
    expect(PILL).not.toMatch(/"Rascunho"/);
    expect(PILL).toMatch(/ROTULO_DO_STATUS\[status\]/);
  });

  it("lista, impressão, contato e orçamento público leem o mesmo mapa", () => {
    expect(CLIENT).toMatch(/ROTULO_DO_STATUS\[st\]/);
    expect(CLIENT).not.toMatch(/"Rascunho"/);
    expect(IMPRIMIR).toMatch(/ROTULO_DO_STATUS\[/);
    expect(CONTATO).toMatch(/ROTULO_DO_STATUS\[/);
    expect(PUBLICO).toMatch(/ROTULO_DO_STATUS\[/);
  });

  it("o chip do editor vem do mapa; só a cópia local mantém 'Rascunho'", () => {
    expect(EDITOR).toMatch(/\{ROTULO_DO_STATUS\.rascunho\}/);
    const copias = EDITOR.split('t("Rascunho")').length - 1;
    expect(copias, "só o diálogo do rascunho local pode usar a palavra").toBe(1);
  });

  it("salvar/restaurado e o subtítulo falam de orçamento", () => {
    expect(NOVO).toMatch(/Salvar orçamento/);
    expect(NOVO).toMatch(/Alterações anteriores restauradas/);
    expect(NOVO).not.toMatch(/Salvar rascunho/);
    expect(NOVO).not.toMatch(/Rascunho anterior restaurado/);
    expect(LISTA).toMatch(/do orçamento à entrega/);
    expect(LISTA).not.toMatch(/do rascunho à entrega/);
  });

  it("o impresso do orçamento usa o vocabulário no título", () => {
    // Rascunho E em análise saem como "Orçamento Nº N"; o sufixo
    // "· Em orçamento" repetia o título e saiu (contrato do Produto).
    expect(PDF).toMatch(/pedido\.status === "rascunho"/);
    expect(PDF).toMatch(/pedido\.status === "em_analise"/);
    expect(PDF).toMatch(/Orçamento Nº/);
    expect(PDF).not.toMatch(/· \$\{ROTULO_DO_STATUS\.rascunho\}/);
  });

  it("Compras é outro domínio e continua dizendo 'Rascunho'", () => {
    const compras = ler("app/app/compras/_client.tsx");
    expect(compras).toMatch(/label: "Rascunho"/);
  });
});
