/**
 * RASCUNHO DE NF-E AVULSA — o estado do formulário vira payload persistido.
 *
 * O rascunho é o formulário inteiro, não uma nota: salvar NUNCA valida nem
 * chama `/api/v1/invoices/validar` ou `POST /api/v1/invoices`. Por isso o
 * payload guarda os campos como a tela os tem (strings/opções), sem converter
 * para o schema fiscal — quem decide se dá para emitir é a emissão, depois.
 *
 * O envelope é o de `lib/schemas/fiscal-invoice-drafts.ts` (0390): estrito por
 * grupo, todos os campos opcionais para salvar no meio do preenchimento. O tipo
 * `FiscalInvoiceDraftPayload` e o schema de validação são importados do
 * contrato real do servidor; aqui só se traduz estado do formulário ↔ envelope.
 */
import type { FiscalInvoiceDraftPayload } from "@/lib/schemas/fiscal-invoice-drafts";

/**
 * Item da venda avulsa no formulário — tudo em string; a conversão acontece na
 * montagem dos extras (`emitirAvulsa`). `codigo`/`product_id`/`unidade` acompanham
 * o item quando ele foi preenchido pelo seletor de catálogo (`ProdutoParaItem`).
 */
export type ItemDaVendaAvulsa = {
  descricao: string;
  quantidade: string;
  preco_cents: string;
  desconto_pct: string;
  ncm: string;
  codigo?: string;
  unidade?: string;
  product_id?: string | null;
};

/** Tudo vira string no formulário; a conversão acontece na montagem dos extras. */
export type ExtrasDoFormulario = {
  modalidade: string;
  transportadorNome: string;
  transportadorDocumento: string;
  volumesQuantidade: string;
  volumesEspecie: string;
  pesoLiquido: string;
  pesoBruto: string;
  formaPagamento: string;
  descricaoPagamento: string;
  parcelas: string;
  primeiroVencimento: string;
  diasEntre: string;
  informacoesComplementares: string;
  informacoesFisco: string;
  destinatarioNome: string;
  destinatarioDocumento: string;
  destinatarioIe: string;
  entregaLogradouro: string;
  entregaNumero: string;
  entregaComplemento: string;
  entregaBairro: string;
  entregaMunicipio: string;
  entregaCodigoMunicipio: string;
  entregaUf: string;
  entregaCep: string;
};

/**
 * Estado inicial — `modalidade` já em `9` (sem operação de frete, o padrão da
 * NF-e) e `parcelas` em `1` (à vista): o formulário começa sem diferença em
 * relação a não enviar extras, e o grupo só é gravado quando alguém mexe.
 */
export const EXTRAS_VAZIOS: ExtrasDoFormulario = {
  modalidade: "9",
  transportadorNome: "",
  transportadorDocumento: "",
  volumesQuantidade: "",
  volumesEspecie: "",
  pesoLiquido: "",
  pesoBruto: "",
  formaPagamento: "",
  descricaoPagamento: "",
  parcelas: "1",
  primeiroVencimento: "",
  diasEntre: "30",
  informacoesComplementares: "",
  informacoesFisco: "",
  destinatarioNome: "",
  destinatarioDocumento: "",
  destinatarioIe: "",
  entregaLogradouro: "",
  entregaNumero: "",
  entregaComplemento: "",
  entregaBairro: "",
  entregaMunicipio: "",
  entregaCodigoMunicipio: "",
  entregaUf: "",
  entregaCep: "",
};

export type AvulsaDoFormulario = {
  cliente_nome: string;
  cliente_documento: string;
  frete_cents: string;
  itens: ItemDaVendaAvulsa[];
  /** Contato cadastrado que puxou o nome (a NF-e completa pelo cadastro). */
  contato_id: string;
};

export type RascunhoFiscal = {
  id: string;
  payload: FiscalInvoiceDraftPayload;
  created_by?: string | null;
  updated_by?: string | null;
  version: number;
  created_at: string;
  updated_at: string;
};

export const ESTADO_AVULSA_VAZIO: AvulsaDoFormulario = {
  cliente_nome: "",
  cliente_documento: "",
  frete_cents: "0",
  itens: [],
  contato_id: "",
};

function textoDe(valor: unknown, padrao = ""): string {
  if (typeof valor === "string") return valor;
  if (typeof valor === "number" && Number.isFinite(valor)) return String(valor);
  return padrao;
}

function objetoDe(valor: unknown): Record<string, unknown> {
  return valor && typeof valor === "object" ? (valor as Record<string, unknown>) : {};
}

function itemNormalizado(bruto: unknown): ItemDaVendaAvulsa {
  const item = objetoDe(bruto);
  const normalizado: ItemDaVendaAvulsa = {
    descricao: textoDe(item.descricao),
    quantidade: textoDe(item.quantidade, "1"),
    preco_cents: textoDe(item.preco_cents),
    desconto_pct: textoDe(item.desconto_pct, "0"),
    ncm: textoDe(item.ncm),
  };
  const codigo = textoDe(item.codigo);
  if (codigo !== "") normalizado.codigo = codigo;
  const unidade = textoDe(item.unidade);
  if (unidade !== "") normalizado.unidade = unidade;
  if (typeof item.product_id === "string" || item.product_id === null) {
    normalizado.product_id = item.product_id;
  }
  return normalizado;
}

function itemDoPayload(
  item: ItemDaVendaAvulsa,
): NonNullable<FiscalInvoiceDraftPayload["itens"]>[number] {
  return {
    ...(item.product_id !== undefined ? { product_id: item.product_id } : {}),
    ...(item.codigo !== undefined && item.codigo !== "" ? { codigo: item.codigo } : {}),
    descricao: item.descricao ?? "",
    quantidade: item.quantidade ?? "",
    preco_cents: item.preco_cents ?? "",
    desconto_pct: item.desconto_pct ?? "",
    ncm: item.ncm ?? "",
    ...(item.unidade !== undefined && item.unidade !== "" ? { unidade: item.unidade } : {}),
  };
}

function extrasDoPayload(payload: FiscalInvoiceDraftPayload): ExtrasDoFormulario {
  const destinatario = objetoDe(payload.destinatario);
  const entrega = objetoDe(payload.entrega);
  const extrasPayload = objetoDe(payload.extras);
  const transporte = objetoDe(extrasPayload.transporte);
  const pagamento = objetoDe(extrasPayload.pagamento);
  const adicionais = objetoDe(extrasPayload.dados_adicionais);
  return {
    modalidade: textoDe(transporte.modalidade, EXTRAS_VAZIOS.modalidade),
    transportadorNome: textoDe(transporte.transportador_nome),
    transportadorDocumento: textoDe(transporte.transportador_documento),
    volumesQuantidade: textoDe(transporte.volumes_quantidade),
    volumesEspecie: textoDe(transporte.volumes_especie),
    pesoLiquido: textoDe(transporte.peso_liquido),
    pesoBruto: textoDe(transporte.peso_bruto),
    formaPagamento: textoDe(pagamento.forma_pagamento),
    descricaoPagamento: textoDe(pagamento.descricao_pagamento),
    parcelas: textoDe(pagamento.parcelas, EXTRAS_VAZIOS.parcelas),
    primeiroVencimento: textoDe(pagamento.primeiro_vencimento),
    diasEntre: textoDe(pagamento.dias_entre, EXTRAS_VAZIOS.diasEntre),
    informacoesComplementares: textoDe(adicionais.informacoes_complementares),
    informacoesFisco: textoDe(adicionais.informacoes_fisco),
    destinatarioNome: textoDe(destinatario.nome),
    destinatarioDocumento: textoDe(destinatario.documento),
    destinatarioIe: textoDe(destinatario.ie),
    entregaLogradouro: textoDe(entrega.logradouro),
    entregaNumero: textoDe(entrega.numero),
    entregaComplemento: textoDe(entrega.complemento),
    entregaBairro: textoDe(entrega.bairro),
    entregaMunicipio: textoDe(entrega.municipio),
    entregaCodigoMunicipio: textoDe(entrega.codigo_municipio),
    entregaUf: textoDe(entrega.uf),
    entregaCep: textoDe(entrega.cep),
  };
}

/**
 * Copia o estado atual do formulário para o envelope do rascunho. Inclui TODOS
 * os campos capazes de mudar a emissão: cliente/contato/documento, frete e
 * itens do catálogo, além de destinatário, entrega, transporte, cobrança e
 * dados adicionais.
 */
export function montarPayloadDoRascunho(
  avulsa: AvulsaDoFormulario,
  extras: ExtrasDoFormulario,
): FiscalInvoiceDraftPayload {
  return {
    cliente: {
      contato_id: avulsa.contato_id ?? "",
      nome: avulsa.cliente_nome ?? "",
      documento: avulsa.cliente_documento ?? "",
    },
    destinatario: {
      nome: extras.destinatarioNome ?? "",
      documento: extras.destinatarioDocumento ?? "",
      ie: extras.destinatarioIe ?? "",
    },
    entrega: {
      logradouro: extras.entregaLogradouro ?? "",
      numero: extras.entregaNumero ?? "",
      complemento: extras.entregaComplemento ?? "",
      bairro: extras.entregaBairro ?? "",
      municipio: extras.entregaMunicipio ?? "",
      codigo_municipio: extras.entregaCodigoMunicipio ?? "",
      uf: extras.entregaUf ?? "",
      cep: extras.entregaCep ?? "",
    },
    itens: (avulsa.itens ?? []).map(itemDoPayload),
    extras: {
      frete_cents: avulsa.frete_cents ?? "0",
      transporte: {
        modalidade: extras.modalidade ?? "",
        transportador_nome: extras.transportadorNome ?? "",
        transportador_documento: extras.transportadorDocumento ?? "",
        volumes_quantidade: extras.volumesQuantidade ?? "",
        volumes_especie: extras.volumesEspecie ?? "",
        peso_liquido: extras.pesoLiquido ?? "",
        peso_bruto: extras.pesoBruto ?? "",
      },
      pagamento: {
        forma_pagamento: extras.formaPagamento ?? "",
        descricao_pagamento: extras.descricaoPagamento ?? "",
        parcelas: extras.parcelas ?? "",
        primeiro_vencimento: extras.primeiroVencimento ?? "",
        dias_entre: extras.diasEntre ?? "",
      },
      dados_adicionais: {
        informacoes_complementares: extras.informacoesComplementares ?? "",
        informacoes_fisco: extras.informacoesFisco ?? "",
      },
    },
  };
}

/**
 * Aplica um payload salvo de volta ao formulário. Tolerante a payload parcial
 * ou antigo: campo ausente cai no default do formulário, nunca em `undefined`.
 * O modo não viaja no envelope (o rascunho é, por definição, da aba avulsa) e
 * o retorno sempre restaura `modo: "avulsa"`.
 */
export function aplicarPayloadDoRascunho(payload: unknown): {
  modo: "avulsa";
  avulsa: AvulsaDoFormulario;
  extras: ExtrasDoFormulario;
} {
  const raiz = objetoDe(payload) as unknown as FiscalInvoiceDraftPayload;
  const cliente = objetoDe(raiz.cliente);
  const itens = Array.isArray(raiz.itens) ? raiz.itens.map(itemNormalizado) : [];
  const extrasPayload = objetoDe(raiz.extras);
  const freteCents = textoDe(extrasPayload.frete_cents, "0");
  const extras = extrasDoPayload(raiz);
  return {
    modo: "avulsa",
    avulsa: {
      contato_id: textoDe(cliente.contato_id),
      cliente_nome: textoDe(cliente.nome),
      cliente_documento: textoDe(cliente.documento),
      frete_cents: freteCents,
      itens,
    },
    extras,
  };
}

/**
 * Nome amigável para a lista: cliente do payload ou vazio (a tela diz "Sem cliente").
 */
export function clienteDoRascunho(payload: unknown): string {
  const aplicado = aplicarPayloadDoRascunho(payload);
  return (
    aplicado.avulsa.cliente_nome.trim() ||
    aplicado.extras.destinatarioNome.trim() ||
    ""
  );
}
