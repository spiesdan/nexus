import { z } from "zod";

import { GOOGLE_CHECK_STATUS } from "@/lib/expedicao/google-checks";
import { placaOuVaziaSchema, placaSchema } from "./placa";

/**
 * O CONTRATO DA EXPEDIÇÃO — um só, lido pela tela E pela rota.
 */

export const STATUS_DA_CARGA = ["montando", "em_rota", "concluida", "cancelada"] as const;
export type StatusDaCarga = (typeof STATUS_DA_CARGA)[number];

export const STATUS_NA_CARGA = [
  "na_carga",
  "em_rota",
  "em_atendimento",
  "entregue",
  "devolvido",
] as const;
export type StatusNaCarga = (typeof STATUS_NA_CARGA)[number];

export const ROTULO_DA_CARGA: Record<StatusDaCarga, string> = {
  montando: "Montando",
  em_rota: "Em rota",
  concluida: "Concluída",
  cancelada: "Cancelada",
};

export const ROTULO_NA_CARGA: Record<StatusNaCarga, string> = {
  na_carga: "Na carga",
  em_rota: "Em rota",
  em_atendimento: "Em atendimento",
  entregue: "Entregue",
  devolvido: "Devolvido",
};

export const cargaCreateSchema = z.object({
  // A MESMA régua da Frota (`./placa.ts`): placa antiga/hífen passa nos dois.
  // Vazio continua valendo — a carga pode ser criada sem veículo.
  placa: placaOuVaziaSchema.optional(),
  veiculo_tipo: z.string().trim().max(60).optional(),
  motorista_nome: z.string().trim().max(120).optional(),
  /** Pedidos que abrem a carga (só embarcável — a rota confere). */
  order_ids: z.array(z.string().uuid()).max(200).default([]),
});

export const cargaPatchSchema = z.object({
  status: z.enum(STATUS_DA_CARGA).optional(),
  placa: placaSchema.nullable().optional(),
  veiculo_tipo: z.string().trim().max(60).nullable().optional(),
  motorista_nome: z.string().trim().max(120).nullable().optional(),
});

export type CargaCreate = z.infer<typeof cargaCreateSchema>;
export type CargaPatch = z.infer<typeof cargaPatchSchema>;

/**
 * CHECAGEM GOOGLE MAPS (0388) — o contrato da API que lê/registra/atualiza.
 *
 * `versao` é o CAS: obrigatória quando a linha já existe (a rota compara com a
 * versão lida e devolve 409 se outra pessoa gravou antes). No INSERT é
 * ignorada (nasce 1). `sem_ficha_google` exige justificativa explícita.
 */
export const googleCheckItemSchema = z
  .object({
    destination_id: z.string().uuid(),
    shipment_order_id: z.string().uuid().nullable().optional(),
    status: z.enum(GOOGLE_CHECK_STATUS),
    empresa_consultada: z.string().trim().max(300).nullable().optional(),
    endereco_consultado: z.string().trim().max(500).nullable().optional(),
    consulta: z.string().trim().max(500).nullable().optional(),
    resultado_nome: z.string().trim().max(300).nullable().optional(),
    latitude_google: z.number().min(-90).max(90).nullable().optional(),
    longitude_google: z.number().min(-180).max(180).nullable().optional(),
    fonte: z.string().trim().max(120).nullable().optional(),
    url_ref: z.string().trim().max(2000).nullable().optional(),
    evidencia_path: z.string().trim().max(500).nullable().optional(),
    evidencia_sha256: z
      .string()
      .trim()
      .regex(/^[a-f0-9]{64}$/i, "SHA-256 deve ter 64 caracteres hexadecimais")
      .nullable()
      .optional(),
    checked_at: z.string().datetime({ offset: true }).nullable().optional(),
    checked_by: z.string().trim().max(200).nullable().optional(),
    justificativa_excecao: z.string().trim().max(1000).nullable().optional(),
    versao: z.number().int().min(1).optional(),
  })
  .superRefine((valor, ctx) => {
    if (valor.status === "sem_ficha_google" && !(valor.justificativa_excecao ?? "").trim()) {
      ctx.addIssue({
        code: "custom",
        path: ["justificativa_excecao"],
        message: "Informe a justificativa/fallback explícito para sem_ficha_google.",
      });
    }
    if (valor.status === "confirmado") {
      const falta = (campo: string, rotulo: string) =>
        ctx.addIssue({
          code: "custom",
          path: [campo],
          message: `Confirmado no Google Maps exige evidência real: informe ${rotulo}.`,
        });
      const texto = (v: string | null | undefined) => Boolean((v ?? "").trim());
      if (!texto(valor.empresa_consultada)) falta("empresa_consultada", "a empresa consultada");
      if (!texto(valor.endereco_consultado)) falta("endereco_consultado", "o endereço consultado");
      if (!texto(valor.resultado_nome)) falta("resultado_nome", "o resultado encontrado no Google Maps");
      if (valor.latitude_google == null) falta("latitude_google", "a latitude do Google Maps");
      if (valor.longitude_google == null) falta("longitude_google", "a longitude do Google Maps");
      const url = (valor.url_ref ?? "").trim();
      const fonte = (valor.fonte ?? "").trim();
      const temUrl = /^https?:\/\/[^\s]+$/i.test(url) || /https?:\/\/[^\s]+/i.test(fonte);
      if (!temUrl) falta("url_ref", "a URL de referência (ou uma fonte com URL)");
      if (!texto(valor.evidencia_path)) falta("evidencia_path", "o caminho da evidência");
      if (!texto(valor.evidencia_sha256)) falta("evidencia_sha256", "o SHA-256 da evidência");
      if (!texto(valor.checked_at)) falta("checked_at", "a data/hora da checagem");
      if (!texto(valor.checked_by)) falta("checked_by", "quem fez a checagem");
    }
  });

export const googleChecksLoteSchema = z.object({
  checks: z.array(googleCheckItemSchema).min(1).max(500),
});

export type GoogleCheckItem = z.infer<typeof googleCheckItemSchema>;

export interface Carga {
  id: string;
  numero: number;
  placa: string | null;
  veiculo_tipo: string | null;
  motorista_nome: string | null;
  status: StatusDaCarga;
  created_at: string;
  updated_at: string;
}

export interface PedidoNaCarga {
  id: string;
  order_id: string;
  sequencia: number;
  status: StatusNaCarga;
  /** NULL/ausente = ainda não separado/conferido (0240). */
  separado_em?: string | null;
  /**
   * 0297: o pedido mudou no Mercos DEPOIS de entrar nesta carga. A carga não
   * muda sozinha — o aviso é para quem está no pátio reconferir.
   */
  reconferir_em?: string | null;
  reconferir_motivo?: string | null;
  pedido: {
    numero: number;
    /** 0344: referência do Mercos, quando diferente do número interno. */
    numero_mercos?: number | null;
    cliente_nome: string;
    endereco_entrega: string | null;
    total_cents: number;
    status: string;
  };
}

/** Motivos de não-entrega (devolvido pede um deles — sem motivo, sem baixa). */
export const MOTIVOS_DEVOLUCAO = [
  "cliente_ausente",
  "endereco_incorreto",
  "recusado",
  "estabelecimento_fechado",
  "problema_no_pedido",
  "outro",
] as const;
export type MotivoDevolucao = (typeof MOTIVOS_DEVOLUCAO)[number];

export const ROTULO_MOTIVO_DEVOLUCAO: Record<MotivoDevolucao, string> = {
  cliente_ausente: "Cliente ausente",
  endereco_incorreto: "Endereço incorreto",
  recusado: "Recusado",
  estabelecimento_fechado: "Estabelecimento fechado",
  problema_no_pedido: "Problema com pedido",
  outro: "Outro",
};

export const COLUNAS_DA_CARGA =
  "id, numero, placa, veiculo_tipo, motorista_nome, status, created_at, updated_at";

/**
 * Só o que já pode subir no caminhão embarca: aprovado, concluído (venda
 * fechada no ERP, ainda sem nota) e faturado (nota emitida). O texto do
 * ATT.txt falava só em "aprovados/faturados", mas o pedido que entra pelo
 * Mercos nasce `concluido` — sem esta linha ele chegaria do ERP e ficaria
 * invisível na fila, que é o defeito que já custou 11 mil pedidos.
 *
 * Em análise precisa de aprovação antes de subir; rascunho é intenção;
 * expedido/entregue/cancelado é passado. Ao embarcar, a rota avança para
 * `expedido` — e é por isso que quem já foi sai da fila sozinho.
 */
export const STATUS_EMBARCAVEIS = ["aprovado", "concluido", "faturado"] as const;

export function numeroDaCarga(numero: number): string {
  return `Carga ${String(numero).padStart(3, "0")}`;
}
