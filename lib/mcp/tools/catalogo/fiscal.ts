/**
 * Capacidades FISCAIS de leitura — as notas emitidas pela organização.
 *
 * Só leitura: consultar a última nota, abrir uma nota com itens e eventos, e
 * listar por período. Emitir, cancelar e corrigir continuam fora do alcance do
 * agente.
 */
import { declararTools } from "./tipos";

export const TOOLS_FISCAL = declararTools([
  {
    name: "crm_last_invoice",
    category: "read",
    rotulo: "Ver a última nota emitida",
    explicacao:
      "Mostra a última nota fiscal emitida, com número, status, cliente, valor, impostos do XML e o motivo quando rejeitada, para o dono perguntar e o assistente responder sem inventar.",
    oQueToca: "Notas fiscais",
    risco: "seguro",
    pacotes: ["vender", "atender"],
  },
  {
    name: "crm_get_invoice",
    category: "read",
    rotulo: "Abrir uma nota fiscal",
    explicacao:
      "Abre uma nota por número/série ou id, com os itens do XML autorizado e os últimos eventos da SEFAZ, para conferir o que foi vendido e por que a nota parou.",
    oQueToca: "Notas fiscais",
    risco: "seguro",
    pacotes: ["vender", "atender"],
  },
  {
    name: "crm_list_invoices",
    category: "read",
    rotulo: "Listar notas emitidas",
    explicacao:
      "Lista as notas de um período com filtro de status e o total do intervalo, para fechar o dia ou o mês sem somar nota por nota na mão.",
    oQueToca: "Notas fiscais",
    risco: "seguro",
    pacotes: ["vender"],
  },
]);
