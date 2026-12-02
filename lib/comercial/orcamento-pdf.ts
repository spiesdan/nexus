import { emitenteDoPdf } from "./emitente-pdf";
import { montarPedidosPdf } from "./montar-pedidos";
import { renderPedidoPdf } from "./pedido-pdf";

type ClienteServidor = Parameters<typeof montarPedidosPdf>[0];

/**
 * GERA O PDF DO ORÇAMENTO — sem saber por qual canal ele vai sair.
 *
 * A decisão do dono separou duas coisas que estavam juntas: o PDF e o envio.
 * Esta função é a primeira metade. Ela usa os MESMOS módulos da rota
 * `/commercial-orders/[id]/pdf` (emitente, montagem e render), então o arquivo
 * que o operador baixa é idêntico ao que ele vê na tela.
 *
 * NÃO toca no canal: nada de `sendMessageHandler`, `enviarParaProspect` ou
 * conversa. Quando o canal for escolhido (envio pelo nosso número, link
 * assinado na mensagem ou API oficial), o adaptador chama esta função e envia
 * o Buffer — num ponto único e testado.
 *
 * `null` = pedido não encontrado para esta organização (o chamador decide o
 * 404). Erro de render sobe: é falha de geração, não "pedido vazio".
 */
export interface OrcamentoPdfGerado {
  pdf: Buffer;
  numero: number;
  /** Nome do cabeçalho (settings.pdf_nome ou o fallback fiscal). */
  nomeEmpresa: string;
}

export async function gerarOrcamentoPdf(
  supabase: ClienteServidor,
  organizationId: string,
  orderId: string,
): Promise<OrcamentoPdfGerado | null> {
  const [emitente, pedidos] = await Promise.all([
    emitenteDoPdf(supabase, organizationId),
    montarPedidosPdf(supabase, organizationId, [orderId]),
  ]);
  const pedido = pedidos[0];
  if (!pedido) return null;
  return {
    pdf: await renderPedidoPdf(emitente, pedido),
    numero: pedido.numero,
    nomeEmpresa: emitente.nome,
  };
}
