/**
 * RTC — a configuração da Reforma Tributária do Consumo por organização.
 *
 * A biblioteca do emissor (`nfephp-org/sped-nfe` no sidecar) sabe ESCREVER os
 * grupos `IBSCBS` e `gTribSN`; ela não decide o que vai neles. Esta camada é a
 * decisão: qual modo a empresa está (`rtc_modo`), qual `cAtivSN`, qual
 * CST/cClassTrib e qual alíquota. Nada aqui tem default de código ou de
 * alíquota — valor inventado vira tributo e crédito errados.
 *
 * A regra de DATA (o grupo de teste de 2026 não atravessa 2027) mora em
 * `lib/fiscal/ibscbs-2027.ts`. Este arquivo é a configuração; aquela é a
 * competência. Duas fontes para a mesma pergunta foi o defeito que a branch
 * antiga trazia, e ele reintroduzia `cClassTrib 000001` em nota de 2027.
 *
 * A tabela do `cAtivSN` é a da NT 2026.005. A lista abaixo é PARCIAL: só os
 * códigos com fonte conferida. Os demais passam no formato (2 dígitos) e são
 * aceitos, porque recusar um código válido que ainda não mapeamos travaria a
 * emissão por uma limitação nossa, não da lei. Os códigos 05–09 (serviços)
 * saíram: nenhuma fonte os reproduziu e não se aplicam a NF-e de mercadoria.
 */
import { VIRADA_IBSCBS } from "./ibscbs-2027";

export type RtcModo = "simples" | "regular";

/** O que o sidecar precisa para montar o grupo do RTC. */
export interface RtcDaEmissao {
  /** `simples` = IBS/CBS no DAS (gTribSN); `regular` = regime regular (gIBSCBS). */
  modo: RtcModo;
  /** Competência da alíquota efetiva do Simples (`YYYY-MM-01`); ausente no regular. */
  competenciaAliquota?: string;
  /** Código de atividade do Simples (NT 2026.005). */
  cativsn: string;
  /** CST do IBS/CBS (3 dígitos), conforme a tabela oficial. */
  cst: string;
  /** cClassTrib do IBS/CBS (6 dígitos), conforme a tabela oficial. */
  cclassTrib: string;
  /** `simples`: pIBSSN / pCBSSN (alíquota efetiva do Simples no item). */
  pIbsSn?: number | null;
  pCbsSn?: number | null;
  /** `regular`: pIBSUF / pIBSMun / pCBS. */
  pIbsUf?: number | null;
  pIbsMun?: number | null;
  pCbs?: number | null;
}

/** Linha de `fiscal_settings` como ela chega do banco. */
export interface ConfigRtcDaOrg {
  rtc_modo?: string | null;
  rtc_cativsn?: string | null;
  rtc_cst?: string | null;
  rtc_cclass_trib?: string | null;
  /** Só no regime regular: alíquotas fixas, não dependem do faturamento. */
  rtc_p_ibs_uf?: number | string | null;
  rtc_p_ibs_mun?: number | string | null;
  rtc_p_cbs?: number | string | null;
}

/**
 * A alíquota efetiva do Simples DAQUELE mês (`fiscal_rtc_aliquotas_sn`).
 *
 * No Simples puro ela sai do RBT12 e do anexo, então muda todo mês. Não é a
 * alíquota de referência do regime regular e não pode ser congelada na
 * configuração.
 */
export interface AliquotaSnDoMes {
  /** Primeiro dia do mês de competência, `YYYY-MM-01`. */
  competencia: string;
  pIbsSn: number;
  pCbsSn: number;
}

/**
 * Rótulos conferidos na NT 2026.005 (lista parcial — ver cabeçalho).
 * Serve para a tela e para o log; NÃO é a validação.
 */
export const CATIVSN_CONHECIDOS: Record<string, string> = {
  "01": "Revenda de mercadorias e venda de mercadorias industrializadas pelo contribuinte (Anexo I)",
  "02": "Demais bens materiais, sem incidência de ICMS (Anexo I)",
  "03": "Mercadorias industrializadas pelo contribuinte com incentivo na Zona Franca de Manaus (Anexo II)",
  "04": "Demais bens materiais com incentivo na Zona Franca de Manaus, sem ICMS (Anexo II)",
  "90": "Operações não tributáveis",
};

/** Códigos 05–09 da NT são de SERVIÇO; NF-e de mercadoria não os usa. */
const CATIVSN_DE_SERVICO = new Set(["05", "06", "07", "08", "09"]);

/**
 * O cAtivSN pode sair numa NF-e de mercadoria? `null` = sim; a frase = não.
 *
 * Dois dígitos NÃO bastam: 05–09 são de serviço e não se aplicam a mercadoria.
 * A frase é a mesma para o código da organização e para o do item; quem chama
 * prefixa o campo (`Item "sabão": …`) para a pessoa saber onde corrigir. A
 * lista de códigos conhecidos continua parcial de propósito.
 */
export function motivoCativsnRecusado(codigo: string | null | undefined): string | null {
  if (codigo === null || codigo === undefined || codigo === "") {
    return "cAtivSN (2 dígitos)";
  }
  if (CATIVSN_DE_SERVICO.has(codigo)) {
    return `cAtivSN ${codigo} é de serviço e não se aplica a NF-e de mercadoria (use 01 a 04 ou 90)`;
  }
  if (!/^\d{2}$/.test(codigo)) return "cAtivSN (2 dígitos)";
  return null;
}

/** Formato e faixa do cAtivSN (ver `motivoCativsnRecusado`). */
export function cativsnValido(codigo: string | null | undefined): boolean {
  return motivoCativsnRecusado(codigo) === null;
}

function numero(v: number | string | null | undefined): number | null {
  if (v === null || v === undefined || v === "") return null;
  const n = typeof v === "string" ? Number(v) : v;
  return Number.isFinite(n) ? n : null;
}

function quaseIgual(a: number | null | undefined, b: number): boolean {
  return typeof a === "number" && Math.abs(a - b) < 0.00005;
}

/**
 * A configuração é o GRUPO DE TESTE DE 2026 usada numa competência de 2027?
 *
 * O grupo de teste é `cClassTrib 000001` com IBS 0,10% e CBS 0,90%. Em 2026
 * ele é o comportamento correto; a partir de 2027 é tributo errado, e ligar o
 * RTC com esses valores tem de ser recusado em vez de emitir. A recusa existe
 * aqui, na camada pura, e o payload a repete sobre a competência explícita.
 */
export function rtcDeTesteEm2027(
  rtc: Pick<RtcDaEmissao, "modo" | "cst" | "cclassTrib" | "pIbsSn" | "pCbsSn" | "pIbsUf" | "pIbsMun" | "pCbs"> | null,
  competencia: string | null | undefined,
): boolean {
  if (!rtc || !competencia || competencia < VIRADA_IBSCBS) return false;
  if (rtc.cst !== "000" || rtc.cclassTrib !== "000001") return false;
  if (rtc.modo === "simples") {
    return quaseIgual(rtc.pIbsSn, 0.1) && quaseIgual(rtc.pCbsSn, 0.9);
  }
  return (
    quaseIgual(rtc.pIbsUf, 0.1) && quaseIgual(rtc.pIbsMun, 0) && quaseIgual(rtc.pCbs, 0.9)
  );
}

/**
 * A configuração está completa para emitir o grupo do RTC?
 *
 * Devolve `null` quando não está — e o motivo em `motivoRtcIncompleto`, para a
 * tela e o log dizerem o campo, em vez de a nota sair sem o grupo em silêncio.
 * `competencia` é a data da emissão (`YYYY-MM-DD`) e serve só para recusar o
 * grupo de teste de 2026 numa nota de 2027.
 */
export function rtcDaConfig(
  row: ConfigRtcDaOrg | null | undefined,
  aliquotaDoMes?: AliquotaSnDoMes | null,
  competencia?: string | null,
): RtcDaEmissao | null {
  if (!row) return null;
  const modo = row.rtc_modo;
  const cst = row.rtc_cst;
  const cclassTrib = row.rtc_cclass_trib;
  const cativsn = row.rtc_cativsn;
  if (modo !== "simples" && modo !== "regular") return null;
  if (!cst || !/^\d{3}$/.test(cst)) return null;
  if (!cclassTrib || !/^\d{6}$/.test(cclassTrib)) return null;
  if (!cativsnValido(cativsn) || !cativsn) return null;
  if (cst !== cclassTrib.slice(0, 3)) return null;

  let rtc: RtcDaEmissao;
  if (modo === "simples") {
    // Sem a linha do mês não há alíquota: a nota de 2027 sai sem o grupo, em
    // vez de repetir a do mês anterior.
    if (!aliquotaDoMes) return null;
    rtc = {
      modo,
      cativsn,
      cst,
      cclassTrib,
      pIbsSn: aliquotaDoMes.pIbsSn,
      pCbsSn: aliquotaDoMes.pCbsSn,
      competenciaAliquota: aliquotaDoMes.competencia,
    };
  } else {
    const pIbsUf = numero(row.rtc_p_ibs_uf);
    const pIbsMun = numero(row.rtc_p_ibs_mun);
    const pCbs = numero(row.rtc_p_cbs);
    if (pIbsUf === null || pIbsMun === null || pCbs === null) return null;
    rtc = { modo, cativsn, cst, cclassTrib, pIbsUf, pIbsMun, pCbs };
  }

  // O grupo de teste de 2026 não atravessa a virada, nem "configurado".
  if (rtcDeTesteEm2027(rtc, competencia)) return null;
  return rtc;
}

/** O primeiro campo que falta para o RTC ficar emitível — ou `null` se está ok. */
export function motivoRtcIncompleto(
  row: ConfigRtcDaOrg | null | undefined,
  aliquotaDoMes?: AliquotaSnDoMes | null,
  competencia?: string | null,
): string | null {
  if (!row || (row.rtc_modo !== "simples" && row.rtc_modo !== "regular")) {
    return "modo do IBS/CBS (Simples no DAS ou regime regular)";
  }
  if (!row.rtc_cst || !/^\d{3}$/.test(row.rtc_cst)) return "CST do IBS/CBS (3 dígitos)";
  if (!row.rtc_cclass_trib || !/^\d{6}$/.test(row.rtc_cclass_trib)) {
    return "cClassTrib do IBS/CBS (6 dígitos)";
  }
  if (row.rtc_cst !== row.rtc_cclass_trib.slice(0, 3)) {
    return "cClassTrib do IBS/CBS coerente com o CST (os 3 primeiros dígitos são o CST)";
  }
  if (!row.rtc_cativsn) return "cAtivSN do Simples (2 dígitos)";
  const motivoCativsn = motivoCativsnRecusado(row.rtc_cativsn);
  if (motivoCativsn) return motivoCativsn;
  if (rtcDeTesteEm2027(rtcDaConfig(row, aliquotaDoMes, null), competencia)) {
    return "alíquota e classificação de teste de 2026 (cClassTrib 000001, 0,10%/0,90%) numa competência de 2027";
  }
  if (row.rtc_modo === "simples") {
    if (!aliquotaDoMes) {
      return "alíquota efetiva do Simples do mês (a mudar todo mês com o faturamento)";
    }
    return null;
  }
  if (numero(row.rtc_p_ibs_uf) === null) return "pIBSUF (alíquota do IBS estadual)";
  if (numero(row.rtc_p_ibs_mun) === null) return "pIBSMun (alíquota do IBS municipal)";
  if (numero(row.rtc_p_cbs) === null) return "pCBS (alíquota da CBS)";
  return null;
}

/**
 * O bloco que vai no `config` do payload do sidecar.
 *
 * `incluir: false` é uma ordem explícita: NÃO escrever o grupo. Sem isso, uma
 * nota de 2027 sem RTC cairia no grupo de teste de 2026 (que é tributo
 * errado). Ausente (`null`) mantém o comportamento antigo, para payload
 * gravado por versão anterior continuar válido.
 */
export interface RtcNoPayload {
  incluir: boolean;
  modo?: RtcModo;
  /** Competência da alíquota efetiva do Simples, para o XML/auditoria. */
  competencia_aliquota?: string;
  cativsn?: string;
  cst?: string;
  cclass_trib?: string;
  p_ibs_sn?: number;
  p_cbs_sn?: number;
  p_ibs_uf?: number;
  p_ibs_mun?: number;
  p_cbs?: number;
}

export function rtcParaPayload(rtc: RtcDaEmissao | null): RtcNoPayload | null {
  if (!rtc) return null;
  const base = {
    incluir: true,
    modo: rtc.modo,
    cativsn: rtc.cativsn,
    cst: rtc.cst,
    cclass_trib: rtc.cclassTrib,
    ...(rtc.competenciaAliquota ? { competencia_aliquota: rtc.competenciaAliquota } : {}),
  };
  if (rtc.modo === "simples") {
    return { ...base, p_ibs_sn: rtc.pIbsSn ?? 0, p_cbs_sn: rtc.pCbsSn ?? 0 };
  }
  return {
    ...base,
    p_ibs_uf: rtc.pIbsUf ?? 0,
    p_ibs_mun: rtc.pIbsMun ?? 0,
    p_cbs: rtc.pCbs ?? 0,
  };
}
