/**
 * POSTGREST TEM TETO DE URL — e o `.in()` de uma lista grande estoura.
 *
 * Medido em produção (v3.11.1, 07/12/2026): a lista de expedição montava uma
 * URL só com todos os `order_id` das cargas e outra com todos os
 * `destination_id`. Com ~200 e ~300 UUIDs o Kong respondia **414 URI Too
 * Long** — a tela não renderizava e o dono não conseguia criar a carga.
 *
 * O teto prático do proxy é 8 KB. 100 UUIDs (36 caracteres + vírgula) são
 * ~3,7 KB de URL, o que deixa folga para os filtros e o `select`. Por isso o
 * lote é 100, não "o que couber": um número redondo e previsível, medido no
 * teste que prova que 300 ids NÃO cabem numa URL e 3 × 100 cabem.
 *
 * Regra: todo `.in()` cujo tamanho vem do número de registros da organização
 * passa por aqui. Lista de ENUM/status (`separado_em`, `status`) é fixa e não
 * precisa.
 */
export const IDS_POR_CONSULTA = 100;

/** Divide em lotes preservando a ordem. Lista vazia devolve zero lotes. */
export function dividirEmLotes<T>(
  itens: readonly T[],
  tamanho: number = IDS_POR_CONSULTA,
): T[][] {
  if (!Number.isInteger(tamanho) || tamanho < 1) {
    throw new Error(`Tamanho de lote inválido: ${tamanho}. Use um inteiro >= 1.`);
  }
  const lotes: T[][] = [];
  for (let i = 0; i < itens.length; i += tamanho) {
    lotes.push(itens.slice(i, i + tamanho));
  }
  return lotes;
}

export interface RespostaEmLotes<T> {
  data: T[];
  error: { message?: string } | null;
}

/**
 * Roda a mesma consulta em lotes e junta os resultados.
 *
 * Falha em qualquer lote devolve `data: []` e o primeiro erro — os chamadores
 * atuais tratam erro como lista vazia (a tela mostra o estado de erro), e um
 * merge parcial faria a carga parecer menor do que é. Os lotes rodam em
 * paralelo porque são independentes e somente leitura.
 */
export async function coletarEmLotes<T>(
  itens: readonly string[],
  buscar: (
    lote: string[],
  ) => PromiseLike<{ data: T[] | null; error: { message?: string } | null }>,
  tamanho: number = IDS_POR_CONSULTA,
): Promise<RespostaEmLotes<T>> {
  if (itens.length === 0) return { data: [], error: null };

  const resultados = await Promise.all(dividirEmLotes(itens, tamanho).map((lote) => buscar(lote)));
  const falha = resultados.find((r) => r.error)?.error ?? null;
  if (falha) return { data: [], error: falha };

  return {
    data: resultados.flatMap((r) => (r.data ?? []) as T[]),
    error: null,
  };
}
