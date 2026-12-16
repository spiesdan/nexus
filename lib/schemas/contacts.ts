/**
 * Zod schemas for `/api/v1/contacts/*` endpoints (EPIC-05 waves 1, 2, 8).
 *
 * Contracts:
 *  - contactCreateSchema    → POST /api/v1/contacts
 *  - contactPatchSchema     → PATCH /api/v1/contacts/[id]
 *  - contactListQuerySchema → GET /api/v1/contacts (search/tag/source/cursor)
 *  - lgpdAnonymizeSchema    → POST /api/v1/lgpd/anonymize (irreversible)
 */
import { z } from "zod";

import { isValidCnpj, normalizarCnpj } from "@/lib/brasil/cnpj";
import { normalizePhoneBR } from "@/lib/webhooks/inbound";

const CPF_DIGITS = /^\d{11}$/;

/** Carteira de Clientes (0386): o ciclo rápido de atendimento ao cliente. */
export const CARTEIRA_STATUS = ["nao_contatado", "contatado", "pedir_retorno"] as const;
export type CarteiraStatus = (typeof CARTEIRA_STATUS)[number];

/** Situação da próxima ação agendada no contato. */
export const PROXIMA_ACAO_FILTROS = ["vencida", "hoje", "sem"] as const;
export type ProximaAcaoFiltro = (typeof PROXIMA_ACAO_FILTROS)[number];

/**
 * O frontend da Carteira chama a situação vencida de `atrasada`; o contrato do
 * backend usa `vencida`. Aceitar os dois evita que o filtro da tela vire 422.
 */
const proximaAcaoFiltroSchema = z.preprocess(
  (valor) => (valor === "atrasada" ? "vencida" : valor),
  z.enum(PROXIMA_ACAO_FILTROS),
);

/**
 * CPF check-digit validator (algoritmo oficial Receita Federal).
 * Rejeita repetidos (00000000000, 11111111111, ...) e dígitos verificadores inválidos.
 */
export function isValidCpf(raw: string): boolean {
  const s = raw.replace(/\D/g, "");
  if (!CPF_DIGITS.test(s) || /^(\d)\1{10}$/.test(s)) return false;
  let sum = 0;
  for (let i = 0; i < 9; i++) sum += parseInt(s[i]!, 10) * (10 - i);
  let d1 = (sum * 10) % 11;
  if (d1 === 10) d1 = 0;
  if (d1 !== parseInt(s[9]!, 10)) return false;
  sum = 0;
  for (let i = 0; i < 10; i++) sum += parseInt(s[i]!, 10) * (11 - i);
  let d2 = (sum * 10) % 11;
  if (d2 === 10) d2 = 0;
  return d2 === parseInt(s[10]!, 10);
}

export const contactCreateSchema = z.object({
  name: z.string().min(1).max(200).optional(),
  display_name: z.string().min(1).max(200).optional(),
  email: z.string().email().optional(),
  /**
   * TELEFONE: a pessoa digita como fala, o banco guarda E.164.
   *
   * Antes o schema exigia `+5511999998888` cru — e recusava `47996751010` e
   * `(47) 99675-1010`, que é como TODO mundo digita (reclamado em 25/11/2026:
   * "quero apenas poder colocar 47996751010"). O E.164 é necessidade do canal
   * (WhatsApp casa por ele), não da pessoa; normalizar na entrada é o trabalho
   * do sistema, não do operador.
   *
   * Aceita: 10 ou 11 dígitos com DDD, com ou sem máscara, com ou sem +55. O
   * nono dígito é canonicalizado por `normalizePhoneBR`.
   */
  phone_number: z
    .string()
    .optional()
    .transform((v) => (v ?? "").trim())
    .refine(
      (v) => v === "" || normalizePhoneBR(v) !== null,
      "Telefone inválido — use (47) 99675-1010 ou +5547996751010",
    )
    .transform((v) => (v === "" ? undefined : (normalizePhoneBR(v) ?? undefined))),
  cpf: z.string().refine(isValidCpf, "CPF inválido").optional(),
  /**
   * CNPJ (dado público, 14 dígitos — com ou sem máscara, normaliza na
   * entrada). Empresa: preenche via BrasilAPI na tela antes de chegar aqui.
   */
  cnpj: z
    .string()
    .transform((v) => normalizarCnpj(v) ?? v)
    .refine((v) => v === "" || isValidCnpj(v), "CNPJ inválido")
    .nullable()
    .optional(),
  birthdate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  /** PF ou PJ: define o card do cadastro (CPF x CNPJ+IE). */
  tipo_pessoa: z.enum(["F", "J"]).nullable().optional(),
  fantasia: z.string().trim().max(200).nullable().optional(),
  ie: z.string().trim().max(30).nullable().optional(),
  regime: z.string().trim().max(60).nullable().optional(),
  logradouro: z.string().trim().max(200).nullable().optional(),
  numero_end: z.string().trim().max(20).nullable().optional(),
  complemento: z.string().trim().max(100).nullable().optional(),
  bairro: z.string().trim().max(100).nullable().optional(),
  cidade: z.string().trim().max(100).nullable().optional(),
  uf: z
    .string()
    .trim()
    .length(2)
    .transform((v) => v.toUpperCase())
    .nullable()
    .optional(),
  cep: z
    .string()
    .transform((v) => v.replace(/\D/g, ""))
    .refine((v) => v === "" || /^\d{8}$/.test(v), "CEP tem 8 dígitos")
    .transform((v) => (v === "" ? null : v))
    .nullable()
    .optional(),
  tags: z.array(z.string()).optional(),
  source: z.string().min(1).default("manual"),
  source_metadata: z.record(z.string(), z.unknown()).optional(),
  consent: z.record(z.string(), z.unknown()).optional(),
});
export type ContactCreate = z.infer<typeof contactCreateSchema>;

export const contactPatchSchema = contactCreateSchema.partial().extend({
  source: z.string().min(1).optional(),
  /**
   * Crédito (ATT.txt Fase 1). Só no PATCH, nunca no create: limite é análise,
   * não captura — cliente novo nasce sem limite (NULL = não bloqueia).
   */
  limite_credito_cents: z.number().int().min(0).nullable().optional(),
  condicao_pagamento: z.string().trim().max(200).nullable().optional(),
  /**
   * Carteira de Clientes (0386). `carteira_status` é vocabulário fechado;
   * `proxima_acao_em` aceita instante ISO 8601 com fuso ou dia `AAAA-MM-DD`
   * (interpretado ao meio-dia de São Paulo para não cair no dia anterior em
   * UTC); `proxima_acao_nota` aceita nulo para limpar a anotação.
   */
  carteira_status: z.enum(["nao_contatado", "contatado", "pedir_retorno"]).optional(),
  proxima_acao_em: z
    .string()
    .trim()
    .refine(
      (v) => {
        if (/^\d{4}-\d{2}-\d{2}$/.test(v)) {
          const [ano, mes, dia] = v.split("-").map(Number);
          const data = new Date(Date.UTC(ano ?? 0, (mes ?? 0) - 1, dia ?? 0));
          return (
            data.getUTCFullYear() === ano &&
            data.getUTCMonth() === (mes ?? 0) - 1 &&
            data.getUTCDate() === dia
          );
        }
        return (
          /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,6})?)?(Z|[+-]\d{2}:\d{2})$/.test(v) &&
          !Number.isNaN(Date.parse(v))
        );
      },
      "Data da próxima ação inválida — use AAAA-MM-DD ou ISO 8601 com fuso",
    )
    .transform((v) => (/^\d{4}-\d{2}-\d{2}$/.test(v) ? `${v}T12:00:00-03:00` : v))
    .nullable()
    .optional(),
  proxima_acao_nota: z
    .string()
    .trim()
    .max(1000, "A nota da próxima ação aceita no máximo 1000 caracteres")
    .transform((v) => (v === "" ? null : v))
    .nullable()
    .optional(),
});
export type ContactPatch = z.infer<typeof contactPatchSchema>;

export const CONTACT_ORDER_BY = [
  "last_activity_at",
  "created_at",
  "display_name",
  "email",
  "phone_number",
  "carteira_status",
  "proxima_acao_em",
] as const;

export const contactListQuerySchema = z.object({
  search: z.string().optional(),
  tag: z.string().optional(),
  source: z.string().optional(),
  /**
   * Cidade do contato — LISTA de grafias cruas que resolvem para o mesmo
   * município do IBGE.
   *
   * O seletor devolve `{ rotulo: "Canoinhas/SC", variantes: ["CANOINHAS",
   * "Canoinhas", "canoinhas"] }` e a lista manda todas: o filtro vira
   * `IN (...)`. Sem migration e sem `unaccent`, é o que faz `UNIAO DA VITORIA`
   * casar com `União da Vitória`. Uma string única continua aceita (contrato
   * antigo) e é tratada como lista de um.
   */
  cidade: z
    .union([z.string().trim().min(1).max(120), z.array(z.string().trim().min(1).max(120)).max(200)])
    .optional(),
  uf: z
    .string()
    .trim()
    .length(2)
    .transform((v) => v.toUpperCase())
    .optional(),
  /**
   * Revisão de UF do widget "Pedidos por cidade": devolve só os contatos cuja
   * UF do cadastro é diferente da informada aqui (inclui os SEM UF).
   *
   * É filtro PRÓPRIO, não `?uf=` genérico: `?cidade=<variantes>&uf_divergente_de=PR`
   * abre exatamente os contatos de Imbituva cadastrados como SC, que é o link
   * da linha divergente. `uf=PR` sozinho mostraria os já corrigidos.
   */
  uf_divergente_de: z
    .string()
    .trim()
    .length(2)
    .transform((v) => v.toUpperCase())
    .optional(),
  /**
   * Grupo "Sem cidade/UF" da Carteira: contatos sem cidade ou sem UF
   * preenchida. `?sem_cidade=1` (ou `true`) liga o filtro.
   */
  sem_cidade: z
    .union([z.string(), z.boolean()])
    .optional()
    .transform((v) => v === true || v === "1" || v === "true"),
  /** Status rápido da Carteira de Clientes (0386). */
  carteira_status: z.enum(CARTEIRA_STATUS).optional(),
  /** Situação da próxima ação: vencida (antes de hoje), hoje ou sem agendamento. */
  proxima_acao: proximaAcaoFiltroSchema.optional(),
  /** Drill-down "Sem cidade": contatos sem município preenchido. */
  cursor: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  order_by: z.preprocess(
    (v) => (v === "proxima_acao" ? "proxima_acao_em" : v),
    z.enum(CONTACT_ORDER_BY).default("last_activity_at"),
  ),
  order_dir: z.enum(["asc", "desc"]).default("desc"),
});
export type ContactListQuery = z.output<typeof contactListQuerySchema>;
export type ContactListQueryParams = z.input<typeof contactListQuerySchema>;
export type ContactOrderBy = (typeof CONTACT_ORDER_BY)[number];

export const lgpdAnonymizeSchema = z.object({
  contact_id: z.string().uuid(),
  justification: z.string().min(10).max(1000),
});
export type LgpdAnonymizeInput = z.infer<typeof lgpdAnonymizeSchema>;

/** Teto de contatos por lote nas ações em massa (mesma régua de bulk-tag). */
export const CARTEIRA_BULK_MAX = 50;

/** POST /api/v1/contacts/carteira/bulk — status rápido em até 50 contatos. */
export const contactCarteiraBulkSchema = z.object({
  ids: z.array(z.string().uuid()).min(1).max(CARTEIRA_BULK_MAX),
  carteira_status: z.enum(["nao_contatado", "contatado", "pedir_retorno"]),
});
export type ContactCarteiraBulk = z.infer<typeof contactCarteiraBulkSchema>;
