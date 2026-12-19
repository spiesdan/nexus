/**
 * TEMPOS POR ETAPA DE `GET /api/v1/conversations` — instrumentação de apoio à
 * decisão de otimização (P6a), sem PII e DESLIGADA por padrão.
 *
 * A flag `PERF_TIMING_CONVERSATIONS=true` liga UMA linha de log estruturado
 * por requisição desta rota. Com a flag ausente/false, nenhum cronômetro desta
 * instrumentação roda e nenhum log extra é emitido.
 *
 * O objeto logado contém SÓ: `request_id` (UUID da requisição), `rota` fixa,
 * `total_ms` e os milissegundos de cada etapa. Nunca userId, orgId, e-mail,
 * nome, telefone, ids de conversa/contato, corpo, token, cookie, query string
 * ou busca. O logger ainda aplica a redação de segredos como segunda barreira.
 *
 * Limite declarado: `handler_ms` mede `listConversationsHandler` inteiro
 * (consultas PostgREST + montagem de página/cursor); as queries internas não
 * são separadas para não alterar o handler compartilhado com o MCP. O tempo
 * de `createClient()` e a validação da query ficam apenas dentro de
 * `total_ms`.
 */
import { logger } from "@/lib/logger";

export const ROTA_TEMPOS_CONVERSAS = "/api/v1/conversations";

/**
 * Fração de requisições logadas quando a flag está ligada. 1 = 100% (mesmo
 * padrão de `lib/observabilidade/rotas.ts`): a instrumentação é opt-in pela
 * flag, e a constante existe para baixar a taxa se o log pesar.
 */
export const AMOSTRAGEM_TEMPOS_CONVERSAS = 1;

export interface TemposConversas {
  auth_ms: number;
  resolve_org_ms: number;
  handler_ms: number;
  com_nome_ms: number;
  serializacao_ms: number;
}

export interface TemposConversasLogados
  extends TemposConversas,
    Record<string, unknown> {
  request_id: string;
  rota: typeof ROTA_TEMPOS_CONVERSAS;
  total_ms: number;
}

/** A flag é lida por requisição (testes e troca de ambiente sem reload). */
export function deveMedirTemposConversas(): boolean {
  if (process.env.PERF_TIMING_CONVERSATIONS !== "true") return false;
  return (
    AMOSTRAGEM_TEMPOS_CONVERSAS >= 1 ||
    Math.random() <= AMOSTRAGEM_TEMPOS_CONVERSAS
  );
}

export function criarTemposConversas(): TemposConversas {
  return {
    auth_ms: 0,
    resolve_org_ms: 0,
    handler_ms: 0,
    com_nome_ms: 0,
    serializacao_ms: 0,
  };
}

/** Números finitos e ≥ 0, arredondados a 0,1 ms como as demais medições. */
export function arredondarMs(ms: number): number {
  if (!Number.isFinite(ms) || ms <= 0) return 0;
  return Math.round(ms * 10) / 10;
}

export function registrarTemposConversas(
  requestId: string,
  tempos: TemposConversas,
  totalBrutoMs: number,
): void {
  const dados: TemposConversasLogados = {
    request_id: requestId,
    rota: ROTA_TEMPOS_CONVERSAS,
    total_ms: arredondarMs(totalBrutoMs),
    auth_ms: arredondarMs(tempos.auth_ms),
    resolve_org_ms: arredondarMs(tempos.resolve_org_ms),
    handler_ms: arredondarMs(tempos.handler_ms),
    com_nome_ms: arredondarMs(tempos.com_nome_ms),
    serializacao_ms: arredondarMs(tempos.serializacao_ms),
  };
  logger.info("[perf.conversations] tempos por etapa", dados);
}
