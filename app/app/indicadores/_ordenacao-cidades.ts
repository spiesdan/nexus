/**
 * ORDENAÇÃO DA TABELA "PEDIDOS POR CIDADE" — função pura, testável.
 *
 * O padrão da tela é `pedidos` DESC: o operador abre no que move o mês, não no
 * que tem nota. O desempate é o VALOR dos pedidos DESC — duas cidades com o
 * mesmo número de pedidos não podem trocar de lugar entre renderizações.
 *
 * Regras que valem para qualquer coluna:
 * - Ausência (`null`, ex.: recebido sem título) vai para o FIM nas duas
 *   direções: não é zero e não pode se passar por zero.
 * - Empate cai no valor dos pedidos DESC e, se ainda empatar, no nome da
 *   cidade em pt-BR. Ordem estável é contrato: o e2e compara a ordem antes e
 *   depois de trocar de período.
 */

export type ChaveDeOrdemCidade = "pedidos" | "faturado" | "recebido" | "participacao" | "clientes";

export type DirecaoDeOrdem = "asc" | "desc";

export type LinhaOrdenavelDaCidade = {
  cidade: string;
  pedidosPeriodo: number;
  totalPedidosPeriodo: number;
  faturadoPeriodo: number | null;
  recebidoPeriodo: number | null;
  participacao: number | null;
  clientesPeriodo: number | null;
};

/** O padrão da tela, num lugar só (o estado inicial e o teste leem daqui). */
export const ORDEM_PADRAO: { chave: ChaveDeOrdemCidade; direcao: DirecaoDeOrdem } = {
  chave: "pedidos",
  direcao: "desc",
};

export function valorDaOrdem(
  linha: LinhaOrdenavelDaCidade,
  chave: ChaveDeOrdemCidade,
): number | null {
  if (chave === "pedidos") return linha.pedidosPeriodo;
  if (chave === "faturado") return linha.faturadoPeriodo;
  if (chave === "recebido") return linha.recebidoPeriodo;
  if (chave === "participacao") return linha.participacao;
  return linha.clientesPeriodo;
}

export function ordenarCidades<T extends LinhaOrdenavelDaCidade>(
  linhas: readonly T[],
  chave: ChaveDeOrdemCidade,
  direcao: DirecaoDeOrdem,
): T[] {
  return [...linhas].sort((a, b) => {
    const va = valorDaOrdem(a, chave);
    const vb = valorDaOrdem(b, chave);
    if (va == null && vb == null) return desempate(a, b);
    if (va == null) return 1;
    if (vb == null) return -1;
    if (va !== vb) return direcao === "asc" ? va - vb : vb - va;
    return desempate(a, b);
  });
}

function desempate(a: LinhaOrdenavelDaCidade, b: LinhaOrdenavelDaCidade): number {
  if (a.totalPedidosPeriodo !== b.totalPedidosPeriodo) {
    return b.totalPedidosPeriodo - a.totalPedidosPeriodo;
  }
  return a.cidade.localeCompare(b.cidade, "pt-BR");
}
