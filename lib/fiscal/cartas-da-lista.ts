/**
 * A LISTA DE CARTAS DE CORREÇÃO — uma linha por carta, com o desfecho mais
 * recente.
 *
 * Desde a 0378 `fiscal_events` é append-only: a carta original fica
 * `registrada_local` para sempre e o retorno da SEFAZ entra como evento
 * `carta_correcao_resultado`. A tela que antes lia uma linha só passaria a
 * mostrar duas (a carta e o resultado) com a mesma sequência. Aqui a lista é
 * consolidada: a identidade é a carta original (o `id` que a retransmissão
 * usa), e o status/protocolo vêm do resultado mais recente.
 *
 * O vínculo entre carta e resultado é `invoice_id` + sequência, ambos legíveis
 * na mensagem `[n/20] ...` — não há coluna nova e não é preciso inventar uma.
 */

import { lerMensagemCarta } from "./eventos";

export interface EventoDeCarta {
  id: string;
  invoice_id: string;
  tipo: string;
  status: string | null;
  protocolo: string | null;
  mensagem: string | null;
  created_at: string;
  invoices: { serie: string; numero: number | null } | null;
}

export interface CartaConsolidada {
  id: string;
  invoice_id: string;
  serie: string;
  numero: number | null;
  status: string | null;
  protocolo: string | null;
  mensagem: string | null;
  created_at: string;
}

export function consolidarCartas(eventos: EventoDeCarta[]): CartaConsolidada[] {
  const resultadoPorCarta = new Map<string, EventoDeCarta>();
  for (const evento of eventos) {
    if (evento.tipo !== "carta_correcao_resultado") continue;
    const lida = lerMensagemCarta(evento.mensagem ?? "");
    if (!lida) continue;
    const chave = `${evento.invoice_id}:${lida.sequencia}`;
    const anterior = resultadoPorCarta.get(chave);
    if (!anterior || evento.created_at > anterior.created_at) resultadoPorCarta.set(chave, evento);
  }

  return eventos
    .filter((evento) => evento.tipo === "carta_correcao")
    .map((carta) => {
      const lida = lerMensagemCarta(carta.mensagem ?? "");
      const resultado = lida ? resultadoPorCarta.get(`${carta.invoice_id}:${lida.sequencia}`) : undefined;
      return {
        id: carta.id,
        invoice_id: carta.invoice_id,
        serie: carta.invoices?.serie ?? "—",
        numero: carta.invoices?.numero ?? null,
        status: resultado?.status ?? carta.status,
        protocolo: resultado?.protocolo ?? carta.protocolo,
        // O motivo do erro mora no resultado (`[1/20] correção<sep>SEFAZ [539]...`).
        // Mostrar a mensagem da carta original esconderia justamente por que falhou.
        mensagem: resultado?.mensagem ?? carta.mensagem,
        created_at: carta.created_at,
      };
    });
}
