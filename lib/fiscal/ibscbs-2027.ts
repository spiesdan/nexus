/**
 * O GRUPO IBSCBS DE 2026 NÃO ATRAVESSA 2027 SEM RTC CONFIGURADO.
 *
 * O sidecar emite, desde 2026, o grupo de transição com cClassTrib 000001 e
 * alíquotas de teste (IBS-UF 0,10% e CBS 0,90%). Isso é correto para 2026 e
 * **tributo errado** a partir de 2027, quando a competência passa a exigir a
 * alíquota real do RTC/Simples — e o cliente tomaria crédito pelo valor errado.
 *
 * A regra é de DATA, não de deploy: a nota de competência >= 2027-01-01 só
 * leva o grupo se a organização tiver o RTC configurado. Sem ele, a nota sai
 * **sem o grupo IBSCBS** — o cliente fica sem crédito, mas não há tributo
 * errado. A alternativa (ficar pendente) é decisão da contadora; enquanto ela
 * não responde, a opção segura é omitir, com aviso explícito.
 */
export const VIRADA_IBSCBS = "2027-01-01";

export interface DecisaoIbsCbs {
  /** `false` = não escrever `IBSCBS`/`IBSCBSTot` no XML. */
  incluir: boolean;
  /** Texto para log e tela; `null` quando não há o que avisar. */
  aviso: string | null;
}

export function decidirIbsCbsDaCompetencia(input: {
  /** Data da competência/emissão, `YYYY-MM-DD`. */
  dataCompetencia: string;
  /** A organização já tem RTC/cAtivSN configurado? Até o código da contadora, false. */
  rtcConfigurado: boolean;
}): DecisaoIbsCbs {
  if (input.dataCompetencia < VIRADA_IBSCBS) {
    return { incluir: true, aviso: null };
  }
  if (input.rtcConfigurado) {
    return { incluir: true, aviso: null };
  }
  return {
    incluir: false,
    aviso:
      "Competência a partir de 01/01/2027 sem RTC configurado: a nota sai sem o grupo IBSCBS " +
      "(sem destaque de IBS/CBS e sem crédito para o destinatário). Configure o RTC/cAtivSN " +
      "ou confirme a orientação da contadora antes de emitir.",
  };
}
