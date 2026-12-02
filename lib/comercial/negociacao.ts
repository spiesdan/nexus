/**
 * A CONTA DA NEGOCIAÇÃO — pura, sem banco e sem React (P1a, PR-A).
 *
 * O pedido guarda a REFERÊNCIA (`preco_tabela_cents`) e o NEGOCIADO
 * (`preco_unit_cents` + `desconto_pct`). O desconto efetivo é sempre derivado
 * daqui, nunca persistido: uma coluna com o derivado envelhece na primeira vez
 * que alguém corrigir o preço.
 *
 * Duas decisões que a assinatura carrega:
 *
 * 1. **Sem referência não há conta.** Item avulso ou legado (`null`) devolve
 *    `descontoEfetivoPct: null`; a alçada dele continua a régua antiga, por
 *    `desconto_pct`. Inventar denominador (ou usar 1) transformaria todo legado
 *    em “desconto de 100%”.
 * 2. **Vender acima da tabela não é desconto.** O efetivo fica negativo na
 *    conta e é grampeado em 0 para a alçada; `concedidoCents` fica negativo e
 *    `acimaDaTabela` marca o caso. É o P0 do dono: acima é permitido e não
 *    escala, mas precisa de rastro próprio.
 *
 * `preco_final_unit_cents` usa UM arredondamento só (o do final). Arredondar o
 * percentual antes e depois inventa centavo que não existe no pedido.
 */

/** A referência do preço: a tabela efetiva do pedido vence o catálogo. */
export interface ReferenciaDoPreco {
  /** Preço da tabela efetiva (com desconto/override da tabela), quando houver. */
  tabelaCents: number | null;
  /** Preço de catálogo do produto, quando houver. */
  catalogoCents: number | null;
}

export interface ReferenciaResolvida {
  precoTabelaCents: number | null;
  origem: "tabela" | "catalogo" | null;
}

/**
 * Precedência: tabela efetiva > catálogo > sem referência.
 *
 * Zero e negativo não são preço de referência (tabela mal configurada); caem
 * para o próximo candidato em vez de virar denominador.
 */
export function resolverReferencia(p: ReferenciaDoPreco): ReferenciaResolvida {
  const tabela = p.tabelaCents !== null && p.tabelaCents > 0 ? p.tabelaCents : null;
  if (tabela !== null) return { precoTabelaCents: tabela, origem: "tabela" };

  const catalogo = p.catalogoCents !== null && p.catalogoCents > 0 ? p.catalogoCents : null;
  if (catalogo !== null) return { precoTabelaCents: catalogo, origem: "catalogo" };

  return { precoTabelaCents: null, origem: null };
}

/** `round(preço × (1 − desconto/100))`, um arredondamento só. */
export function precoFinalUnitCents(precoUnitCents: number, descontoPct: number): number {
  return Math.round(precoUnitCents * (1 - descontoPct / 100));
}

export interface EntradaDaNegociacao {
  precoTabelaCents: number | null;
  precoUnitCents: number;
  descontoPct: number;
}

export interface NegociacaoDoItem {
  /** `round(preco_unit × (1 − desconto_pct/100))`. */
  precoFinalUnitCents: number;
  /** `1 − final/tabela`, em % com 2 casas; `null` sem referência; 0 se acima. */
  descontoEfetivoPct: number | null;
  /** O que a alçada deve olhar: o efetivo, ou o `desconto_pct` no legado. */
  descontoParaAlcadaPct: number;
  /** `tabela − final`; negativo quando acima; `null` sem referência. */
  concedidoCents: number | null;
  acimaDaTabela: boolean;
}

export function negociacaoDoItem(p: EntradaDaNegociacao): NegociacaoDoItem {
  const final = precoFinalUnitCents(p.precoUnitCents, p.descontoPct);

  if (p.precoTabelaCents === null || p.precoTabelaCents <= 0) {
    return {
      precoFinalUnitCents: final,
      descontoEfetivoPct: null,
      descontoParaAlcadaPct: Math.max(0, p.descontoPct),
      concedidoCents: null,
      acimaDaTabela: false,
    };
  }

  const bruto = (1 - final / p.precoTabelaCents) * 100;
  // A vírgula é de exibição/alçada; a comparação com o teto não pode depender
  // de um 4,999999 arredondado para 5.
  const efetivo = Math.round(bruto * 100) / 100;

  return {
    precoFinalUnitCents: final,
    descontoEfetivoPct: Math.max(0, efetivo),
    // Com tabela, o `desconto_pct` já está dentro do final; somá-lo de novo
    // contaria o mesmo desconto duas vezes.
    descontoParaAlcadaPct: Math.max(0, efetivo),
    concedidoCents: p.precoTabelaCents - final,
    acimaDaTabela: final > p.precoTabelaCents,
  };
}

export type VereditoDeAlcada = "dentro" | "precisa_aprovacao" | "sem_referencia";

/**
 * O veredito do P1b, pronto para reuso (o PR-A não o usa para decidir).
 *
 * - Sem referência (`legado/avulso`): `sem_referencia` — a régua antiga por
 *   `desconto_pct` continua valendo, e quem chama decide.
 * - Acima da tabela: o efetivo é 0, então fica `dentro` — venda acima não
 *   escala (P0).
 * - Acima do teto: `precisa_aprovacao`; igual ao teto passa.
 */
export function vereditoDeAlcada(
  n: Pick<NegociacaoDoItem, "descontoEfetivoPct" | "descontoParaAlcadaPct">,
  tetoPct: number,
): VereditoDeAlcada {
  if (n.descontoEfetivoPct === null) return "sem_referencia";
  return n.descontoParaAlcadaPct > tetoPct ? "precisa_aprovacao" : "dentro";
}
