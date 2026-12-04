/**
 * A CHAVE DA GRAFIA DO MOTORISTA (P1-4) — só agrupa, nunca funde.
 *
 * `shipments.motorista_nome` é texto livre herdado; a Frota é a fonte canônica.
 * Duas grafias com a mesma chave são a MESMA forma de escrever ("BILL"/"Bill",
 * "João"/"Joao"), e o de-para explícito decide se viram o mesmo motorista.
 * "canoinhas" e "CANOINHAS JB" continuam chaves diferentes de propósito: a
 * decisão humana une o que a regra não pode adivinhar.
 *
 * A regra é espelhada em SQL (`fn_frota_chave_grafia`, migration 0374). Mudar
 * uma sem a outra faria a lista da tela discordar do filtro — por isso o teste
 * de banco compara as duas.
 */

/** "  GABRIEL -JB " → "gabriel jb"; "João" → "joao". Vazio = null. */
export function chaveDaGrafia(grafia: string | null | undefined): string | null {
  const chave = (grafia ?? "")
    .trim()
    .replace(/\s+/g, " ")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    // Pontuação vira separador, não some colada: "GABRIEL -JB" → "gabriel jb",
    // não "gabrieljb". O SQL usa `[^a-z0-9]+ → espaço` pela mesma razão.
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return chave || null;
}

/** O nome que a tela mostra: espaços colapsados, caixa e acento preservados. */
export function grafiaDeExibicao(grafia: string): string {
  return grafia.trim().replace(/\s+/g, " ");
}
