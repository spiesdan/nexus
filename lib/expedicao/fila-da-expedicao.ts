/**
 * A FILA PAGINADA — contas puras, sem React e sem API.
 *
 * A tela de nova carga pagina de 50 em 50 (`pagina` 1-based) e a seleção
 * sobrevive à troca de página. As duas contas que erram fácil — o total de
 * páginas/clamp e o toggle de id — ficam aqui para serem medidas sem browser.
 */
export interface ResumoDaPagina {
  /** Página efetiva, já limitada entre 1 e `totalPaginas`. */
  pagina: number;
  totalPaginas: number;
  /** Posição 1-based do primeiro item da página (0 quando a fila está vazia). */
  inicio: number;
  /** Posição 1-based do último item da página (0 quando a fila está vazia). */
  fim: number;
}

export function resumoDaPagina(total: number, pagina: number, limite: number): ResumoDaPagina {
  const totalSeguro = Math.max(0, Math.trunc(total));
  const limiteSeguro = Math.max(1, Math.trunc(limite));
  const totalPaginas = Math.max(1, Math.ceil(totalSeguro / limiteSeguro));
  const paginaSegura = Math.min(Math.max(1, Math.trunc(pagina) || 1), totalPaginas);
  if (totalSeguro === 0) {
    return { pagina: 1, totalPaginas: 1, inicio: 0, fim: 0 };
  }
  return {
    pagina: paginaSegura,
    totalPaginas,
    inicio: (paginaSegura - 1) * limiteSeguro + 1,
    fim: Math.min(paginaSegura * limiteSeguro, totalSeguro),
  };
}

/** Liga/desliga um id sem duplicar; a ordem de entrada é preservada. */
export function alternarNaSelecao(ids: readonly string[], id: string): string[] {
  return ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id];
}

/**
 * O alcance do "selecionar todos" tem de ser dito, não adivinhado.
 *
 * `fila` = a página carregada é a fila inteira; `pagina` = há mais resultados
 * no servidor e o botão só pode prometer o que está na tela.
 */
export function alcanceDaSelecao(totalNaFila: number, carregados: number): "fila" | "pagina" {
  return totalNaFila > carregados ? "pagina" : "fila";
}
