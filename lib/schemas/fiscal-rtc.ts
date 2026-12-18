/**
 * Contratos das rotas do RTC (S3-A #1248): alíquota mensal do Simples.
 *
 * O PUT é estrito de propósito: `p_ibs_sn`/`p_cbs_sn` são colunas GERADAS no
 * banco (0380) e `fonte` no PUT manual é sempre `manual`; mandar qualquer um
 * deles é 422, não campo ignorado em silêncio. A competência aceita o que o
 * usuário digita (`2027-01-01`, `2027-01`, `01/2027`) e normaliza para o
 * primeiro dia do mês via `normalizarCompetencia`.
 */
import { z } from "zod";

import { normalizarCompetencia } from "@/lib/fiscal/rtc-aliquotas";

const competenciaTexto = z
  .string()
  .trim()
  .min(1, "Informe a competência (AAAA-MM ou AAAA-MM-01)")
  .refine((v) => normalizarCompetencia(v) !== null, "Competência inválida (use AAAA-MM-01, AAAA-MM ou MM/AAAA)");

export const colocarAliquotaSnSchema = z
  .object({
    competencia: competenciaTexto,
    aliquota_das: z
      .number()
      .finite()
      .min(0, "alíquota do DAS não pode ser negativa")
      .max(100, "alíquota do DAS é % (0..100)"),
    anexo: z
      .number()
      .int()
      .min(1, "anexo deve ser 1 a 5")
      .max(5, "anexo deve ser 1 a 5")
      .nullable()
      .optional(),
    faixa: z
      .number()
      .int()
      .min(1, "faixa deve ser 1 a 6")
      .max(6, "faixa deve ser 1 a 6")
      .nullable()
      .optional(),
    p_ibs_partilha: z
      .number()
      .finite()
      .min(0, "partilha do IBS não pode ser negativa")
      .max(100, "partilha do IBS é % (0..100)"),
    p_cbs_partilha: z
      .number()
      .finite()
      .min(0, "partilha da CBS não pode ser negativa")
      .max(100, "partilha da CBS é % (0..100)"),
    observacao: z.string().trim().max(500, "Observação: máximo 500 caracteres").nullable().optional(),
  })
  .strict();

export const consultarRfbSchema = z
  .object({
    competencia: competenciaTexto,
  })
  .strict();

export type ColocarAliquotaSn = z.infer<typeof colocarAliquotaSnSchema>;
export type ConsultarRfb = z.infer<typeof consultarRfbSchema>;

export interface LinhaAliquotaRtc {
  competencia: string;
  aliquota_das: number;
  anexo: number | null;
  faixa: number | null;
  p_ibs_partilha: number;
  p_cbs_partilha: number;
  p_ibs_sn: number;
  p_cbs_sn: number;
  memoria_calculo: string;
  fonte: "rfb" | "manual";
  observacao: string | null;
  created_at?: string | null;
  updated_at?: string | null;
}

export const COLUNAS_DA_ALIQUOTA_RTC =
  "competencia, aliquota_das, anexo, faixa, p_ibs_partilha, p_cbs_partilha, " +
  "p_ibs_sn, p_cbs_sn, memoria_calculo, fonte, observacao, created_at, updated_at";

/** Normaliza a linha vinda do PostgREST (numeric pode chegar como texto). */
export function normalizarLinhaAliquotaRtc(row: Record<string, unknown>): LinhaAliquotaRtc {
  const n = (v: unknown): number => (typeof v === "number" ? v : Number(v));
  return {
    competencia: String(row.competencia).slice(0, 10),
    aliquota_das: n(row.aliquota_das),
    anexo: row.anexo === null || row.anexo === undefined ? null : Number(row.anexo),
    faixa: row.faixa === null || row.faixa === undefined ? null : Number(row.faixa),
    p_ibs_partilha: n(row.p_ibs_partilha),
    p_cbs_partilha: n(row.p_cbs_partilha),
    p_ibs_sn: n(row.p_ibs_sn),
    p_cbs_sn: n(row.p_cbs_sn),
    memoria_calculo: String(row.memoria_calculo ?? ""),
    fonte: row.fonte === "rfb" ? "rfb" : "manual",
    observacao: row.observacao === null || row.observacao === undefined ? null : String(row.observacao),
    created_at: (row.created_at as string | null | undefined) ?? null,
    updated_at: (row.updated_at as string | null | undefined) ?? null,
  };
}
