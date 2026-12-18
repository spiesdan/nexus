import { z } from "zod";

import { FORMAS_DE_PAGAMENTO, MODALIDADES_DE_FRETE } from "./fiscal";

/**
 * O RASCUNHO DA NF-E DE VENDA AVULSA — envelope PARCIAL e ESTRITO.
 *
 * O rascunho é um snapshot do formulário avulsa de `EmitirNota.tsx`: o estado
 * `avulsa` (contato/nome/documento, frete, itens) e o estado `extras`
 * (`ExtrasDoFormulario`, 25 campos) mais o frete (26º). Todos os campos são
 * opcionais porque o operador pode salvar no meio do preenchimento; a
 * validação fiscal forte continua na emissão (`avulsaSchema` /
 * `extrasFiscaisSchema` / `notaCreateSchema`), não aqui.
 *
 * O que ESTE schema recusa: chave desconhecida em qualquer nível (`.strict()`
 * de verdade, não o `z.object` que remove), tipo errado, número fora da faixa
 * ou formato inválido, item acima do teto e payload acima do teto técnico de
 * bytes. Os campos numéricos continuam STRING, como no estado controlado do
 * formulário (`type="number"` com `value` string) — o round-trip do rascunho
 * não converte nem perde o que o operador digitou.
 */

/** Teto técnico do payload (mesmo número do CHECK da migration 0390). */
export const PAYLOAD_MAX_BYTES = 262_144;
/** Cap de itens do rascunho: o mesmo da venda avulsa na emissão (50). */
export const ITENS_MAX = 50;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function texto(max: number) {
  return z.string().trim().max(max, `Texto: máximo ${max} caracteres`);
}

/** String numérica inteira, como o formulário guarda; vazia é rascunho em branco. */
function inteiroTexto(min: number, max: number) {
  return z
    .string()
    .trim()
    .max(20, "Número: máximo 20 caracteres")
    .refine(
      (v) => {
        if (v === "") return true;
        if (!/^\d+$/.test(v)) return false;
        const n = Number(v);
        return Number.isSafeInteger(n) && n >= min && n <= max;
      },
      `Informe um número inteiro entre ${min} e ${max}`,
    );
}

/** String numérica decimal (até 2 casas no uso real), como o formulário guarda. */
function decimalTexto(min: number, max: number) {
  return z
    .string()
    .trim()
    .max(20, "Número: máximo 20 caracteres")
    .refine(
      (v) => {
        if (v === "") return true;
        if (!/^\d+(?:\.\d+)?$/.test(v)) return false;
        const n = Number(v);
        return Number.isFinite(n) && n >= min && n <= max;
      },
      `Informe um número entre ${min} e ${max}`,
    );
}

function idOpcional() {
  return z
    .string()
    .trim()
    .max(36, "Identificador: máximo 36 caracteres")
    .refine((v) => v === "" || UUID.test(v), "Identificador inválido")
    .nullable()
    .optional();
}

function vocabulario<T extends readonly [string, ...string[]]>(valores: T) {
  return z
    .string()
    .trim()
    .max(2, "Código: máximo 2 caracteres")
    .refine(
      (v) => v === "" || (valores as readonly string[]).includes(v),
      "Código fora do vocabulário aceito",
    );
}

const clienteSchema = z
  .object({
    /** `avulsa.contato_id`: "" quando é venda avulsa sem contato do CRM. */
    contato_id: idOpcional(),
    /** `avulsa.cliente_nome` — teto do CRM/avulsaSchema é 200. */
    nome: texto(200).optional(),
    /** `avulsa.cliente_documento` — o input aceita até 14 caracteres. */
    documento: texto(14).optional(),
  })
  .strict();

const destinatarioSchema = z
  .object({
    /** `extras.destinatarioNome` (input maxLength=60). */
    nome: texto(60).optional(),
    /** `extras.destinatarioDocumento` (input maxLength=14). */
    documento: texto(14).optional(),
    /** `extras.destinatarioIe` (input maxLength=20). */
    ie: texto(20).optional(),
  })
  .strict();

const entregaSchema = z
  .object({
    /** `extras.entregaLogradouro` (input maxLength=60). */
    logradouro: texto(60).optional(),
    /** `extras.entregaNumero` (input maxLength=60). */
    numero: texto(60).optional(),
    /** `extras.entregaComplemento` (input maxLength=60). */
    complemento: texto(60).optional(),
    /** `extras.entregaBairro` (input maxLength=60). */
    bairro: texto(60).optional(),
    /** `extras.entregaMunicipio` (input maxLength=60). */
    municipio: texto(60).optional(),
    /** `extras.entregaCodigoMunicipio` (input maxLength=7). */
    codigo_municipio: texto(7).optional(),
    /** `extras.entregaUf` (input maxLength=2). */
    uf: texto(2).optional(),
    /** `extras.entregaCep` (input maxLength=9, com ou sem hífen). */
    cep: texto(9).optional(),
  })
  .strict();

const itemSchema = z
  .object({
    /** `ItemDaVendaAvulsa.product_id` — uuid do catálogo quando veio do seletor. */
    product_id: idOpcional(),
    /** `ItemDaVendaAvulsa.codigo` — cópia do código do catálogo. */
    codigo: texto(60).optional(),
    /** `ItemDaVendaAvulsa.descricao` — teto do item avulsa na emissão é 120. */
    descricao: texto(120).optional(),
    /** `ItemDaVendaAvulsa.quantidade` — string do input (1..999999 na emissão). */
    quantidade: inteiroTexto(1, 999_999).optional(),
    /** `ItemDaVendaAvulsa.preco_cents` — string em reais do input (0..R$ 20 mi); emissão converte para centavos. */
    preco_cents: decimalTexto(0, 20_000_000).optional(),
    /** `ItemDaVendaAvulsa.desconto_pct` — string do input (0..100). */
    desconto_pct: decimalTexto(0, 100).optional(),
    /** `ItemDaVendaAvulsa.ncm` — vem do catálogo; teto de 8 dígitos na emissão. */
    ncm: texto(8).optional(),
    /** `ItemDaVendaAvulsa.unidade` — teto de 6 na emissão. */
    unidade: texto(6).optional(),
  })
  .strict();

const transporteSchema = z
  .object({
    /** `extras.modalidade`. */
    modalidade: vocabulario(MODALIDADES_DE_FRETE).optional(),
    /** `extras.transportadorNome`. */
    transportador_nome: texto(60).optional(),
    /** `extras.transportadorDocumento`. */
    transportador_documento: texto(14).optional(),
    /** `extras.volumesQuantidade`. */
    volumes_quantidade: inteiroTexto(1, 999_999).optional(),
    /** `extras.volumesEspecie` (input maxLength=60). */
    volumes_especie: texto(60).optional(),
    /** `extras.pesoLiquido` — kg. */
    peso_liquido: decimalTexto(0, 999_999).optional(),
    /** `extras.pesoBruto` — kg. */
    peso_bruto: decimalTexto(0, 999_999).optional(),
  })
  .strict();

const pagamentoSchema = z
  .object({
    /** `extras.formaPagamento`. */
    forma_pagamento: vocabulario(FORMAS_DE_PAGAMENTO).optional(),
    /** `extras.descricaoPagamento` (input maxLength=60). */
    descricao_pagamento: texto(60).optional(),
    /** `extras.parcelas`. */
    parcelas: inteiroTexto(1, 120).optional(),
    /** `extras.primeiroVencimento`. */
    primeiro_vencimento: z
      .string()
      .trim()
      .max(10, "Data: máximo 10 caracteres")
      .refine(
        (v) => v === "" || /^\d{4}-\d{2}-\d{2}$/.test(v),
        "Vencimento no formato AAAA-MM-DD",
      )
      .optional(),
    /** `extras.diasEntre`. */
    dias_entre: inteiroTexto(0, 365).optional(),
  })
  .strict();

const dadosAdicionaisSchema = z
  .object({
    /** `extras.informacoesComplementares` (input maxLength=5000). */
    informacoes_complementares: texto(5000).optional(),
    /** `extras.informacoesFisco` (input maxLength=2000). */
    informacoes_fisco: texto(2000).optional(),
  })
  .strict();

const extrasSchema = z
  .object({
    /** `avulsa.frete_cents` (string do input; inteiro >= 0). */
    frete_cents: inteiroTexto(0, 999_999_999_999).optional(),
    transporte: transporteSchema.optional(),
    pagamento: pagamentoSchema.optional(),
    dados_adicionais: dadosAdicionaisSchema.optional(),
  })
  .strict();

const payloadBaseSchema = z
  .object({
    cliente: clienteSchema.optional(),
    destinatario: destinatarioSchema.optional(),
    entrega: entregaSchema.optional(),
    itens: z
      .array(itemSchema)
      .max(ITENS_MAX, `Itens: máximo ${ITENS_MAX}`)
      .optional(),
    extras: extrasSchema.optional(),
  })
  .strict();

/**
 * O envelope do rascunho. O teto de bytes é medido no JSON UTF-8 do payload
 * já parseado (mesmo texto que o Postgres mede em `octet_length(payload::text)`),
 * e repete o CHECK da migration 0390 como defesa em profundidade.
 */
export const fiscalInvoiceDraftPayloadSchema = payloadBaseSchema.refine(
  (v) => new TextEncoder().encode(JSON.stringify(v)).length <= PAYLOAD_MAX_BYTES,
  { message: `Rascunho grande demais: máximo ${PAYLOAD_MAX_BYTES} bytes`, path: [] },
);

export type FiscalInvoiceDraftPayload = z.infer<typeof payloadBaseSchema>;

/** POST /api/v1/fiscal-invoice-drafts — corpo estrito `{ payload }`. */
export const criarFiscalInvoiceDraftSchema = z
  .object({ payload: fiscalInvoiceDraftPayloadSchema })
  .strict();

/** PATCH /api/v1/fiscal-invoice-drafts/[id] — corpo estrito `{ version, payload }`. */
export const atualizarFiscalInvoiceDraftSchema = z
  .object({
    version: z.number().int("Versão inválida").min(1, "Versão inválida"),
    payload: fiscalInvoiceDraftPayloadSchema,
  })
  .strict();
