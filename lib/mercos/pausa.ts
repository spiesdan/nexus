/**
 * PAUSA OFICIAL DO MERCOS — decisão do dono (15/12/2026).
 *
 * O Mercos está suspenso: coletor e importador não devem enfileirar, reivindicar
 * nem abrir o painel. A pausa sobrevive a `update.sh`/`compose up` porque o
 * default é PAUSADO: só `MERCOS_PAUSADO=false` (ou 0/no/off) reativa. Valor
 * ausente, vazio ou desconhecido mantém a pausa.
 *
 * O health nomeia o estado como `pausado_por_decisao_do_dono` com status `ok`,
 * para a pausa não ser confundida com degradação nem bloquear release.
 */
export const MERCOS_PAUSA_ESTADO = "pausado_por_decisao_do_dono";
export const MERCOS_PAUSA_MOTIVO = "pausado por decisão do dono";

const VALORES_QUE_REATIVAM = new Set(["0", "false", "nao", "não", "no", "off"]);

export function mercosPausado(valor: string | null | undefined = process.env.MERCOS_PAUSADO): boolean {
  const normalizado = String(valor ?? "").trim().toLowerCase();
  if (!normalizado) return true;
  return !VALORES_QUE_REATIVAM.has(normalizado);
}

export function estadoDaPausaDoMercos(): {
  pausado: true;
  estado: typeof MERCOS_PAUSA_ESTADO;
  motivo: typeof MERCOS_PAUSA_MOTIVO;
} {
  return {
    pausado: true,
    estado: MERCOS_PAUSA_ESTADO,
    motivo: MERCOS_PAUSA_MOTIVO,
  };
}

export class MercosPausadoError extends Error {
  readonly code = "mercos_pausado";
  constructor() {
    super(MERCOS_PAUSA_MOTIVO);
    this.name = "MercosPausadoError";
  }
}
