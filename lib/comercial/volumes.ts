/**
 * VOLUMES DE UM PEDIDO — a soma das quantidades dos itens.
 *
 * É a mesma convenção do fechamento de carga (`volumesPorPedido`) e da tela de
 * Expedição ("Volumes ... un."). Não é a contagem de embalagens do Mercos: o
 * ERP deles tem um campo próprio de volumes que não importamos. Quando o dono
 * pedir esse número, ele vira item à parte — este helper não muda.
 */
export interface ItemComQuantidade {
  quantidade?: number | null;
}

/**
 * Soma as quantidades dos itens, ignorando defensivamente o que não for um
 * número positivo (nulo, texto, negativo, NaN/Infinity). Pedido sem itens dá 0.
 */
export function somarVolumes(itens: readonly ItemComQuantidade[]): number {
  let total = 0;
  for (const item of itens) {
    const quantidade = item?.quantidade;
    if (typeof quantidade !== "number" || !Number.isFinite(quantidade) || quantidade <= 0) {
      continue;
    }
    total += quantidade;
  }
  return total;
}
