/**
 * KILL SWITCH GLOBAL DO ROTEAMENTO AUTOMÁTICO (Plano 04 / B-6).
 *
 * `ROUTING_AUTO_KILL_SWITCH` nasce DESLIGADO (`false`): o default do produto
 * já é `mode: "manual"` (round_robin só por PATCH explícito de manager+), e o
 * kill switch existe como alavanca de emergência para quando o operador quiser
 * parar TODA atribuição automática sem mexer em cada organização.
 *
 * Acionam: `true`, `1`, `on` (case-insensitive, com trim). Não acionam:
 * `false`, `0`, `off`, vazio/ausente. Qualquer outro valor explícito é
 * inválido: loga UM aviso por valor diferente e mantém o default não acionado,
 * nunca derruba o boot (mesmo padrão de `MERCOS_PAUSADO`/`AI_BUDGET_ENFORCEMENT`).
 *
 * O worker lê no momento de cada execução (`runRoutingWorker`), sem cache de
 * módulo do valor efetivo — religar/desligar a env e reciclar o container basta.
 */
import { env } from "@/lib/env";
import { logger } from "@/lib/logger";

const LIGADOS = new Set(["true", "1", "on"]);
const DESLIGADOS = new Set(["", "false", "0", "off"]);

let ultimoInvalidoAvisado: string | null = null;

export function routingKillSwitchAtivo(
  valor: string | null | undefined = env.ROUTING_AUTO_KILL_SWITCH,
): boolean {
  const bruto = String(valor ?? "").trim().toLowerCase();
  if (LIGADOS.has(bruto)) return true;
  if (DESLIGADOS.has(bruto)) return false;
  if (ultimoInvalidoAvisado !== bruto) {
    ultimoInvalidoAvisado = bruto;
    logger.warn(
      "[routing-worker] ROUTING_AUTO_KILL_SWITCH inválido — mantendo o default NÃO acionado",
      { valor_recebido: bruto.slice(0, 40) },
    );
  }
  return false;
}

/** Só para teste: limpa a memória de aviso para provar o log de valor inválido. */
export function __resetAvisoKillSwitchParaTeste(): void {
  ultimoInvalidoAvisado = null;
}
