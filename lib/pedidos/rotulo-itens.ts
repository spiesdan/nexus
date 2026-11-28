/**
 * "1 item" × "N itens" — a contagem que o rodapé do pedido mostra.
 *
 * O rodapé mobile dizia `1 itens · 2 un`: o plural era fixo. Aqui a regra é uma
 * só, testável sem DOM, e o `un` continua abreviado nos dois casos.
 */
export function rotuloDeItens(qtd: number, traduzir: (texto: string) => string): string {
  const n = Math.max(0, Math.trunc(qtd));
  return `${n} ${n === 1 ? traduzir("item") : traduzir("itens")}`;
}

export function rotuloItensEUnidades(
  qtdItens: number,
  qtdUnidades: number,
  traduzir: (texto: string) => string,
): string {
  return `${rotuloDeItens(qtdItens, traduzir)} · ${Math.max(0, Math.trunc(qtdUnidades))} un`;
}
