import { z } from "zod";

/**
 * O CONTRATO DAS CONDIÇÕES DE PAGAMENTO — issue #1032.
 *
 * Um só, lido pela tela de Configurações → Comercial e pela rota. O
 * `instrumento` é o atributo que a fase seguinte usa para decidir se o
 * recebível nasce na liberação da carga; por isso ele é fechado no banco e
 * aqui, e `null` significa "condição legada, sem instrumento declarado".
 */
export const INSTRUMENTOS_DE_PAGAMENTO = [
  "boleto",
  "pix",
  "cartao",
  "dinheiro",
  "cheque",
  "outro",
] as const;

export type InstrumentoDePagamento = (typeof INSTRUMENTOS_DE_PAGAMENTO)[number];

export const condicaoPagamentoCreateSchema = z.object({
  nome: z.string().trim().min(2, "o nome precisa de ao menos 2 letras").max(80),
  /** 0 = à vista. */
  prazo_dias: z.number().int().min(0, "o prazo não pode ser negativo").default(0),
  instrumento: z.enum(INSTRUMENTOS_DE_PAGAMENTO).nullable().optional(),
  ativo: z.boolean().default(true),
  ordem: z.number().int().min(0).nullable().optional(),
});

/**
 * PATCH sem os defaults do create: `partial()` não basta, porque os defaults
 * de `prazo_dias`/`ativo` continuariam preenchendo campos que o cliente não
 * mandou e um PATCH de "só ativo" zeraria o prazo.
 */
export const condicaoPagamentoPatchSchema = z.object({
  nome: z.string().trim().min(2, "o nome precisa de ao menos 2 letras").max(80).optional(),
  prazo_dias: z.number().int().min(0, "o prazo não pode ser negativo").optional(),
  instrumento: z.enum(INSTRUMENTOS_DE_PAGAMENTO).nullable().optional(),
  ativo: z.boolean().optional(),
  ordem: z.number().int().min(0).nullable().optional(),
});

export type CondicaoPagamentoCreate = z.infer<typeof condicaoPagamentoCreateSchema>;
export type CondicaoPagamentoPatch = z.infer<typeof condicaoPagamentoPatchSchema>;

export interface CondicaoPagamento {
  id: string;
  nome: string;
  prazo_dias: number;
  instrumento: InstrumentoDePagamento | null;
  ativo: boolean;
  ordem: number | null;
  created_at: string;
  updated_at: string;
}

/** O que a lista e a tela leem — uma lista, não duas. */
export const COLUNAS_DA_CONDICAO =
  "id, nome, prazo_dias, instrumento, ativo, ordem, created_at, updated_at";
