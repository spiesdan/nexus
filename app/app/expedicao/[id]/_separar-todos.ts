import { apiClient } from "@/lib/api/client";

/**
 * SEPARA A CARGA INTEIRA — PATCH em lote, um clique.
 *
 * A rota existe desde o #984 e marca só quem ainda tem `separado_em IS NULL`;
 * chamar de novo devolve `separados: 0` sem reescrever carimbo. `separado:
 * false` é recusado de propósito: desmarcar todos mudaria o contrato da tela,
 * e o ajuste fino continua no checkbox de cada pedido.
 *
 * Fica fora do componente para o teste unitário provar a URL, o corpo e a
 * leitura da resposta sem montar a ficha inteira da carga.
 */
export interface ResultadoSeparacaoEmLote {
  separados: number;
  total: number;
  jaSeparados: number;
}

export async function separarCargaInteira(cargaId: string): Promise<ResultadoSeparacaoEmLote> {
  const resposta = await apiClient.patch<{
    data: { separados: number; total: number; ja_separados: number };
  }>(`/api/v1/shipments/${cargaId}/orders/separacao`, { separado: true });

  const dados = resposta?.data;
  if (!dados || typeof dados.separados !== "number") {
    throw new Error("Resposta inesperada ao separar a carga.");
  }
  return {
    separados: dados.separados,
    total: dados.total,
    jaSeparados: dados.ja_separados,
  };
}
