/** Tipos do resumo do coletor do Mercos (JS puro, usado por teste e worker). */
export interface ResumoDoColetor {
  /**
   * Maior número da lista: `topo da lista: N` quando o coletor imprime (o
   * máximo de toda a lista, desde o #1247); senão o maior `maior numero N` do
   * censo. `null` = nenhuma das duas frases veio.
   */
  maiorNumeroLista: number | null;
  /** Quantos pedidos o coletor diz que vai importar; null = a frase não veio. */
  aImportar: number | null;
}
export function lerResumoDoColetor(stdout: string): ResumoDoColetor;
