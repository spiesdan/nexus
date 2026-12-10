/**
 * Capacidades FISCAIS de leitura — as notas emitidas pela organização.
 *
 * Só leitura, numa capacidade só: a mesma tool devolve a última nota, abre uma
 * nota com itens e eventos, e lista por período. Emitir, cancelar e corrigir
 * continuam fora do alcance do agente.
 *
 * POR QUE UMA ENTRADA E NÃO TRÊS: cada entrada do catálogo ocupa uma vaga no
 * teto de capacidades por agente. Três leituras quase iguais levavam "Atender"
 * de 24 para 27 e tornavam impossível somar "Não perder o cliente" (33 contra
 * teto 31). Com uma, Atender fecha em 25 e a união com Reter em 31.
 */
import { declararTools } from "./tipos";

export const TOOLS_FISCAL = declararTools([
  {
    name: "crm_invoices",
    category: "read",
    rotulo: "Consultar as notas fiscais",
    explicacao:
      "Mostra a última nota emitida, abre uma nota com itens e eventos da SEFAZ, ou lista as notas de um período com o total, para o dono perguntar e o assistente responder sem inventar.",
    oQueToca: "Notas fiscais",
    risco: "seguro",
    pacotes: ["atender"],
  },
]);
