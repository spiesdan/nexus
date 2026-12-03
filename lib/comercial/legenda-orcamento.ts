/**
 * A LEGENDA DO PDF DE ORÇAMENTO/PEDIDO NO WHATSAPP — uma função, quatro textos.
 *
 * O mesmo texto é usado em dois lugares que antes divergiam: o fallback do
 * servidor (quando o operador não escreve nada) e o textarea do modal, que já
 * abre preenchido. Duas cópias da frase significam dois textos diferentes na
 * primeira vez que alguém ajustar um deles — e o cliente recebe o do servidor.
 *
 * Regras que a assinatura carrega:
 *
 * - `orcamento` (rascunho/em_analise) SEMPRE tem link de aprovação. Se a URL
 *   faltar, LANÇA: imprimir "null" ou sumir com o link em silêncio manda o
 *   cliente para um beco. A rota já falha 500 quando o link não é gerado, então
 *   este throw é a segunda trava, não o caminho normal.
 * - `pedido` (aprovado/faturado/concluído/expedido/entregue) NUNCA tem link: o
 *   servidor não assina token nesse status. A `url` é ignorada de propósito.
 * - `comPdf` escolhe entre "Segue ... em PDF" e o aviso de que o documento está
 *   pronto/aprovado — quem manda só o texto (share manual) usa `false`.
 */
export type TipoDaLegenda = "orcamento" | "pedido";

export interface EntradaDaLegenda {
  tipo: TipoDaLegenda;
  numero: number;
  url?: string | null;
  comPdf: boolean;
}

export function legendaDoEnvio(p: EntradaDaLegenda): string {
  const numero = p.numero;

  if (p.tipo === "pedido") {
    return p.comPdf
      ? `Olá! Segue o pedido nº ${numero}, em PDF.`
      : `Olá! O pedido nº ${numero} foi aprovado.`;
  }

  const url = (p.url ?? "").trim();
  if (url === "") {
    throw new Error(
      "Legenda de orçamento exige a URL de aprovação: sem link, o cliente não tem como aprovar.",
    );
  }

  const abertura = p.comPdf
    ? `Olá! Segue o orçamento nº ${numero}, em PDF.`
    : `Olá! O orçamento nº ${numero} está pronto.`;

  return `${abertura}\n\nPara aprovar online, abra: ${url}`;
}
