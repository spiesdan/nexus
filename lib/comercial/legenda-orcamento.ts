/**
 * A LEGENDA DO PDF DE ORÇAMENTO/PEDIDO NO WHATSAPP — uma função, dois textos.
 *
 * O mesmo texto é usado em dois lugares que antes divergiam: o fallback do
 * servidor (quando o operador não escreve nada) e o textarea do modal, que já
 * abre preenchido. Duas cópias da frase significam dois textos diferentes na
 * primeira vez que alguém ajustar um deles — e o cliente recebe o do servidor.
 *
 * Regra que a assinatura carrega:
 *
 * - `orcamento` (rascunho/em_analise) SEMPRE tem link de aprovação. Se a URL
 *   faltar, LANÇA: imprimir "null" ou sumir com o link em silêncio manda o
 *   cliente para um beco. A rota já falha 500 quando o link não é gerado, então
 *   este throw é a segunda trava, não o caminho normal.
 * - `pedido` (aprovado/faturado/concluído/expedido/entregue) NUNCA tem link: o
 *   servidor não assina token nesse status. A `url` é ignorada de propósito, e
 *   o texto não menciona aprovação.
 */
export type TipoDaLegenda = "orcamento" | "pedido";

export interface EntradaDaLegenda {
  tipo: TipoDaLegenda;
  numero: number;
  empresa: string;
  url?: string | null;
}

export function legendaDoEnvio(p: EntradaDaLegenda): string {
  const empresa = p.empresa.trim();
  const numero = p.numero;

  if (p.tipo === "pedido") {
    return `Olá! Segue o pedido nº ${numero} da ${empresa}, em PDF.`;
  }

  const url = (p.url ?? "").trim();
  if (url === "") {
    throw new Error(
      "Legenda de orçamento exige a URL de aprovação: sem link, o cliente não tem como aprovar.",
    );
  }

  return (
    `Olá! Segue o orçamento nº ${numero} da ${empresa}, em PDF.\n\n` +
    `Para aprovar online, abra: ${url}`
  );
}
