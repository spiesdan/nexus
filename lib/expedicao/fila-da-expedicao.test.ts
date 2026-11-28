import { describe, expect, it } from "vitest";

import {
  alcanceDaSelecao,
  alternarNaSelecao,
  resumoDaPagina,
} from "./fila-da-expedicao";

describe("resumo da fila paginada", () => {
  it("fila vazia tem uma página vazia, não zero páginas", () => {
    expect(resumoDaPagina(0, 1, 50)).toEqual({ pagina: 1, totalPaginas: 1, inicio: 0, fim: 0 });
  });

  it("250 itens em páginas de 50: 5 páginas, 1-based", () => {
    expect(resumoDaPagina(250, 1, 50)).toEqual({
      pagina: 1,
      totalPaginas: 5,
      inicio: 1,
      fim: 50,
    });
    expect(resumoDaPagina(250, 5, 50)).toEqual({
      pagina: 5,
      totalPaginas: 5,
      inicio: 201,
      fim: 250,
    });
  });

  it("página acima do total é limitada à última — nunca range vazio", () => {
    expect(resumoDaPagina(250, 9, 50).pagina).toBe(5);
    expect(resumoDaPagina(250, 9, 50).fim).toBe(250);
  });

  it("página 0 ou inválida cai na primeira", () => {
    expect(resumoDaPagina(120, 0, 50).pagina).toBe(1);
    expect(resumoDaPagina(120, Number.NaN, 50).pagina).toBe(1);
  });

  it("limite zero não divide por zero", () => {
    const r = resumoDaPagina(10, 1, 0);
    expect(r.totalPaginas).toBe(10);
    expect(r.fim).toBe(1);
  });
});

describe("seleção explícita entre páginas", () => {
  it("alterna sem duplicar e preserva a ordem de entrada", () => {
    expect(alternarNaSelecao([], "a")).toEqual(["a"]);
    expect(alternarNaSelecao(["a"], "b")).toEqual(["a", "b"]);
    expect(alternarNaSelecao(["a", "b"], "a")).toEqual(["b"]);
    expect(alternarNaSelecao(["a"], "a")).toEqual([]);
  });

  it("marcar de novo o que já está selecionado não cria segunda linha", () => {
    const uma = alternarNaSelecao([], "x");
    expect(alternarNaSelecao(uma, "x")).toEqual([]);
  });

  it("o alcance do lote é a página quando há mais no servidor", () => {
    expect(alcanceDaSelecao(250, 50)).toBe("pagina");
    expect(alcanceDaSelecao(50, 50)).toBe("fila");
    expect(alcanceDaSelecao(0, 0)).toBe("fila");
  });
});
