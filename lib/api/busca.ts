/**
 * Texto de busca → termo seguro para o `or=` do PostgREST.
 *
 * `%`, `,` e parênteses são sintaxe do filtro, não texto do usuário: deixá-los
 * passar quebra a consulta ou muda o significado dela. A busca é literal.
 */
export function termoDeBusca(bruto: string): string {
  return bruto.replace(/[%,()]/g, " ").trim();
}
