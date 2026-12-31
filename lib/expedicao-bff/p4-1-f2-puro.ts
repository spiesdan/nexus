/**
 * P4.1 F2 — projeções PURAS dos complementos (sem I/O, sem Next/env).
 *
 * Cada função recebe linhas/objetos já carregados pelo serviço e devolve o
 * envelope validado do contrato `p4.1.2`. Nenhum número (soma, diferença,
 * contagem, precisão, limite, primeira publicação) é calculado no cliente:
 * tudo o que a UI exibe sai daqui, decidido pelo servidor.
 */
import {
  CONTRATO_P4_1_VERSAO,
  enderecoP4_1Schema,
  eventoP4_1Schema,
  fechamentoP4_1Schema,
  gatePublicacaoP4_1Schema,
  linhasDoCaixaSchema,
  conciliacaoP4_1Schema,
  avisoWhatsappSchema,
  pendenciaGateP4_1Schema,
  type AvisoWhatsapp,
  type ConciliacaoP4_1,
  type EnderecoP4_1,
  type EventoP4_1,
  type FechamentoP4_1,
  type GatePublicacaoP4_1,
  type LinhasDoCaixa,
  type MapaP4_1,
  type PendenciaGateP4_1,
  type PrecisaoEndereco,
} from "./contrato-p4-1";
import {
  LINHAS_DO_CAIXA,
  type ChaveDaLinha,
  type ContaDoCaixa,
  type LinhaDoCaixa,
} from "@/lib/comercial/fechamento-carga";
import { numeroDoPedido } from "@/lib/format/moeda";
import { camposDeEquipeFaltando, mensagemEquipeFaltando } from "@/lib/expedicao/equipe";
import type { EventoTimeline } from "@/lib/expedicao/timeline";
import { fonteEhPontoConfirmado } from "@/lib/rotas/entradas";

export const VERSAO_CONTRATO_P4_1_F2 = CONTRATO_P4_1_VERSAO;

// -----------------------------------------------------------------------------
// AD-P4.1-03/04 — gate de publicação da carga e aviso WhatsApp
// -----------------------------------------------------------------------------

export interface CargaParaGateP4 {
  status: string;
  motorista_nome: string | null;
  rota_versao: number;
}

/**
 * Gate de publicação da carga: equipe + separação + versão/CAS +
 * seleção/limite 200. NÃO existe regra de "checagem Google" (AD-P4.1-01
 * revogado) — o tipo `PendenciaGateP4_1["regra"]` nem permite esse valor.
 */
export function montarGatePublicacaoCargaP4_1(input: {
  carga: CargaParaGateP4;
  itensSeparacao: ReadonlyArray<{
    order_id: string;
    numero: string;
    status: "separado" | "a_separar";
  }>;
  selecionados: number;
  limite: number;
  versaoInformada?: number;
}): GatePublicacaoP4_1 {
  const pendencias: PendenciaGateP4_1[] = [];

  if (input.carga.status === "montando") {
    const equipe = camposDeEquipeFaltando(input.carga);
    if (equipe.length > 0) {
      pendencias.push(
        pendenciaGateP4_1Schema.parse({
          regra: "equipe",
          recurso: "motorista_nome",
          motivo: mensagemEquipeFaltando(),
          como_resolver: "Informe o motorista na carga antes de publicar a rota.",
        }),
      );
    }
  }

  if (input.itensSeparacao.length === 0) {
    pendencias.push(
      pendenciaGateP4_1Schema.parse({
        regra: "separacao",
        recurso: "carga",
        motivo: "A carga não tem pedidos para sair.",
        como_resolver: "Inclua pedidos na carga antes de publicar a rota.",
      }),
    );
  }

  for (const item of input.itensSeparacao) {
    if (item.status !== "a_separar") continue;
    pendencias.push(
      pendenciaGateP4_1Schema.parse({
        regra: "separacao",
        recurso: item.order_id,
        motivo: `Pedido ${item.numero} ainda não foi separado.`,
        como_resolver: "Separe o pedido na seção Separação antes de publicar a rota.",
      }),
    );
  }

  if (input.selecionados > input.limite) {
    pendencias.push(
      pendenciaGateP4_1Schema.parse({
        regra: "selecao_limite",
        recurso: "selecao",
        motivo: "A seleção excede o limite de 200 pedidos.",
        como_resolver: "Remova pedidos da seleção até o limite de 200 antes de publicar.",
      }),
    );
  }

  if (
    typeof input.versaoInformada === "number" &&
    input.versaoInformada !== input.carga.rota_versao
  ) {
    pendencias.push(
      pendenciaGateP4_1Schema.parse({
        regra: "versao",
        recurso: "rota_versao",
        motivo: "A versão informada não é a versão atual da carga.",
        como_resolver: "Recarregue a carga e publique de novo com a versão atual.",
      }),
    );
  }

  return gatePublicacaoP4_1Schema.parse({
    liberado: pendencias.length === 0,
    pendencias,
  });
}

export interface AvisoDaCargaP4 {
  status: string;
  last_error: string | null;
}

/** Códigos conhecidos de `shipment_notices.last_error` → texto humano seguro. */
const MOTIVOS_AVISO_CONHECIDOS: Readonly<Record<string, string>> = {
  pedido_sem_contato: "Pedido sem contato",
  channel_session_not_working: "Canal de expedição indisponível",
  claim_expirado: "Tentativa anterior expirada",
  send_failed: "Falha no envio da mensagem",
  numero_invalido: "Número inválido",
};

/**
 * `last_error` é texto livre (pode vir de `err.message`/provedor). Antes de
 * qualquer exibição, redige e-mail, telefone, CPF/CNPJ, URLs e tokens longos:
 * o motivo do aviso e a timeline nunca podem carregar PII (AD-P4.1-04/08).
 */
export function redigirPiiP4(texto: string): string {
  return texto
    .replace(/https?:\/\/\S+/gi, "[link]")
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, "[dado pessoal]")
    .replace(/\b\d{3}\.\d{3}\.\d{3}-\d{2}\b/g, "[dado pessoal]")
    .replace(/\b\d{2}\.?\d{3}\.?\d{3}\/?\d{4}-?\d{2}\b/g, "[dado pessoal]")
    .replace(/\+?\d[\d\s().-]{7,}\d/g, (trecho) =>
      trecho.replace(/\D/g, "").length >= 8 ? "[dado pessoal]" : trecho,
    )
    .replace(/\b\d{8,}\b/g, "[dado pessoal]")
    .replace(/\b[A-Fa-f0-9]{24,}\b/g, "[token]")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Motivo exibido no bloco Aviso WhatsApp e na timeline — nunca `last_error`
 * cru. Só códigos conhecidos viram frase humana; qualquer outro texto (código
 * desconhecido, inglês do provedor ou texto livre com PII) vira `null` e a UI
 * mostra a frase genérica fixa, sem ecoar nada.
 */
export function sanitizarMotivoAvisoP4(
  bruto: string | null | undefined,
  _max = 160,
): string | null {
  const texto = (bruto ?? "").trim();
  if (!texto) return null;
  const direto = MOTIVOS_AVISO_CONHECIDOS[texto];
  if (direto) return direto;
  // A timeline guarda o motivo já sanitizado (frase allowlistada); reaceitar
  // essas frases evita perder o rótulo sem abrir espaço para eco de texto livre.
  if (Object.values(MOTIVOS_AVISO_CONHECIDOS).includes(texto)) return texto;
  return null;
}

/**
 * Agregação dos avisos por pedido (`shipment_notices`) num único estado
 * visível no bloco "Aviso WhatsApp" (sem telefone, sem PII).
 * Sem nenhuma linha de aviso → `null` (o bloco não aparece).
 */
export function montarAvisoWhatsappP4_1(input: {
  primeiraPublicacao: boolean;
  avisos: ReadonlyArray<AvisoDaCargaP4>;
}): AvisoWhatsapp | null {
  if (input.avisos.length === 0) return null;
  const falhou = input.avisos.find((a) => a.status === "falhou");
  if (falhou) {
    const motivo = sanitizarMotivoAvisoP4(falhou.last_error, 200);
    return avisoWhatsappSchema.parse({
      primeira_publicacao: input.primeiraPublicacao,
      estado: "falhou",
      motivo: motivo ?? "Falha no envio do aviso.",
    });
  }
  const pendente = input.avisos.some((a) => a.status === "pendente" || a.status === "enviando");
  const todosEnviados = input.avisos.every((a) => a.status === "enviado");
  return avisoWhatsappSchema.parse({
    primeira_publicacao: input.primeiraPublicacao,
    estado: !pendente && todosEnviados ? "enviado" : "na_fila",
    motivo: null,
  });
}

// -----------------------------------------------------------------------------
// AD-P4.1-05 — endereço, CNEFE, "é aqui" e mapa
// -----------------------------------------------------------------------------

export interface DestinoEnderecoP4 {
  endereco: string | null;
  latitude: number | null;
  longitude: number | null;
  geo_status: string | null;
  geo_fonte: string | null;
  entrada_confirmada_em: string | null;
  entrada_confirmada_por: string | null;
}

export interface GoogleGeocodeP4 {
  latitude: number;
  longitude: number;
  precisao: PrecisaoEndereco;
}

function coordenadaValida(lat: number | null, lng: number | null): { lat: number; lng: number } | null {
  if (typeof lat !== "number" || typeof lng !== "number") return null;
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return null;
  return { lat, lng };
}

export function fonteEnderecoDeGeo(geoFonte: string | null, google = false): EnderecoP4_1["fonte"] {
  if (google) return "google_maps";
  const bruto = (geoFonte ?? "").trim().toLowerCase();
  if (bruto.startsWith("google")) return "google_maps";
  if (bruto.includes("cnefe")) return "cnefe";
  if (bruto.includes("receita")) return "receita";
  if (bruto.startsWith("openfreemap")) return "openfreemap";
  return "openstreetmap";
}

export function precisaoEnderecoDeGeo(input: {
  geoStatus: string | null;
  geoFonte: string | null;
  entradaConfirmadaEm: string | null;
  temCoordenada: boolean;
  google?: GoogleGeocodeP4 | null;
}): PrecisaoEndereco {
  if (input.google) return input.google.precisao;
  if (!input.temCoordenada) return "pino_aproximado";
  if (input.entradaConfirmadaEm != null) return "pino_confirmado";
  const fonte = (input.geoFonte ?? "").trim().toLowerCase();
  const status = (input.geoStatus ?? "").trim().toLowerCase();
  // Porta = `geo_status='ok'` E fonte de ponto confirmado (mesma régua de
  // `pinoEhDaPorta` em lib/rotas/entradas.ts). `ok` sozinho não basta:
  // nominatim:rua/bairro/cidade e `aproximado:*` continuam aproximados.
  if (status === "ok" && fonteEhPontoConfirmado(fonte)) return "porta";
  if (fonte === "aproximado:ibge-municipio" || fonte.endsWith(":cidade") || fonte.endsWith(":municipio")) {
    return "pino_cidade";
  }
  if (fonte.endsWith(":bairro")) return "pino_bairro";
  if (fonte.endsWith(":rua") || fonte === "nominatim" || fonte.endsWith(":logradouro")) {
    return "pino_rua";
  }
  return "pino_aproximado";
}

/**
 * Monta `enderecoP4_1Schema` a partir do snapshot do destino. Coordenada só
 * entra quando veio válida; sem posição, `latitude`/`longitude` são `null`
 * (a UI mostra "Sem posição recebida", nunca pino inventado).
 */
export function montarEnderecoP4_1(input: {
  endereco: string;
  destino: DestinoEnderecoP4;
  mapa: MapaP4_1;
  google?: GoogleGeocodeP4 | null;
  entradaConfirmadaPorNome?: string | null;
  recuperacao?: { fonte: string; confianca: number } | null;
}): EnderecoP4_1 {
  const base = input.google
    ? { lat: input.google.latitude, lng: input.google.longitude }
    : coordenadaValida(input.destino.latitude, input.destino.longitude);
  const coord = base && coordenadaValida(base.lat, base.lng);
  const fonte = fonteEnderecoDeGeo(input.destino.geo_fonte, Boolean(input.google));
  const precisao = precisaoEnderecoDeGeo({
    geoStatus: input.destino.geo_status,
    geoFonte: input.destino.geo_fonte,
    entradaConfirmadaEm: input.destino.entrada_confirmada_em,
    temCoordenada: coord !== null,
    google: input.google ?? null,
  });
  const confirmadoPor =
    input.entradaConfirmadaPorNome?.trim() ||
    input.destino.entrada_confirmada_por?.trim() ||
    null;
  return enderecoP4_1Schema.parse({
    endereco: input.endereco,
    latitude: coord?.lat ?? null,
    longitude: coord?.lng ?? null,
    fonte,
    precisao,
    mapa: input.mapa,
    entrada_confirmada_em: input.destino.entrada_confirmada_em ?? null,
    entrada_confirmada_por: input.destino.entrada_confirmada_em != null ? confirmadoPor : null,
    recuperacao: input.recuperacao ?? null,
  });
}

// -----------------------------------------------------------------------------
// AD-P4.1-07 — fechamento de caixa (8 linhas em `_cents`) e conciliação
// -----------------------------------------------------------------------------

const CHAVE_LEGADA_PARA_P4: Record<ChaveDaLinha, keyof LinhasDoCaixa> = {
  dinheiro: "dinheiro_em_especie_contado_cents",
  pix: "comprovantes_de_pix_cents",
  cartao: "canhotos_de_cartao_cents",
  cheques: "cheques_recebidos_cents",
  boletos: "boletos_entregues_assinados_cents",
  vale_motorista: "vale_ao_motorista_cents",
  combustivel: "combustivel_pedagio_cents",
  outras_despesas: "outras_despesas_autorizadas_viagem_cents",
};

/** Converte as linhas gravadas no formato legado (`chave`/`valor_cents`) nas 8 chaves do contrato. */
export function linhasDoCaixaParaP4(gravadas: readonly LinhaDoCaixa[]): LinhasDoCaixa {
  const zero: Record<keyof LinhasDoCaixa, number> = {
    dinheiro_em_especie_contado_cents: 0,
    comprovantes_de_pix_cents: 0,
    canhotos_de_cartao_cents: 0,
    cheques_recebidos_cents: 0,
    boletos_entregues_assinados_cents: 0,
    vale_ao_motorista_cents: 0,
    combustivel_pedagio_cents: 0,
    outras_despesas_autorizadas_viagem_cents: 0,
  };
  for (const linha of gravadas) {
    const destino = CHAVE_LEGADA_PARA_P4[linha.chave];
    if (!destino) continue;
    const valor = Number.isFinite(linha.valor_cents) ? Math.trunc(linha.valor_cents) : 0;
    zero[destino] = Math.max(0, valor);
  }
  return linhasDoCaixaSchema.parse(zero);
}

/** Converte as 8 linhas do contrato no formato legado que o banco grava. */
export function linhasDoCaixaParaLegado(linhas: LinhasDoCaixa): LinhaDoCaixa[] {
  return LINHAS_DO_CAIXA.map((l) => ({
    chave: l.chave,
    valor_cents: linhas[CHAVE_LEGADA_PARA_P4[l.chave]],
  }));
}

export function montarTotaisFechamentoP4(conta: ContaDoCaixa): {
  total_liquido_entregue_ao_caixa_cents: number;
  diferenca_cents: number;
  situacao: "bateu" | "sobra" | "falta";
} {
  return {
    total_liquido_entregue_ao_caixa_cents: conta.liquido_cents,
    diferenca_cents: conta.diferenca_cents,
    situacao: conta.diferenca_cents === 0 ? "bateu" : conta.diferenca_cents > 0 ? "sobra" : "falta",
  };
}

export interface ParadaFechamentoP4 {
  order_id: string;
  numero: number;
  total_cents: number;
  conferido: boolean;
}

export interface FechamentoLegadoP4 {
  linhas: readonly LinhaDoCaixa[];
  conta: ContaDoCaixa;
  conferente_nome: string | null;
  conferido_em: string | null;
  observacao: string | null;
}

/** Monta `fechamentoP4_1Schema` a partir do fechamento legado (`montarFechamento`). */
export function montarFechamentoP4_1(input: {
  cargaId: string;
  paradas: readonly ParadaFechamentoP4[];
  fechamento: FechamentoLegadoP4 | null;
  conferidoPor: string | null;
  conciliadoEm: string | null;
  conciliadoPor: string | null;
}): FechamentoP4_1 {
  const linhas = linhasDoCaixaParaP4(input.fechamento?.linhas ?? []);
  const totais = input.fechamento ? montarTotaisFechamentoP4(input.fechamento.conta) : null;
  const base = `/api/v1/expedicao-bff/cargas/${input.cargaId}`;
  return fechamentoP4_1Schema.parse({
    conferido_em: input.fechamento?.conferido_em ?? null,
    conferido_por: input.fechamento ? input.conferidoPor : null,
    conciliado_em: input.conciliadoEm,
    conciliado_por: input.conciliadoEm ? input.conciliadoPor : null,
    conferente_caixa: input.fechamento?.conferente_nome ?? null,
    observacao: input.fechamento?.observacao ?? null,
    pedidos: input.paradas.map((p) => ({
      order_id: p.order_id,
      numero: numeroDoPedido(p.numero),
      total_cents: p.total_cents,
      conferido: p.conferido,
    })),
    linhas,
    totais,
    pdfs: {
      romaneio_url: `${base}/romaneio`,
      fechamento_url: `${base}/fechamento/pdf`,
    },
  });
}

export interface LinhaConciliacaoEntrada {
  order_id: string;
  numero: string;
  resultado: "baixado" | "em_aberto";
  valor_cents: number | null;
  motivo: string;
  saldo_restante_cents: number | null;
}

/** Conta baixados/em aberto/total a partir das linhas — nunca confia em total do corpo. */
export function montarConciliacaoP4_1(input: {
  jaConciliada: boolean;
  linhas: readonly LinhaConciliacaoEntrada[];
}): ConciliacaoP4_1 {
  let baixados = 0;
  let emAberto = 0;
  let totalBaixadoCents = 0;
  for (const linha of input.linhas) {
    if (linha.resultado === "baixado") {
      baixados += 1;
      totalBaixadoCents += Math.max(0, linha.valor_cents ?? 0);
    } else {
      emAberto += 1;
    }
  }
  return conciliacaoP4_1Schema.parse({
    ja_conciliada: input.jaConciliada,
    baixados,
    em_aberto: emAberto,
    total_baixado_cents: totalBaixadoCents,
    linhas: input.linhas,
  });
}

// -----------------------------------------------------------------------------
// AD-P4.1-08 — timeline com rótulos humanos
// -----------------------------------------------------------------------------

export const ROTULO_EVENTO_DESCONHECIDO = "Evento registrado" as const;

const ROTULOS_EVENTO_P4_1: Readonly<Record<string, string>> = {
  pedido_separado: "Pedido separado",
  "shipment_order.separado": "Pedido separado",
  "shipment_order.reconferido": "Reconferência registrada",
  "shipment.separacao_lote": "Separação em lote registrada",
  "shipment.rota.iniciada": "Rota publicada",
  rota_iniciada: "Rota publicada",
  "shipment.publicada": "Rota publicada",
  "shipment.rota.finalizada": "Rota finalizada",
  rota_finalizada: "Rota finalizada",
  aviso_whatsapp_enfileirado: "Aviso WhatsApp enfileirado",
  aviso_enfileirado: "Aviso WhatsApp enfileirado",
  aviso_whatsapp_enviado: "Aviso WhatsApp enviado",
  aviso_enviado: "Aviso WhatsApp enviado",
  aviso_whatsapp_falhou: "Falha no aviso WhatsApp",
  aviso_falhou: "Falha no aviso WhatsApp",
  "shipment.fechamento_salvo": "Fechamento gravado",
  fechamento_salvo: "Fechamento gravado",
  "shipment.conciliado": "Carga conciliada",
  carga_conciliada: "Carga conciliada",
  "shipment.romaneio_gerado": "Romaneio gerado",
  romaneio_gerado: "Romaneio gerado",
  "shipment.fechamento_pdf_gerado": "Fechamento em PDF gerado",
  "shipment.rota.entrada_confirmada": "Entrada confirmada por quem entregou",
  entrada_confirmada: "Entrada confirmada por quem entregou",
  "shipment.created": "Carga criada",
  carga_criada: "Carga criada",
  "shipment.proof_uploaded": "Comprovante de entrega enviado",
  comprovante: "Comprovante de entrega enviado",
  pedido_entregue: "Pedido entregue",
  "shipment_order.status": "Status do pedido atualizado",
  "shipment_order.added": "Pedido incluído na carga",
  "shipment_order.removed": "Pedido removido da carga",
  "shipment.rota.confirmada": "Rota confirmada pelo motorista",
  "shipment.rota.confirmar": "Rota confirmada pelo motorista",
  rota_confirmada_pelo_motorista: "Rota confirmada pelo motorista",
  geocodificacao_solicitada: "Geocodificação solicitada",
  "shipment.updated": "Carga atualizada",
  "shipment.deleted": "Carga excluída",
};

function textoDe(detalhes: Record<string, unknown>, chave: string): string | null {
  const v = detalhes[chave];
  if (typeof v === "string" && v.trim().length > 0) return v.trim();
  if (typeof v === "number" && Number.isFinite(v)) return String(v);
  return null;
}

export function rotuloEventoP4_1(tipo: string, detalhes: Record<string, unknown> = {}): string {
  const base = ROTULOS_EVENTO_P4_1[tipo] ?? ROTULO_EVENTO_DESCONHECIDO;
  if (base === "Falha no aviso WhatsApp") {
    const bruto = textoDe(detalhes, "motivo") ?? textoDe(detalhes, "last_error");
    const motivo = sanitizarMotivoAvisoP4(bruto, 160);
    if (motivo) return `${base}: ${motivo}`;
  }
  return base;
}

function resumosDoEvento(
  tipo: string,
  detalhes: Record<string, unknown>,
): { antes: string | null; depois: string | null; motivo: string | null } {
  const antesGenerico = textoDe(detalhes, "status_antes");
  const depoisGenerico = textoDe(detalhes, "status_depois");
  const motivoGenerico = textoDe(detalhes, "motivo") ?? textoDe(detalhes, "last_error");

  switch (tipo) {
    case "pedido_separado":
    case "shipment_order.separado":
      return { antes: antesGenerico ?? "A separar", depois: depoisGenerico ?? "Separado", motivo: motivoGenerico };
    case "shipment_order.reconferido":
      return { antes: antesGenerico ?? "Reconferir", depois: depoisGenerico ?? "Conferido", motivo: motivoGenerico };
    case "shipment.separacao_lote": {
      const marcados = textoDe(detalhes, "marcados");
      return {
        antes: antesGenerico,
        depois: depoisGenerico ?? (marcados ? `${marcados} pedido(s) separado(s)` : null),
        motivo: motivoGenerico,
      };
    }
    case "shipment.rota.iniciada":
    case "rota_iniciada":
    case "shipment.publicada":
      return { antes: antesGenerico ?? "Montando", depois: depoisGenerico ?? "Em rota", motivo: motivoGenerico };
    case "shipment.rota.finalizada":
    case "rota_finalizada":
      return { antes: antesGenerico ?? "Em rota", depois: depoisGenerico ?? "Concluída", motivo: motivoGenerico };
    case "aviso_whatsapp_enfileirado":
    case "aviso_enfileirado":
      return { antes: antesGenerico, depois: depoisGenerico ?? "Na fila", motivo: motivoGenerico };
    case "aviso_whatsapp_enviado":
    case "aviso_enviado":
      return { antes: antesGenerico, depois: depoisGenerico ?? "Enviado", motivo: motivoGenerico };
    case "aviso_whatsapp_falhou":
    case "aviso_falhou":
      return {
        antes: antesGenerico,
        depois: depoisGenerico ?? "Falhou",
        motivo: sanitizarMotivoAvisoP4(motivoGenerico),
      };
    case "shipment.fechamento_salvo":
    case "fechamento_salvo":
      return { antes: antesGenerico, depois: depoisGenerico ?? "Fechamento gravado", motivo: motivoGenerico };
    case "shipment.conciliado":
    case "carga_conciliada":
      return { antes: antesGenerico, depois: depoisGenerico ?? "Conciliado", motivo: motivoGenerico };
    case "shipment.romaneio_gerado":
    case "romaneio_gerado":
      return { antes: antesGenerico, depois: depoisGenerico ?? "Romaneio gerado", motivo: motivoGenerico };
    case "shipment.rota.entrada_confirmada":
    case "entrada_confirmada":
      return {
        antes: antesGenerico,
        depois: depoisGenerico ?? "Confirmado por quem entregou",
        motivo: motivoGenerico,
      };
    default:
      return { antes: antesGenerico, depois: depoisGenerico, motivo: motivoGenerico };
  }
}

/**
 * Projeta um evento da timeline interna (`lib/expedicao/timeline.ts`) no
 * envelope `eventoP4_1Schema`: rótulo humano, ator opcional (nome resolvido
 * quando disponível) e nenhum payload cru/PII. Retorna `null` se a data for
 * inválida (evento não datável não vira mentira na tela).
 */
export function montarEventoP4_1(
  evento: EventoTimeline,
  opts: {
    nomesPorUserId?: ReadonlyMap<string, string | null>;
    papelPorUserId?: ReadonlyMap<string, string>;
  } = {},
): EventoP4_1 | null {
  const data = new Date(evento.em);
  if (!Number.isFinite(data.getTime())) return null;
  const detalhes =
    evento.detalhes && typeof evento.detalhes === "object" && !Array.isArray(evento.detalhes)
      ? (evento.detalhes as Record<string, unknown>)
      : {};
  const userId = evento.ator?.user_id ?? null;
  const nomeResolvido =
    (evento.ator?.nome ?? "").trim() ||
    (userId ? (opts.nomesPorUserId?.get(userId) ?? "").trim() : "") ||
    "";
  const ator = nomeResolvido
    ? {
        nome: nomeResolvido,
        papel: (userId ? opts.papelPorUserId?.get(userId) : null)?.trim() || "Expedição",
      }
    : null;
  const { antes, depois, motivo } = resumosDoEvento(evento.tipo, detalhes);
  const motivoSeguro = motivo ? redigirPiiP4(motivo).slice(0, 200) : null;
  return eventoP4_1Schema.parse({
    id: evento.id,
    tipo: evento.tipo,
    rotulo: rotuloEventoP4_1(evento.tipo, detalhes),
    em: data.toISOString(),
    ator,
    resumo_antes: antes,
    resumo_depois: depois,
    motivo: motivoSeguro && motivoSeguro.length > 0 ? motivoSeguro : null,
    detalhe_url: null,
  });
}
