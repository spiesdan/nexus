/**
 * QUEM REALMENTE BLOQUEIA A OTIMIZAÇÃO — uma régua, dois consumidores.
 *
 * A pergunta "esta carga pode ser roteirizada?" tem uma resposta só, a do
 * servidor: recusa quando o destino não tem pino utilizável e o estado
 * histórico de recuperação é `nao_tentada`/`ambiguo`. Destino com pino válido
 * nunca bloqueia, inclusive o aproximado rotulado (entrada). O campo
 * `recuperacao_status` continua sendo lido como registro histórico; a
 * recuperação não escreve mais nele.
 */
export interface DestinoParaPendencia {
  recuperacao_status: string | null;
  latitude: number | null;
  longitude: number | null;
  geo_status: string | null;
}

/**
 * Este destino impede otimizar a rota?
 *
 * Sim só quando o estado histórico é `nao_tentada`/`ambiguo` **e** não existe
 * pino utilizável. Destino que já tem coordenada com `geo_status = 'ok'` —
 * inclusive o aproximado rotulado — nunca bloqueia.
 */
export function bloqueiaOtimizacao(d: DestinoParaPendencia): boolean {
  const status = d.recuperacao_status ?? "nao_tentada";
  if (status !== "nao_tentada" && status !== "ambiguo") return false;
  const pinoUtilizavel = d.geo_status === "ok" || d.geo_status === "aproximado";
  return d.latitude == null || d.longitude == null || !pinoUtilizavel;
}
