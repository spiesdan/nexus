/**
 * A alíquota do Simples é MENSAL — e esta camada é a regra da competência.
 *
 * No Simples Nacional puro o IBS/CBS vai dentro do DAS, calculado sobre a
 * receita bruta acumulada (RBT12) e o anexo. O número muda todo mês; por isso
 * a nota usa a linha do MÊS DA EMISSÃO (`fiscal_rtc_aliquotas_sn`) e nunca a
 * do mês anterior.
 *
 * O que NÃO se faz aqui: calcular a alíquota do DAS. Ela vem da API da Receita
 * (a partir de 01/01/2027, por CNPJ e competência) ou do cadastro manual com a
 * memória de cálculo. Fórmula nossa seria tributo nosso — e errado.
 *
 * O que ESTA camada faz é a segunda metade da conta, que é regra publicada: a
 * alíquota efetiva do DAS VEZES a partilha do ano para cada tributo. Exemplo
 * da tabela de 13/12/2026: 9,45% × 15,33% = 1,4487% de CBS e 9,45% × 0,17% =
 * 0,0161% de IBS (Anexo I, faixa 1). O banco guarda as parcelas e gera
 * `p_ibs_sn`/`p_cbs_sn` da multiplicação, para a linha não carregar um número
 * que não fecha com a memória.
 */

import { FUSO_PADRAO } from "@/lib/tempo/fusos";
import { chaveDoDia } from "@/lib/tempo/dia";
import { z } from "zod";

/** Fuso da competência. O da organização manda; este é o padrão do produto. */
export const FUSO_FISCAL = FUSO_PADRAO;

/** `YYYY-MM-01` do mês corrente no fuso fiscal. */
export function competenciaDoMes(agora: Date = new Date(), fuso?: string | null): string {
  const dia = chaveDoDia(agora, fuso ?? FUSO_FISCAL);
  return `${dia.slice(0, 7)}-01`;
}

/**
 * `YYYY-MM-01` do mês de uma competência já resolvida (`YYYY-MM-DD`).
 *
 * A data da nota chega pronta do app, no fuso da organização; esta função só
 * troca o dia pelo primeiro do mês para casar com `fiscal_rtc_aliquotas_sn`.
 * Não lê relógio: quem já sabe o dia da emissão não pode cair no `new Date()`.
 */
export function competenciaDoMesDoDia(dia: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dia)) return null;
  const comp = `${dia.slice(0, 7)}-01`;
  return competenciaValida(comp) ? comp : null;
}

/** `YYYY-MM-01` válido? Competência é sempre o primeiro dia do mês. */
export function competenciaValida(valor: string | null | undefined): boolean {
  if (typeof valor !== "string" || !/^\d{4}-\d{2}-01$/.test(valor)) return false;
  const d = new Date(`${valor}T12:00:00Z`);
  return Number.isFinite(d.getTime()) && d.toISOString().slice(0, 7) === valor.slice(0, 7);
}

/** Normaliza o que o usuário digita (`2027-01`, `01/2027`, `2027-01-15`). */
export function normalizarCompetencia(entrada: string): string | null {
  const bruto = entrada.trim();

  const isoMes = /^(\d{4})-(\d{2})$/.exec(bruto);
  if (isoMes) {
    const comp = `${isoMes[1]}-${isoMes[2]}-01`;
    return competenciaValida(comp) ? comp : null;
  }

  const isoDia = /^(\d{4})-(\d{2})-\d{2}$/.exec(bruto);
  if (isoDia) {
    const comp = `${isoDia[1]}-${isoDia[2]}-01`;
    return competenciaValida(comp) ? comp : null;
  }

  const br = /^(\d{2})\/(\d{4})$/.exec(bruto);
  if (br) {
    const comp = `${br[2]}-${br[1]}-01`;
    return competenciaValida(comp) ? comp : null;
  }

  return null;
}

/** "01/2027" — rótulo para tela e log. */
export function rotuloDaCompetencia(competencia: string): string {
  const [ano, mes] = competencia.split("-");
  return `${mes}/${ano}`;
}

/**
 * Percentuais oficiais de partilha do IBS/CBS para o Simples Nacional.
 *
 * Fonte: Resolução CGSN nº 196/2026 (DOU 24/11/2026), Anexo I, com efeitos a
 * partir de 01/01/2027. É só referência para a tela pré-preencher e sinalizar
 * a partilha digitada pela contadora: o sistema NÃO aplica isso sozinho e não
 * inventa partilha para os demais anexos. Hoje a referência conhecida cobre
 * 2027–2028 e somente o Anexo I (comércio): faixas 1–5 têm CBS 15,33% e IBS
 * 0,17%; a 6ª faixa tem CBS 34,02% e IBS 0% (ICMS e IBS ficam fora do DAS).
 * Demais anexos e o Anexo da Seiva (indústria) ficam manuais até a contadora
 * confirmar.
 */
export const PARTILHA_REFERENCIA_ANEXO_I_2027_2028 = {
  fonte: "Res. CGSN 196/2026 (Anexo I, 2027–2028)",
  anexo: 1,
  vigencia: { de: "2027-01-01", ate: "2028-12-31" },
  faixas: {
    1: { pCbsPartilha: 15.33, pIbsPartilha: 0.17 },
    2: { pCbsPartilha: 15.33, pIbsPartilha: 0.17 },
    3: { pCbsPartilha: 15.33, pIbsPartilha: 0.17 },
    4: { pCbsPartilha: 15.33, pIbsPartilha: 0.17 },
    5: { pCbsPartilha: 15.33, pIbsPartilha: 0.17 },
    6: { pCbsPartilha: 34.02, pIbsPartilha: 0 },
  },
} as const;

/** Partilha oficial de referência para (anexo, faixa) — só Anexo I, 2027–2028. */
export function partilhaDeReferencia(
  anexo: number | null | undefined,
  faixa: number | null | undefined,
): { pIbsPartilha: number; pCbsPartilha: number; fonte: string } | null {
  if (anexo !== 1) return null;
  if (faixa !== 1 && faixa !== 2 && faixa !== 3 && faixa !== 4 && faixa !== 5 && faixa !== 6) {
    return null;
  }
  const f = PARTILHA_REFERENCIA_ANEXO_I_2027_2028.faixas[faixa];
  return {
    pIbsPartilha: f.pIbsPartilha,
    pCbsPartilha: f.pCbsPartilha,
    fonte: PARTILHA_REFERENCIA_ANEXO_I_2027_2028.fonte,
  };
}

export const FONTES_DA_ALIQUOTA = ["rfb", "manual"] as const;
export type FonteDaAliquota = (typeof FONTES_DA_ALIQUOTA)[number];

export const aliquotaSnSchema = z.object({
  competencia: z
    .string()
    .trim()
    .refine((v) => competenciaValida(v), "competência deve ser o primeiro dia do mês (AAAA-MM-01)"),
  p_ibs_sn: z.number().min(0, "alíquota não pode ser negativa").max(100),
  p_cbs_sn: z.number().min(0, "alíquota não pode ser negativa").max(100),
  fonte: z.enum(FONTES_DA_ALIQUOTA).optional(),
  observacao: z.string().trim().max(500).nullable().optional(),
});

export type AliquotaSnSalva = z.infer<typeof aliquotaSnSchema>;

export interface LinhaAliquotaSn {
  competencia: string;
  p_ibs_sn: number | string;
  p_cbs_sn: number | string;
  fonte: FonteDaAliquota;
  observacao: string | null;
  updated_at?: string | null;
}

/** O que entra na linha: a alíquota do DAS e a partilha do ano. */
export interface CalculoDaAliquotaSn {
  /** Alíquota efetiva do DAS (RBT12 + anexo + faixa), em %. */
  aliquotaDas: number;
  /** % da alíquota efetiva destinada ao IBS no ano. */
  pIbsPartilha: number;
  /** % da alíquota efetiva destinada à CBS no ano. */
  pCbsPartilha: number;
  anexo?: number | null;
  faixa?: number | null;
}

export interface AliquotaSnCalculada {
  pIbsSn: number;
  pCbsSn: number;
  memorial: string;
}

const quatroCasas = (n: number): number => Math.round(n * 10_000) / 10_000;

/**
 * A multiplicação publicada: DAS × partilha, por tributo.
 *
 * Recusa valor fora da faixa em vez de arredondar calado: 420% de partilha é
 * erro de cadastro, e um número truncado viraria crédito errado na nota.
 */
export function calcularAliquotaSn(input: CalculoDaAliquotaSn): AliquotaSnCalculada {
  for (const [nome, valor] of [
    ["alíquota do DAS", input.aliquotaDas],
    ["partilha do IBS", input.pIbsPartilha],
    ["partilha da CBS", input.pCbsPartilha],
  ] as const) {
    if (!Number.isFinite(valor) || valor < 0 || valor > 100) {
      throw new Error(`${nome} deve estar entre 0 e 100.`);
    }
  }
  const pIbsSn = quatroCasas((input.aliquotaDas * input.pIbsPartilha) / 100);
  const pCbsSn = quatroCasas((input.aliquotaDas * input.pCbsPartilha) / 100);
  const anexo = input.anexo ? ` Anexo ${input.anexo}` : "";
  const faixa = input.faixa ? `, faixa ${input.faixa}` : "";
  return {
    pIbsSn,
    pCbsSn,
    memorial:
      `${input.aliquotaDas}% × ${input.pIbsPartilha}% = ${pIbsSn}% (IBS); ` +
      `${input.aliquotaDas}% × ${input.pCbsPartilha}% = ${pCbsSn}% (CBS)` +
      `${anexo}${faixa}`,
  };
}

/**
 * O aviso da tela, antes de emitir.
 *
 * Existe porque "sem alíquota do mês" não é um erro que aparece na hora: a
 * nota de 2027 sai sem o grupo, o cliente não toma o crédito e ninguém vê.
 */
export function avisoDaAliquotaDoMes(
  competencia: string,
  temLinha: boolean,
  modo: string | null | undefined,
): string | null {
  if (modo !== "simples" || temLinha) return null;
  return (
    `Sem a alíquota efetiva de ${rotuloDaCompetencia(competencia)} cadastrada. ` +
    "A nota de 2027 sai SEM o destaque de IBS/CBS (e o destinatário não toma o crédito) " +
    "até a linha do mês existir."
  );
}
