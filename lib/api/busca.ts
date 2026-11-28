/**
 * Texto de busca → termos literais para o `or=` do PostgREST.
 *
 * O que a pessoa digita não é sintaxe. `%`, `*` e `_` são curingas do `ilike`
 * — deixá-los passar transforma "50%" em "qualquer coisa começando com 50".
 * `,`, `(`, `)`, `"` e `\` são o DSL do `or=`: uma vírgula separa condições,
 * parênteses agrupam e a barra escapa o próximo caractere. Era o caso de
 * "chave de fenda 3,5mm" e "cabo, 3m": a consulta quebrava e a tela respondia
 * erro em vez de filtrar.
 *
 * Partir em palavras (em vez de colar tudo num `ilike` só) é o que mantém a
 * busca coerente: "cabo, 3m" vira `cabo` E `3m`, e acha o pedido cujo texto tem
 * as duas — a frase inteira com a vírgula não acharia nada.
 *
 * Cada termo vira um `or=` próprio; o PostgREST junta `or=` repetidos com E.
 */
export const MAX_TERMOS_DE_BUSCA = 5;

export function termosDeBusca(bruto: string): string[] {
  const limpo = bruto
    .replace(/[%*_]/g, " ") // curingas do ilike: aqui a busca é literal
    .replace(/[,()"\\]/g, " "); // DSL do or=: separa condições, agrupa, escapa
  return [...new Set(limpo.split(/\s+/).filter(Boolean))].slice(0, MAX_TERMOS_DE_BUSCA);
}

/**
 * O termo único, para quem só precisa de um `ilike` (sem `or=`).
 * Devolve `""` quando não sobra nada — o chamador não deve filtrar.
 */
export function termoDeBusca(bruto: string): string {
  return termosDeBusca(bruto).join(" ");
}
