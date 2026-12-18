/**
 * Converte a resposta da API da RFB na linha de `fiscal_rtc_aliquotas_sn`.
 *
 * A tabela guarda `aliquota_das`, `p_ibs_partilha`, `p_cbs_partilha` e gera
 * `p_ibs_sn`/`p_cbs_sn` pela multiplicação (0380). A RFB devolve direto
 * `pIbsSn`/`pCbsSn` (percentuais efetivos, 0–100). A conversão é explícita:
 * `aliquota_das = pIbsSn + pCbsSn` e a partilha é a fração de cada tributo
 * nesse total — assim o valor gerado pelo banco reproduz o que a Receita
 * respondeu (conferido abaixo, sem arredondar calado: se não reproduzir, a
 * linha não é gravada). Não inventa alíquota: só deriva a partilha do par
 * informado e registra a memória de cálculo canônica de `calcularAliquotaSn`.
 */
import { calcularAliquotaSn } from "./rtc-aliquotas";

const r4 = (n: number): number => Math.round(n * 10_000) / 10_000;

export interface LinhaRfbDerivada {
  aliquota_das: number;
  p_ibs_partilha: number;
  p_cbs_partilha: number;
  p_ibs_sn: number;
  p_cbs_sn: number;
  memoria_calculo: string;
}

export function derivarLinhaDaRfb(
  pIbsSn: number,
  pCbsSn: number,
  competencia: string,
): LinhaRfbDerivada | null {
  if (
    !Number.isFinite(pIbsSn) ||
    !Number.isFinite(pCbsSn) ||
    pIbsSn < 0 ||
    pIbsSn > 100 ||
    pCbsSn < 0 ||
    pCbsSn > 100
  ) {
    return null;
  }
  const ibs = r4(pIbsSn);
  const cbs = r4(pCbsSn);
  const das = r4(ibs + cbs);
  if (das === 0) {
    const calc = calcularAliquotaSn({ aliquotaDas: 0, pIbsPartilha: 0, pCbsPartilha: 0 });
    return {
      aliquota_das: 0,
      p_ibs_partilha: 0,
      p_cbs_partilha: 0,
      p_ibs_sn: calc.pIbsSn,
      p_cbs_sn: calc.pCbsSn,
      memoria_calculo: `API RFB (${competencia}): pIBSSN ${ibs}% e pCBSSN ${cbs}%; ${calc.memorial}`,
    };
  }
  const base = r4((ibs / das) * 100);
  for (const delta of [0, 0.0001, -0.0001, 0.0002, -0.0002, 0.0003, -0.0003]) {
    const pIbsPartilha = r4(Math.min(100, Math.max(0, base + delta)));
    const pCbsPartilha = r4(100 - pIbsPartilha);
    if (pIbsPartilha < 0 || pIbsPartilha > 100 || pCbsPartilha < 0 || pCbsPartilha > 100) continue;
    const calc = calcularAliquotaSn({
      aliquotaDas: das,
      pIbsPartilha,
      pCbsPartilha,
    });
    if (calc.pIbsSn === ibs && calc.pCbsSn === cbs) {
      return {
        aliquota_das: das,
        p_ibs_partilha: pIbsPartilha,
        p_cbs_partilha: pCbsPartilha,
        p_ibs_sn: calc.pIbsSn,
        p_cbs_sn: calc.pCbsSn,
        memoria_calculo: `API RFB (${competencia}): pIBSSN ${ibs}% e pCBSSN ${cbs}%; ${calc.memorial}`,
      };
    }
  }
  return null;
}
