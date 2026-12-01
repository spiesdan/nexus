import { z } from "zod";

import { FormaDePagamentoSchema, type FormaDePagamento } from "@/lib/comercial/pedido-fiscal";

/**
 * O CONTRATO DOS PEDIDOS COMERCIAIS — um só, lido pela tela E pela rota.
 *
 * Mesma doutrina de `lib/schemas/produtos.ts`: um schema por lado é como nasce
 * controle decorativo. Os dois lados importam daqui.
 */

/** O ciclo comercial. Vocabulário FECHADO (CHECK no banco). */
export const STATUS_DO_PEDIDO = [
  "rascunho",
  "em_analise",
  "aprovado",
  "faturado",
  // Venda concluída no ERP, ainda sem nota e ainda no depósito. É o que a
  // Expedição precisa enxergar; `faturado` fica reservado a quem tem NF-e.
  "concluido",
  "expedido",
  "entregue",
  "cancelado",
] as const;
export type StatusDoPedido = (typeof STATUS_DO_PEDIDO)[number];

/**
 * A origem do pedido — o badge da tela. Vocabulário ABERTO (sem CHECK no
 * banco, mesma doutrina da origem do produto na 0204). Estes quatro são os
 * conhecidos; desconhecido cai no badge neutro, nunca em 422.
 */
export const ORIGENS_DO_PEDIDO = ["ia", "vendedor", "whatsapp", "b2b"] as const;
export type OrigemDoPedido = (typeof ORIGENS_DO_PEDIDO)[number];

/** Rótulo e cor do badge por origem conhecida. */
export const BADGE_DA_ORIGEM: Record<string, { rotulo: string; classe: string }> = {
  ia: {
    rotulo: "IA",
    classe: "bg-violet-100 text-violet-800 dark:bg-violet-950 dark:text-violet-200",
  },
  vendedor: {
    rotulo: "Vendedor",
    classe: "bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-200",
  },
  whatsapp: {
    rotulo: "WhatsApp",
    classe: "bg-green-100 text-green-800 dark:bg-green-950 dark:text-green-200",
  },
  b2b: {
    rotulo: "B2B",
    classe: "bg-orange-100 text-orange-800 dark:bg-orange-950 dark:text-orange-200",
  },
};

export function badgeDaOrigem(origem: string): { rotulo: string; classe: string } {
  return (
    BADGE_DA_ORIGEM[origem] ?? {
      rotulo: origem,
      classe: "bg-muted text-muted-foreground",
    }
  );
}

/** Rótulo do status para a tela. */
export const ROTULO_DO_STATUS: Record<StatusDoPedido, string> = {
  // Vocabulário do Mercos (pedido do dono, 17/11/2026): o pedido nasce em
  // **orçamento** e só depois é aprovado/concluído. O rótulo era "Rascunho"
  // aqui e "Em orçamento" na lista — duas palavras para o mesmo estado.
  rascunho: "Em orçamento",
  em_analise: "Em análise",
  aprovado: "Aprovado",
  faturado: "Faturado",
  concluido: "Concluído",
  expedido: "Expedido",
  entregue: "Entregue",
  cancelado: "Cancelado",
};

const itemCreateSchema = z.object({
  product_id: z.string().uuid().nullable().optional(),
  quantidade: z.number().int().min(1, "quantidade precisa ser ao menos 1"),
  preco_unit_cents: z.number().int().min(0, "preço não pode ser negativo"),
  desconto_pct: z.number().min(0).max(100).default(0),
});

export const MODALIDADES_FRETE = ["retirada", "propria", "terceirizada"] as const;

export const pedidoCreateSchema = z.object({
  contact_id: z.string().uuid().nullable().optional(),
  cliente_nome: z.string().trim().min(2, "nome do cliente precisa de ao menos 2 letras").max(200),
  cliente_documento: z.string().trim().max(30).optional(),
  vendedor_user_id: z.string().uuid().nullable().optional(),
  status: z.enum(STATUS_DO_PEDIDO).default("rascunho"),
  origem: z.string().trim().max(30).default("vendedor"),
  moeda: z.string().trim().length(3).toUpperCase().default("BRL"),
  desconto_cents: z.number().int().min(0).default(0),
  /** Desconto geral em % (0222): soma com o em R$. NULL = sem. */
  desconto_pct: z.number().min(0).max(100).nullable().optional(),
  /** Tabela aplicada: o servidor recalcula o preço (0221/0210). */
  price_table_id: z.string().uuid().nullable().optional(),
  frete_cents: z.number().int().min(0).default(0),
  condicao_pagamento: z.string().trim().max(200).optional(),
  /**
   * 0370: o vínculo com uma condição cadastrada pela organização. Opcional —
   * pedido antigo (sem vínculo) continua lendo o texto livre acima.
   */
  condicao_id: z.string().uuid().nullable().optional(),
  /**
   * Este pedido é COM NOTA FISCAL (0261).
   *
   * Campo próprio, e não mais só `observacoes`: o texto livre era a única
   * fonte, e é exatamente a fonte que o pedido original manda eliminar. A
   * rotina do Meu Dia lê ESTE campo, e continua lendo o texto para os pedidos
   * marcados antes de ele existir.
   */
  exige_nf: z.boolean().optional(),
  /**
   * O prazo que o sistema entende (0261). `null` = prazo livre, que é o
   * default de tudo que já existe. Aceita `a_vista` para simetria com a tela,
   * embora à vista não tenha prazo a calcular.
   */
  forma_pagamento: FormaDePagamentoSchema,
  observacoes: z.string().trim().max(2000).optional(),
  /**
   * 0305: as **Informações Fiscais** do pedido — o texto que a emissão grava
   * como `informacoes_complementares` (infCpl) da NF-e. É o campo da tela de
   * detalhes do pedido que o operador usa para colocar a ordem de compra etc.
   * Vence o `observacoes` legado na emissão; ausência = fallback para o legado.
   */
  informacoes_fiscais: z.string().trim().max(2000).optional(),
  /** Interna (equipe); nunca imprime. */
  obs_interna: z.string().trim().max(2000).optional(),
  /** Onde este pedido desce (0212). Por pedido, não por cliente. */
  endereco_entrega: z.string().trim().max(500).optional(),
  transportadora_nome: z.string().trim().max(120).optional(),
  /** Rastreio que a transportadora devolve depois da coleta (0276). */
  rastreamento: z.string().trim().max(120).optional(),
  /** Quem fez o pedido do lado do comprador (0276). */
  contato_no_cliente: z.string().trim().max(120).optional(),
  modalidade_frete: z.enum(MODALIDADES_FRETE).default("retirada"),
  previsao_entrega: z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "data YYYY-MM-DD")
    .nullable()
    .optional(),
  /**
   * Override de PREÇO (negociado à mão) quando há tabela aplicada. Só vale
   * para `manager` para cima, e é um flag SEPARADO dos outros: mudar o preço
   * não pode, de carona, ignorar estoque ou crédito.
   */
  ignorar_preco: z.boolean().default(false),
  /**
   * Override de estoque insuficiente. Só vale para `manager` para cima — a
   * rota recusa com 422 se um papel menor mandar `true`. Falha fechada: pedir
   * o que não pode não passa em silêncio.
   */
  ignorar_estoque: z.boolean().default(false),
  /**
   * Override de crédito. Mesmo molde do estoque: só vale para `manager` para
   * cima, e a rota cobra com o gate canônico — nunca comparação de rank.
   */
  ignorar_credito: z.boolean().default(false),
  /**
   * POR QUE o gerente está ignorando (decisão 3, 20/11/2026).
   *
   * Override sem motivo é poder invisível com outro nome: a auditoria
   * registraria "alguém passou por cima", sem dizer por quê. Obrigatório
   * quando `ignorar_estoque` ou `ignorar_credito` vier `true` (a rota cobra,
   * com 422 de campo). O `ignorar_preco` tem fluxo próprio desde a E.3.
   */
  motivo_override: z.string().trim().max(500).optional(),
  /**
   * Chave de idempotência da sincronização offline (0263).
   *
   * UUID gerado no dispositivo que capturou o pedido. Retry com a mesma chave
   * devolve o pedido existente (`ja_existia: true`) em vez de criar outro.
   * Opcional: sem ela, o POST se comporta como antes.
   *
   * `z.string().uuid()` e não texto livre: uma chave malformada repetida por
   * engano colidiria com outro pedido — e o formato válido é o que torna a
   * colisão acidental impraticável.
   */
  chave_sincronizacao: z.string().uuid().nullable().optional(),
  itens: z.array(itemCreateSchema).min(1, "o pedido precisa de ao menos 1 item").max(200),
});

/** PATCH muda status, vendedor, cliente, condição, observações, endereço, entrega — nunca itens nem totais. */
export const pedidoPatchSchema = z.object({
  status: z.enum(STATUS_DO_PEDIDO).optional(),
  vendedor_user_id: z.string().uuid().nullable().optional(),
  /** Troca o cliente: a rota regrava o snapshot (nome/documento) junto. */
  contact_id: z.string().uuid().nullable().optional(),
  condicao_pagamento: z.string().trim().max(200).nullable().optional(),
  /** 0370: troca/remove o vínculo; condição inativa só permanece se já era a do pedido. */
  condicao_id: z.string().uuid().nullable().optional(),
  /** Marcar/desmarcar NF depois de criado (0261). */
  exige_nf: z.boolean().optional(),
  /** Trocar o prazo estruturado (0261). */
  forma_pagamento: FormaDePagamentoSchema.optional(),
  observacoes: z.string().trim().max(2000).nullable().optional(),
  /** 0305: as Informações Fiscais do pedido — a fonte do infCpl da NF-e. */
  informacoes_fiscais: z.string().trim().max(2000).nullable().optional(),
  obs_interna: z.string().trim().max(2000).nullable().optional(),
  endereco_entrega: z.string().trim().max(500).nullable().optional(),
  transportadora_nome: z.string().trim().max(120).nullable().optional(),
  /** 0276: anotação operacional — dá para limpar (null), não para calcular. */
  rastreamento: z.string().trim().max(120).nullable().optional(),
  contato_no_cliente: z.string().trim().max(120).nullable().optional(),
  modalidade_frete: z.enum(MODALIDADES_FRETE).optional(),
  previsao_entrega: z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "data YYYY-MM-DD")
    .nullable()
    .optional(),
});

export type PedidoCreate = z.infer<typeof pedidoCreateSchema>;
export type PedidoPatch = z.infer<typeof pedidoPatchSchema>;
export type ItemCreate = z.infer<typeof itemCreateSchema>;

/**
 * Subtotal do item em centavos: qtd × preço × (1 − desconto%).
 * `Math.round` e não truncamento: truncar R$ 0,005 por item some centavos no
 * pedido inteiro sem ninguém ver.
 */
export function subtotalDoItem(
  quantidade: number,
  precoUnitCents: number,
  descontoPct: number,
): number {
  return Math.round(quantidade * precoUnitCents * (1 - descontoPct / 100));
}

export interface PedidoComercial {
  id: string;
  numero: number;
  /** 0344: número do ERP. Opcional até a migration do G entrar na main. */
  numero_mercos?: number | null;
  contact_id: string | null;
  cliente_nome: string;
  cliente_documento: string | null;
  /** Quem apertou "criar" (NULL em linha importada/da IA). */
  created_by: string | null;
  vendedor_user_id: string | null;
  /** Nome do emissor no canal de origem (Mercos), mesmo sem usuário no CRM. */
  vendedor_nome?: string | null;
  /**
   * Nome de `created_by` (ou do vendedor, quando o criador é desconhecido),
   * anexado pela rota/lista — `lib/comercial/emitente.ts`. Ausente quando não
   * há service role: a tela cai no badge de origem, nunca no UUID.
   */
  emitente_nome?: string | null;
  status: StatusDoPedido;
  origem: string;
  moeda: string;
  subtotal_cents: number;
  desconto_cents: number;
  desconto_pct: number | null;
  frete_cents: number;
  total_cents: number;
  condicao_pagamento: string | null;
  /** 0370: condição cadastrada pela organização; `null` = só o texto legado. */
  condicao_id?: string | null;
  /** 0261: o pedido declara que é COM NF. */
  exige_nf: boolean;
  /** 0261: o prazo estruturado. `null` = prazo livre. */
  forma_pagamento: FormaDePagamento | null;
  price_table_id: string | null;
  /**
   * 0305: as **Informações Fiscais** do pedido — o texto que a emissão grava
   * como `informacoes_complementares` (infCpl) da NF-e. Vence o `observacoes`
   * legado; `null` = usar o legado.
   */
  informacoes_fiscais: string | null;
  observacoes: string | null;
  obs_interna: string | null;
  /**
   * 0298: as **Informações Adicionais** do pedido no Mercos, como vieram do
   * ERP. Só leitura — o campo editável do CRM é `observacoes`. É onde o
   * vendedor escreve "Pago e ja entregue" quando entrega na mão.
   */
  mercos_observacoes?: string | null;
  endereco_entrega: string | null;
  transportadora_nome: string | null;
  /** 0276: código de rastreio da transportadora. */
  rastreamento: string | null;
  /** 0276: quem pediu do lado do comprador. */
  contato_no_cliente: string | null;
  modalidade_frete: string;
  previsao_entrega: string | null;
  parcelas: Parcela[];
  /**
   * 0297: quando a revisão do Mercos conferiu os dados deste pedido.
   * `null` = nunca revisado depois de importado.
   */
  mercos_sincronizado_em?: string | null;
  /**
   * 0297: a última mudança que o Mercos aplicou. `null` = a última revisão
   * não achou diferença. É o que a ficha mostra como "mudou no Mercos".
   */
  mercos_ultima_mudanca?: MudancaDoMercos | null;
  created_at: string;
  updated_at: string;
}

/** 0297: uma diferença que a revisão do Mercos encontrou (e aplicou). */
export interface MudancaDoMercos {
  em: string;
  campos: {
    campo: string;
    /** Valor anterior; número quando o campo é contagem (itens). */
    de: string | number | null;
    para: string | number | null;
  }[];
}

export interface Parcela {
  n: number;
  valor_cents: number;
  vencimento: string;
}

/** As colunas que a lista e a rota leem — uma lista, não duas. */
export const COLUNAS_DO_PEDIDO =
  "id, numero, numero_mercos, contact_id, cliente_nome, cliente_documento, created_by, vendedor_user_id, " +
  "vendedor_nome, " +
  "status, origem, moeda, subtotal_cents, desconto_cents, desconto_pct, frete_cents, total_cents, " +
  "condicao_pagamento, condicao_id, exige_nf, forma_pagamento, price_table_id, informacoes_fiscais, observacoes, obs_interna, endereco_entrega, transportadora_nome, " +
  "rastreamento, contato_no_cliente, " +
  "modalidade_frete, previsao_entrega, parcelas, created_at, updated_at, " +
  "mercos_sincronizado_em, mercos_ultima_mudanca, mercos_observacoes";

/**
 * Parcelas a partir da condição ("30/60/90", "28 dias", "à vista"...).
 * Padrão reconhecido vira linhas com vencimento; resto vira [] (à vista
 * implícito) — nunca adivinha dia de "combinar depois".
 */
export function calcularParcelas(
  totalCents: number,
  condicao: string | null | undefined,
): Parcela[] {
  if (!condicao) return [];
  const nums = [...condicao.matchAll(/(\d+)\s*(?:dias?)?/gi)].map((m) => Number(m[1]));
  const prazos = nums.filter((n) => n >= 0 && n <= 720);
  if (prazos.length <= 1) return [];
  const base = Math.floor(totalCents / prazos.length);
  const hoje = new Date();
  return prazos.map((dias, i) => {
    const venc = new Date(hoje.getTime() + dias * 86400000);
    const ultimo = i === prazos.length - 1;
    return {
      n: i + 1,
      valor_cents: ultimo ? totalCents - base * (prazos.length - 1) : base,
      vencimento: venc.toISOString().slice(0, 10),
    };
  });
}

/** Edição de itens do rascunho: adicionar, remover, ajustar. */
export const itensPatchSchema = z.object({
  adicionar: z.array(itemCreateSchema).max(200).default([]),
  remover: z.array(z.string().uuid()).max(200).default([]),
  ajustar: z
    .array(
      z.object({
        id: z.string().uuid(),
        quantidade: z.number().int().min(1).max(100000).optional(),
        preco_unit_cents: z.number().int().min(0).optional(),
        desconto_pct: z.number().min(0).max(100).optional(),
      }),
    )
    .max(200)
    .default([]),
});

export type ItensPatch = z.infer<typeof itensPatchSchema>;

export interface ItemDoPedido {
  id: string;
  product_id: string | null;
  produto_codigo: string;
  produto_nome: string;
  quantidade: number;
  preco_unit_cents: number;
  desconto_pct: number;
  subtotal_cents: number;
  posicao: number;
}

export const COLUNAS_DO_ITEM =
  "id, product_id, produto_codigo, produto_nome, quantidade, preco_unit_cents, " +
  "desconto_pct, subtotal_cents, posicao";
