/**
 * Contrato lógico P4.1 — 7 complementos Nexus na tela do console tematizado
 * (AD-P4.1-02..08; AD-P4.1-01 "Checagem Google" REVOGADO em 31/12/2026).
 *
 * Fonte de verdade de tipos/envelopes compartilhados entre o BFF (Nexus) e a
 * zona/console: a UI só renderiza o que o BFF devolver; nenhuma regra é
 * recalculada no cliente. Operações Google são server-side (chave do dono só
 * em env/Vault, nunca no bundle/DOM/log/URL) com fallback OSM/OpenFreeMap e
 * sem gate/checagem Google na publicação.
 *
 * Versão: `CONTRATO_P4_1_VERSAO`. Mudança de forma = subir a versão.
 */
import { z } from "zod";

export const CONTRATO_P4_1_VERSAO = "p4.1.2" as const;

/** Toda resposta do console/BFF P4.1 é `Cache-Control: no-store`. */
export const CACHE_CONTROL_P4_1 = "no-store" as const;

/** D-01/R-02: teto de seleção explícita de pedidos para uma carga. */
export const LIMITE_SELECAO_PEDIDOS = 200 as const;

/**
 * Variável de ambiente da chave Google Maps Platform do dono, EXCLUSIVA do
 * servidor/BFF/zona. Nunca vai ao bundle/DOM/localStorage/log/URL e nunca é
 * reutilizada de `GOOGLE_MAPS_API_KEY` (Prospecção) nem das chaves browser.
 */
export const CHAVE_GOOGLE_SERVIDOR_ENV = "EXPEDICAO_GOOGLE_MAPS_SERVER_KEY" as const;

// -----------------------------------------------------------------------------
// Papéis e erros
// -----------------------------------------------------------------------------

export const papelConsoleSchema = z.enum(["viewer", "agent", "manager"]);
export type PapelConsole = z.infer<typeof papelConsoleSchema>;

export const ACAO_P4_1 = [
  "ler",
  "separar",
  "reconferir",
  "publicar",
  "gravar_fechamento",
  "conciliar",
  "gerar_pdf",
] as const;
export type AcaoP4_1 = (typeof ACAO_P4_1)[number];
export const acaoP4_1Schema = z.enum(ACAO_P4_1);

/**
 * Papel mínimo por ação (R-18): viewer lê; agent opera (separar/reconferir/
 * publicar); manager grava fechamento, concilia e gera PDFs. O servidor decide
 * (fail-closed) — a UI só esconde/desabilita o que o papel não pode.
 */
export const PAPEL_MINIMO_POR_ACAO: Readonly<Record<AcaoP4_1, PapelConsole>> = {
  ler: "viewer",
  separar: "agent",
  reconferir: "agent",
  publicar: "agent",
  gravar_fechamento: "manager",
  conciliar: "manager",
  gerar_pdf: "manager",
};

const ORDEM_PAPEL: Readonly<Record<PapelConsole, number>> = {
  viewer: 0,
  agent: 1,
  manager: 2,
};

export function papelPermitido(papel: PapelConsole, acao: AcaoP4_1): boolean {
  return ORDEM_PAPEL[papel] >= ORDEM_PAPEL[PAPEL_MINIMO_POR_ACAO[acao]];
}

export const codigoErroP4_1Schema = z.enum([
  "forbidden_role",
  "not_found",
  "state_conflict",
  "validation_failed",
  "gate_publicacao",
]);
export type CodigoErroP4_1 = z.infer<typeof codigoErroP4_1Schema>;

/** Código canônico por status HTTP do contrato P4.1 (404 uniforme por org). */
export const ERRO_POR_STATUS_P4_1 = {
  403: "forbidden_role",
  404: "not_found",
  409: "state_conflict",
  422: "validation_failed",
} as const;

const CODIGOS_POR_STATUS: Readonly<Record<403 | 404 | 409 | 422, readonly CodigoErroP4_1[]>> = {
  403: ["forbidden_role"],
  404: ["not_found"],
  409: ["state_conflict"],
  422: ["validation_failed", "gate_publicacao"],
};

export const erroP4_1Schema = z
  .object({
    status: z.union([z.literal(403), z.literal(404), z.literal(409), z.literal(422)]),
    code: codigoErroP4_1Schema,
    message: z.string().min(1),
    details: z.record(z.string(), z.unknown()).optional(),
  })
  .refine((v) => CODIGOS_POR_STATUS[v.status].includes(v.code), {
    message: "code não corresponde ao status HTTP do contrato P4.1",
  });
export type ErroP4_1 = z.infer<typeof erroP4_1Schema>;

// -----------------------------------------------------------------------------
// AD-P4.1-02 — Seleção explícita / limite 200
// -----------------------------------------------------------------------------

export const selecaoPedidosSchema = z
  .object({
    selecionados: z.number().int().nonnegative(),
    limite: z.literal(LIMITE_SELECAO_PEDIDOS),
  })
  .refine((v) => v.selecionados <= v.limite, {
    message: "selecionados não pode exceder o limite de 200 pedidos",
  });
export type SelecaoPedidos = z.infer<typeof selecaoPedidosSchema>;

// -----------------------------------------------------------------------------
// AD-P4.1-03 — Separação / conferência de doca
// -----------------------------------------------------------------------------

export const statusSeparacaoSchema = z.enum(["separado", "a_separar"]);
export type StatusSeparacao = z.infer<typeof statusSeparacaoSchema>;

export const itemSeparacaoSchema = z.object({
  order_id: z.string().min(1),
  numero: z.string().min(1),
  status: statusSeparacaoSchema,
  reconferir: z.boolean(),
  motivo: z.string().nullable(),
  total_cents: z.number().int().nullable(),
});
export type ItemSeparacao = z.infer<typeof itemSeparacaoSchema>;

export const painelSeparacaoSchema = z.object({
  total: z.number().int().nonnegative(),
  conferidos: z.number().int().nonnegative(),
  a_separar: z.number().int().nonnegative(),
  itens: z.array(itemSeparacaoSchema),
});
export type PainelSeparacao = z.infer<typeof painelSeparacaoSchema>;

/**
 * Pendências do gate de publicação: equipe, separação, versão/CAS e
 * seleção/limite 200. NÃO existe (nem pode voltar a existir) regra de
 * "checagem Google"/gate 422 de Google check (decisão do dono 31/12/2026).
 */
export const regraGatePublicacaoSchema = z.enum([
  "equipe",
  "separacao",
  "versao",
  "selecao_limite",
]);
export type RegraGatePublicacao = z.infer<typeof regraGatePublicacaoSchema>;

export const pendenciaGateP4_1Schema = z.object({
  regra: regraGatePublicacaoSchema,
  recurso: z.string().min(1),
  motivo: z.string().min(1),
  como_resolver: z.string().min(1),
});
export type PendenciaGateP4_1 = z.infer<typeof pendenciaGateP4_1Schema>;

export const gatePublicacaoP4_1Schema = z.object({
  liberado: z.boolean(),
  pendencias: z.array(pendenciaGateP4_1Schema),
});
export type GatePublicacaoP4_1 = z.infer<typeof gatePublicacaoP4_1Schema>;

// -----------------------------------------------------------------------------
// AD-P4.1-04 — Aviso WhatsApp da primeira publicação
// -----------------------------------------------------------------------------

export const estadoAvisoWhatsappSchema = z.enum(["na_fila", "enviado", "falhou"]);
export type EstadoAvisoWhatsapp = z.infer<typeof estadoAvisoWhatsappSchema>;

export const avisoWhatsappSchema = z.object({
  /**
   * Decisão do servidor: `true` enquanto a carga ainda não foi publicada (a
   * próxima publicação é a primeira); depois de publicada fica `false` em
   * `publicacao` e `aviso_whatsapp` (sem contradição).
   */
  primeira_publicacao: z.boolean(),
  estado: estadoAvisoWhatsappSchema,
  motivo: z.string().nullable(),
});
export type AvisoWhatsapp = z.infer<typeof avisoWhatsappSchema>;

// -----------------------------------------------------------------------------
// AD-P4.1-05 — Endereço, CNEFE, "é aqui" e mapa (Google server-side/fallback)
// -----------------------------------------------------------------------------

export const fonteEnderecoSchema = z.enum([
  "google_maps",
  "cnefe",
  "receita",
  "openstreetmap",
  "openfreemap",
]);
export type FonteEndereco = z.infer<typeof fonteEnderecoSchema>;

export const precisaoEnderecoSchema = z.enum([
  "porta",
  "pino_rua",
  "pino_bairro",
  "pino_cidade",
  "pino_aproximado",
  "pino_confirmado",
]);
export type PrecisaoEndereco = z.infer<typeof precisaoEnderecoSchema>;

export const provedorMapaP4_1Schema = z.enum(["google", "osm", "openfreemap"]);
export type ProvedorMapaP4_1 = z.infer<typeof provedorMapaP4_1Schema>;

/**
 * Mapa/geocodificação exibidos no console: o BFF/zona fala com o provedor; a
 * chave Google nunca vai ao cliente. Sem chave/falha = fallback OSM/OpenFreeMap
 * (degradado=true) com atribuição visível — o mapa nunca fica branco.
 * `mapa_url` é same-origin (`/...`) servido pelo BFF (Opção A da régua).
 */
export const mapaP4_1Schema = z.object({
  provedor: provedorMapaP4_1Schema,
  degradado: z.boolean(),
  motivo_degradacao: z.string().nullable(),
  atribuicao: z.string().min(1),
  mapa_url: z
    .string()
    .startsWith("/")
    .refine((v) => !v.startsWith("//"), "mapa_url deve ser relativo same-origin")
    // O1: barra invertida / caractere de controle é normalizado pelo browser
    // (`/\evil.example` → `https://evil.example`) e derrotaria o same-origin.
    .refine((v) => !/[\\\u0000-\u001f]/.test(v), "mapa_url contém caractere proibido")
    .nullable(),
});
export type MapaP4_1 = z.infer<typeof mapaP4_1Schema>;

export const recuperacaoEnderecoSchema = z.object({
  fonte: z.string().min(1),
  confianca: z.number().min(0).max(1),
});
export type RecuperacaoEndereco = z.infer<typeof recuperacaoEnderecoSchema>;

export const enderecoP4_1Schema = z.object({
  endereco: z.string().min(1),
  latitude: z.number().min(-90).max(90).nullable(),
  longitude: z.number().min(-180).max(180).nullable(),
  fonte: fonteEnderecoSchema,
  precisao: precisaoEnderecoSchema,
  mapa: mapaP4_1Schema,
  entrada_confirmada_em: z.string().datetime({ offset: true }).nullable(),
  entrada_confirmada_por: z.string().nullable(),
  recuperacao: recuperacaoEnderecoSchema.nullable(),
});
export type EnderecoP4_1 = z.infer<typeof enderecoP4_1Schema>;

/**
 * Operações Google exercidas SOMENTE pelo BFF/zona (nunca pelo console).
 * A configuração abaixo é metadado de contrato — não contém nem aceita chave.
 */
export const operacaoGoogleP4_1Schema = z.enum(["geocoding", "places", "distancia", "mapa"]);
export type OperacaoGoogleP4_1 = z.infer<typeof operacaoGoogleP4_1Schema>;

export const CONFIG_GOOGLE_P4_1 = {
  chaveEnv: CHAVE_GOOGLE_SERVIDOR_ENV,
  chaveNoCliente: false,
  opcoesDeMapa: ["A", "C"] as const,
  fallbackSemChave: ["osm", "openfreemap"] as const,
  semGateDePublicacao: true,
} as const;

export const resultadoGoogleP4_1Schema = z.object({
  operacao: operacaoGoogleP4_1Schema,
  provedor: provedorMapaP4_1Schema,
  degradado: z.boolean(),
  motivo_degradacao: z.string().nullable(),
  atribuicao: z.string().min(1),
});
export type ResultadoGoogleP4_1 = z.infer<typeof resultadoGoogleP4_1Schema>;

// -----------------------------------------------------------------------------
// AD-P4.1-06 — Pedido comercial e fiscal (somente leitura)
// -----------------------------------------------------------------------------

export const itemComercialSchema = z.object({
  descricao: z.string().min(1),
  quantidade: z.number().nonnegative(),
  total_cents: z.number().int(),
});
export type ItemComercial = z.infer<typeof itemComercialSchema>;

const caminhoSameOriginSchema = z
  .string()
  .startsWith("/")
  .refine((v) => !v.startsWith("//"), "deve ser caminho relativo same-origin")
  // O1: barra invertida e controle são recusados antes de irem para href/src.
  .refine((v) => !/[\\\u0000-\u001f]/.test(v), "deve ser caminho relativo same-origin sem barra invertida ou controle");

export const pedidoComercialFiscalSchema = z.object({
  numero: z.string().min(1),
  itens: z.array(itemComercialSchema),
  total_cents: z.number().int(),
  moeda: z.literal("BRL"),
  condicao_pagamento: z.string().nullable(),
  situacao_fiscal: z.string().nullable(),
  documento_fiscal_url: caminhoSameOriginSchema.nullable(),
  pedido_url: caminhoSameOriginSchema.nullable(),
  reconferir: z.object({ motivo: z.string().min(1) }).nullable(),
});
export type PedidoComercialFiscal = z.infer<typeof pedidoComercialFiscalSchema>;

// -----------------------------------------------------------------------------
// AD-P4.1-07 — Fechamento, conciliação e romaneio
// -----------------------------------------------------------------------------

export const LINHAS_DO_CAIXA_P4_1 = [
  "dinheiro_em_especie_contado",
  "comprovantes_de_pix",
  "canhotos_de_cartao",
  "cheques_recebidos",
  "boletos_entregues_assinados",
  "vale_ao_motorista",
  "combustivel_pedagio",
  "outras_despesas_autorizadas_viagem",
] as const;
export type LinhaDoCaixaP4_1 = (typeof LINHAS_DO_CAIXA_P4_1)[number];

const linhaCentavos = z.number().int().nonnegative();

export const linhasDoCaixaSchema = z.object({
  dinheiro_em_especie_contado_cents: linhaCentavos,
  comprovantes_de_pix_cents: linhaCentavos,
  canhotos_de_cartao_cents: linhaCentavos,
  cheques_recebidos_cents: linhaCentavos,
  boletos_entregues_assinados_cents: linhaCentavos,
  vale_ao_motorista_cents: linhaCentavos,
  combustivel_pedagio_cents: linhaCentavos,
  outras_despesas_autorizadas_viagem_cents: linhaCentavos,
});
export type LinhasDoCaixa = z.infer<typeof linhasDoCaixaSchema>;

export const totaisFechamentoSchema = z.object({
  total_liquido_entregue_ao_caixa_cents: z.number().int(),
  diferenca_cents: z.number().int(),
  situacao: z.enum(["bateu", "sobra", "falta"]),
});
export type TotaisFechamento = z.infer<typeof totaisFechamentoSchema>;

export const conferenciaPedidoSchema = z.object({
  order_id: z.string().min(1),
  numero: z.string().min(1),
  total_cents: z.number().int(),
  conferido: z.boolean(),
});
export type ConferenciaPedido = z.infer<typeof conferenciaPedidoSchema>;

export const fechamentoP4_1Schema = z.object({
  conferido_em: z.string().datetime({ offset: true }).nullable(),
  conferido_por: z.string().nullable(),
  conciliado_em: z.string().datetime({ offset: true }).nullable(),
  conciliado_por: z.string().nullable(),
  conferente_caixa: z.string().nullable(),
  observacao: z.string().nullable(),
  pedidos: z.array(conferenciaPedidoSchema),
  linhas: linhasDoCaixaSchema,
  totais: totaisFechamentoSchema.nullable(),
  pdfs: z.object({
    romaneio_url: caminhoSameOriginSchema.nullable(),
    fechamento_url: caminhoSameOriginSchema.nullable(),
  }),
});
export type FechamentoP4_1 = z.infer<typeof fechamentoP4_1Schema>;

// -----------------------------------------------------------------------------
// AD-P4.1-08 — Auditoria / timeline
// -----------------------------------------------------------------------------

export const atorEventoP4_1Schema = z.object({
  nome: z.string().min(1),
  papel: z.string().min(1),
});
export type AtorEventoP4_1 = z.infer<typeof atorEventoP4_1Schema>;

export const eventoP4_1Schema = z.object({
  id: z.string().min(1),
  tipo: z.string().min(1),
  /** Rótulo humano; eventos desconhecidos chegam como "Evento registrado". */
  rotulo: z.string().min(1),
  em: z.string().datetime({ offset: true }),
  ator: atorEventoP4_1Schema.nullable(),
  resumo_antes: z.string().nullable(),
  resumo_depois: z.string().nullable(),
  motivo: z.string().nullable(),
  detalhe_url: caminhoSameOriginSchema.nullable(),
});
export type EventoP4_1 = z.infer<typeof eventoP4_1Schema>;

// -----------------------------------------------------------------------------
// p4.1.2 — envelopes aditivos da F2 (publicação da carga, conciliação, paradas)
// -----------------------------------------------------------------------------

/**
 * Leitura do estado de publicação da carga e gate fail-closed do BFF:
 * `primeira_publicacao` é decisão do servidor (carga nunca publicada) e o
 * gate nunca contém regra de "checagem Google" (AD-P4.1-01 revogado).
 */
export const publicacaoCargaP4_1Schema = z.object({
  status: z.enum(["montando", "em_rota", "concluida", "cancelada"]),
  versao: z.number().int().nonnegative(),
  primeira_publicacao: z.boolean(),
  gate: gatePublicacaoP4_1Schema,
  aviso_whatsapp: avisoWhatsappSchema.nullable(),
});
export type PublicacaoCargaP4_1 = z.infer<typeof publicacaoCargaP4_1Schema>;

/** Parada com endereço/CNEFE/"é aqui"/mapa (AD-P4.1-05). */
export const paradaEnderecoP4_1Schema = z.object({
  destination_id: z.string().min(1),
  order_ids: z.array(z.string().min(1)).min(1),
  endereco: enderecoP4_1Schema,
});
export type ParadaEnderecoP4_1 = z.infer<typeof paradaEnderecoP4_1Schema>;

export const enderecosCargaP4_1Schema = z.object({
  total: z.number().int().nonnegative(),
  itens: z.array(paradaEnderecoP4_1Schema),
});
export type EnderecosCargaP4_1 = z.infer<typeof enderecosCargaP4_1Schema>;

/** Resultado da conciliação (AD-P4.1-07), sempre por pedido. */
export const linhaConciliacaoP4_1Schema = z.object({
  order_id: z.string().min(1),
  numero: z.string().min(1),
  resultado: z.enum(["baixado", "em_aberto"]),
  valor_cents: z.number().int().nullable(),
  motivo: z.string().min(1),
  saldo_restante_cents: z.number().int().nullable(),
});
export type LinhaConciliacaoP4_1 = z.infer<typeof linhaConciliacaoP4_1Schema>;

export const conciliacaoP4_1Schema = z.object({
  ja_conciliada: z.boolean(),
  baixados: z.number().int().nonnegative(),
  em_aberto: z.number().int().nonnegative(),
  total_baixado_cents: z.number().int().nonnegative(),
  linhas: z.array(linhaConciliacaoP4_1Schema),
});
export type ConciliacaoP4_1 = z.infer<typeof conciliacaoP4_1Schema>;

// -----------------------------------------------------------------------------
// Envelope agregado dos complementos (detalhe da carga/pedido)
// -----------------------------------------------------------------------------

export const complementosP4_1Schema = z.object({
  selecao: selecaoPedidosSchema,
  separacao: painelSeparacaoSchema,
  gate_publicacao: gatePublicacaoP4_1Schema,
  aviso_whatsapp: avisoWhatsappSchema.nullable(),
  endereco: enderecoP4_1Schema,
  pedido_comercial: pedidoComercialFiscalSchema,
  fechamento: fechamentoP4_1Schema,
  timeline: z.array(eventoP4_1Schema),
});
export type ComplementosP4_1 = z.infer<typeof complementosP4_1Schema>;
