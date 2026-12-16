/**
 * O ESTÁGIO DE ORÇAMENTO — uma regra, um lugar.
 *
 * Um orçamento é um `commercial_orders` em `rascunho` ou `em_analise` (a mesma
 * regra de `lib/comercial/orcamento-publico.ts` e de `nome-do-pdf.ts`). Todo o
 * resto — inclusive `cancelado` — já é pedido. Ações em lote que prometem
 * "pedidos" filtram por aqui para não levar orçamento junto.
 */
export function ehOrcamento(status: string | null | undefined): boolean {
  return status === "rascunho" || status === "em_analise";
}
