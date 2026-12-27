import { z } from "zod";

/**
 * Contrato lógico da P3-Fase 0 (base: 01-contrato-ui-bff.md, CON-01/CON-10).
 * A UI nova fala só com o cliente tipado deste módulo; na Fase 0 o adaptador é
 * a fixture determinística — nenhuma chamada real, Supabase ou token no browser.
 */
export const estadoDaCargaSchema = z.enum(["queued", "next", "active", "done", "issue"]);
export type EstadoDaCarga = z.infer<typeof estadoDaCargaSchema>;

export const ultimaPosicaoSchema = z.object({
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  minutos_sem_sinal: z.number().int().nonnegative(),
  // Idade/teto do sinal decididos no servidor (fixture/contrato): a UI não
  // aplica limiar fixo no cliente (R-DS / F0-3).
  sem_sinal: z.boolean(),
});
export type UltimaPosicao = z.infer<typeof ultimaPosicaoSchema>;

export const paradaSchema = z.object({
  id: z.string().min(1),
  ordem: z.number().int().positive(),
  cidade: z.string().min(1),
  uf: z.string().length(2),
  situacao: z.enum(["pendente", "atual", "concluida", "problema"]),
});
export type Parada = z.infer<typeof paradaSchema>;

export const eventoDaTimelineSchema = z.object({
  id: z.string().min(1),
  tipo: z.string().min(1),
  em: z.string().min(1),
  ator: z.string().min(1),
});
export type EventoDaTimeline = z.infer<typeof eventoDaTimelineSchema>;

export const cargaDoMapaSchema = z.object({
  id: z.string().min(1),
  numero: z.string().min(1),
  status: estadoDaCargaSchema,
  placa: z.string().min(1),
  veiculo_tipo: z.string().min(1),
  motorista_nome: z.string().min(1),
  cidade: z.string().min(1),
  uf: z.string().length(2),
  bairro: z.string().min(1),
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  ultima_posicao: ultimaPosicaoSchema.nullable(),
  ultima_posicao_em: z.string().min(1).nullable(),
  paradas: z.array(paradaSchema),
  timeline: z.array(eventoDaTimelineSchema),
});
export type CargaDoMapa = z.infer<typeof cargaDoMapaSchema>;

export const respostaMapaSchema = z.object({
  cargas: z.array(cargaDoMapaSchema),
  gerado_em: z.string().min(1),
  fonte: z.literal("fixture-fase0"),
});
export type RespostaMapa = z.infer<typeof respostaMapaSchema>;

export const filtrosDaFilaSchema = z.object({
  busca: z.string().trim().max(120).default(""),
  status: z.union([estadoDaCargaSchema, z.literal("todos")]).default("todos"),
  cidade: z.string().trim().max(80).default(""),
});
export type FiltrosDaFila = z.infer<typeof filtrosDaFilaSchema>;

export const estadoEnsaioSchema = z.enum(["dados", "vazio", "erro", "erro-rede", "carregando"]);
export type EstadoEnsaio = z.infer<typeof estadoEnsaioSchema>;
