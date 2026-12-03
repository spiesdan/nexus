/**
 * O NOME DO ARQUIVO DO PDF — um só, pelo status.
 *
 * "ORC-" é orçamento (rascunho/em_analise); todo o resto é "PED-" — inclusive
 * cancelado, que continua sendo um pedido. `padStart(4)` só completa número
 * curto: 70027 vira ORC-70027.pdf, sem truncar.
 */
export function nomeDoArquivoPdf(status: string, numero: number): string {
  const prefixo = status === "rascunho" || status === "em_analise" ? "ORC" : "PED";
  return `${prefixo}-${String(numero).padStart(4, "0")}.pdf`;
}
