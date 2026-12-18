/**
 * TOTAIS DA NF-E AVULSA — a mesma conta que o servidor faz ao emitir.
 *
 * A tela deriva subtotal de cada item, total dos produtos e total da nota do
 * estado do formulário (`avulsa.itens` + `avulsa.frete_cents`), sem campo novo
 * no rascunho, sem schema novo e sem chamar API. A fórmula é a de
 * `lib/fiscal/emitir-nota.ts:140-142`: `subtotalDoItem` (importada do schema)
 * + frete em centavos. O preço da avulsa é digitado em reais e vira centavos
 * com ×100, exatamente como `emitirAvulsa`; o frete já é centavos.
 */
import { subtotalDoItem } from "@/lib/schemas/pedidos";

import type { ItemDaVendaAvulsa } from "./rascunho-avulsa";

export type TotaisDaAvulsa = {
  /** Soma dos subtotais dos itens, já líquida do desconto de cada item. */
  totalProdutosCents: number;
  /** Soma bruta (qtd × preço unitário) − total dos produtos; só informativa. */
  descontosCents: number;
  /** Frete em centavos, já no formato da emissão. */
  freteCents: number;
  /** Total dos produtos + frete — o `totalCents` de emitir-nota.ts. */
  totalNotaCents: number;
};

/** Número finito ou zero: campo vazio ou inválido nunca vira NaN nem Infinity. */
function numeroOuZero(valor: string | number | null | undefined): number {
  const n = Number(valor);
  return Number.isFinite(n) ? n : 0;
}

/**
 * Valores do item como a emissão os lê: quantidade inteira ≥ 0, preço digitado
 * em reais → centavos (×100) e desconto limitado a 0–100 só para a conta da
 * tela (a emissão continua validando o valor original e bloqueando o inválido).
 */
export function valoresDoItemDaAvulsa(
  item: Pick<ItemDaVendaAvulsa, "quantidade" | "preco_cents" | "desconto_pct">,
): { quantidade: number; precoUnitCents: number; descontoPct: number } {
  const quantidade = Math.max(0, Math.trunc(numeroOuZero(item.quantidade)));
  const precoUnitCents = Math.max(0, Math.round(numeroOuZero(item.preco_cents) * 100));
  const descontoPct = Math.min(100, Math.max(0, numeroOuZero(item.desconto_pct)));
  return { quantidade, precoUnitCents, descontoPct };
}

/** Subtotal do item em centavos, pelo mesmo `subtotalDoItem` do servidor. */
export function subtotalDoItemDaAvulsa(
  item: Pick<ItemDaVendaAvulsa, "quantidade" | "preco_cents" | "desconto_pct">,
): number {
  const { quantidade, precoUnitCents, descontoPct } = valoresDoItemDaAvulsa(item);
  return subtotalDoItem(quantidade, precoUnitCents, descontoPct);
}

/** Frete em centavos, como a emissão lê de `avulsa.frete_cents`. */
export function freteDaAvulsaEmCentavos(freteBruto: string): number {
  return Math.max(0, Math.trunc(numeroOuZero(freteBruto)));
}

/**
 * Soma dos subtotais dos itens + frete. O desconto de cada item já está no
 * subtotal; `descontosCents` existe só para a linha informativa e nunca é
 * subtraído de novo do total.
 */
export function calcularTotaisDaAvulsa(
  itens: readonly Pick<ItemDaVendaAvulsa, "quantidade" | "preco_cents" | "desconto_pct">[],
  freteBruto: string,
): TotaisDaAvulsa {
  let totalProdutosCents = 0;
  let somaBrutaCents = 0;
  for (const item of itens) {
    const { quantidade, precoUnitCents, descontoPct } = valoresDoItemDaAvulsa(item);
    totalProdutosCents += subtotalDoItem(quantidade, precoUnitCents, descontoPct);
    somaBrutaCents += quantidade * precoUnitCents;
  }
  const freteCents = freteDaAvulsaEmCentavos(freteBruto);
  return {
    totalProdutosCents,
    descontosCents: Math.max(0, somaBrutaCents - totalProdutosCents),
    freteCents,
    totalNotaCents: totalProdutosCents + freteCents,
  };
}
