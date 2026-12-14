/**
 * O RESUMO DO COLETOR NÃO PODE FICAR MUDO.
 *
 * Caso de 05/12/2026: o aviso de importação parada depende do topo da lista e
 * do "a importar". Se a frase do coletor mudar e o parser não acompanhar, os
 * dois viram `null`, o corte cai no piso e o alarme deixa de tocar — o worker
 * segue dizendo "0 novos" enquanto a lista do Mercos cresce.
 *
 * As frases vêm de `workers/mercos/coletar.mjs`:
 *   `topo da lista: N` (máximo de toda a lista, desde o #1247)
 *   `corte atingido na pagina N (maior numero X <= CORTE)` (só a página que parou)
 *   `a importar: N (ja lidos antes: X; corte: ...)`
 *
 * Este teste cobre a presença, a ausência, a repetição e a PRIORIDADE entre as
 * duas frases do topo. Trocar qualquer frase no parser tem de reprovar aqui.
 */
import { describe, expect, it } from "vitest";

import { lerResumoDoColetor } from "../../workers/mercos/resumo-do-coletor.mjs";

const STDOUT_COMPLETO = `
  censo: 3 paginas
  corte atingido na pagina 3 (maior numero 12345 <= 100)
  a importar: 37 (ja lidos antes: 5; corte: numero > 100)
`;

describe("resumo do coletor do Mercos", () => {
  it("lê o topo da lista e o 'a importar' da frase real do coletor", () => {
    expect(lerResumoDoColetor(STDOUT_COMPLETO)).toEqual({
      maiorNumeroLista: 12345,
      aImportar: 37,
    });
  });

  it("o 'topo da lista' vence o 'maior numero' do corte", () => {
    // Caso real de 13/12: o corte parou em 19953, mas a lista ia até 19973.
    // Usar o número do corte fazia o health achar que havia importação parada.
    const stdout = [
      "  lista fechada: 120 pedidos entre 19900 e 19973",
      "  topo da lista: 19973",
      "  corte atingido na pagina 2 (maior numero 19953 <= 19953)",
      "  a importar: 12 (ja lidos antes: 11; corte: numero > 19953)",
    ].join("\n");
    expect(lerResumoDoColetor(stdout)).toEqual({ maiorNumeroLista: 19973, aImportar: 12 });
  });

  it("sem o topo (run antiga), o 'maior numero' do corte continua servindo", () => {
    expect(lerResumoDoColetor("corte atingido na pagina 1 (maior numero 700 <= 100)")).toEqual({
      maiorNumeroLista: 700,
      aImportar: null,
    });
  });

  it("sem a frase (coletor estourou ou não chegou ao censo), devolve null e não zero", () => {
    expect(lerResumoDoColetor("coletor excedeu 30s antes de listar")).toEqual({
      maiorNumeroLista: null,
      aImportar: null,
    });
    expect(lerResumoDoColetor("")).toEqual({ maiorNumeroLista: null, aImportar: null });
  });

  it("'a importar: 0' é zero de verdade, não ausência", () => {
    expect(lerResumoDoColetor("a importar: 0 (ja lidos antes: 0; corte: numero > 100)")).toEqual({
      maiorNumeroLista: null,
      aImportar: 0,
    });
  });

  it("com mais de uma linha de corte, vale o MAIOR número", () => {
    const stdout = [
      "corte atingido na pagina 1 (maior numero 900 <= 100)",
      "corte atingido na pagina 2 (maior numero 12345 <= 100)",
      "a importar: 7 (ja lidos antes: 2; corte: numero > 100)",
    ].join("\n");
    expect(lerResumoDoColetor(stdout)).toEqual({ maiorNumeroLista: 12345, aImportar: 7 });
  });

  it("não confunde o corte do censo com número de pedido de outra linha", () => {
    const stdout = "pedido 70006 importado\ncorte atingido na pagina 1 (maior numero 100 <= 100)";
    expect(lerResumoDoColetor(stdout)).toEqual({ maiorNumeroLista: 100, aImportar: null });
  });
});
