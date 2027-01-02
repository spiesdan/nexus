/**
 * P4.1 F2 — BFF dos complementos da CARGA (AD-P4.1-03..08, contrato p4.1.2).
 *
 * Todas as leituras usam o service role com `organization_id` explícito vindo
 * da sessão do console (nunca do request); carga de outra organização responde
 * igual a inexistente (404 uniforme no handler). Mutações recalculam tudo no
 * servidor (`contaDoCaixa`, gate de publicação, conciliação pedido a pedido),
 * auditam e relêem o estado. Nenhuma regra de "checagem Google" participa do
 * gate de publicação (AD-P4.1-01 revogado).
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import { audit } from "@/lib/audit";
import { lerCarga, montarFechamento } from "@/lib/comercial/fechamento";
import {
  avisosDoFechamento,
  contaDoCaixa,
  linhasCompletas,
} from "@/lib/comercial/fechamento-carga";
import { renderFechamentoPdf } from "@/lib/comercial/fechamento-pdf";
import { registrarPagamento } from "@/lib/comercial/financeiro";
import {
  chaveDaBaixa,
  conciliarFechamentoDeCarga,
  textoDoMotivo,
  type ConfirmacaoDoRecebimento,
  type PedidoDoRomaneio,
  type RecebivelDoPedido,
} from "@/lib/comercial/conciliacao-carga";
import { renderRomaneioPdf, type ItemDaParada } from "@/lib/comercial/romaneio-pdf";
import { avisarClientesDaCarga } from "@/lib/expedicao/aviso-de-carga";
import {
  carregarContatosDaEntrega,
  cidadeDaEntrega,
  enderecoDaEntrega,
  nomeDaEntrega,
} from "@/lib/expedicao/endereco-da-entrega";
import {
  FONTES_TIMELINE,
  montarTimelineDaCarga,
  sanitizarDetalhes,
  type EventoTimeline,
} from "@/lib/expedicao/timeline";
import { numeroDoPedido } from "@/lib/format/moeda";
import { numeroDaCarga } from "@/lib/schemas/expedicao";
import { createAdminClient } from "@/lib/supabase/admin";
import { coletarEmLotes } from "@/lib/supabase/consultas-em-lote";
import { nomesDosAtendentes } from "@/lib/users/nome-do-atendente";

import {
  LIMITE_SELECAO_PEDIDOS,
  conciliacaoP4_1Schema,
  enderecosCargaP4_1Schema,
  linhasDoCaixaSchema,
  paradaEnderecoP4_1Schema,
  publicacaoCargaP4_1Schema,
  type AvisoWhatsapp,
  type ConciliacaoP4_1,
  type EnderecosCargaP4_1,
  type EventoP4_1,
  type FechamentoP4_1,
  type LinhasDoCaixa,
  type MapaP4_1,
  type PublicacaoCargaP4_1,
} from "./contrato-p4-1";
import {
  chaveGoogleServidor,
  geocodificarEnderecoGoogleP4,
  gerarMapaDaCargaP4,
  montarMapaP4_1,
  normalizarGeometriaRotaP4,
  type MapaServidoP4,
  type PontoMapaP4,
  type ResultadoGeocodificacaoGoogleP4,
} from "./p4-1-google";
import {
  CargaEstadoConflitoP4Error,
  CargaIndisponivelP4Error,
  CargaNaoEncontradaP4Error,
  resolverCargaNexusId,
  carregarPainelSeparacao,
} from "./p4-1-cargas";
import {
  GatePublicacaoP4Error,
  ValidacaoP4Error,
} from "./p4-1-erros";
import {
  linhasDoCaixaParaLegado,
  montarAvisoWhatsappP4_1,
  montarConciliacaoP4_1,
  montarEnderecoP4_1,
  montarEventoP4_1,
  montarFechamentoP4_1,
  montarGatePublicacaoCargaP4_1,
  sanitizarMotivoAvisoP4,
  type DestinoEnderecoP4,
} from "./p4-1-f2-puro";

type ClienteBanco = ReturnType<typeof createAdminClient>;
export type ResolvedorNomesP4 = (
  userIds: Array<string | null | undefined>,
) => Promise<Map<string, string | null>>;

interface CargaF2Row {
  id: string;
  numero: number;
  status: string;
  motorista_nome: string | null;
  rota_versao: number;
  started_at: string | null;
}

async function resolverNomesSeguro(
  ids: Array<string | null | undefined>,
  resolver?: ResolvedorNomesP4,
): Promise<Map<string, string | null>> {
  const unicos = ids.filter((id): id is string => typeof id === "string" && id.length > 0);
  if (unicos.length === 0) return new Map();
  try {
    return await (resolver ?? nomesDosAtendentes)(unicos);
  } catch {
    return new Map();
  }
}

function nomeOuId(id: string | null | undefined, nomes: Map<string, string | null>): string | null {
  if (!id) return null;
  const nome = (nomes.get(id) ?? "").trim();
  return nome.length > 0 ? nome : id;
}

async function lerCargaF2(
  admin: ClienteBanco,
  organizationId: string,
  cargaId: string,
): Promise<CargaF2Row> {
  const nexusId = await resolverCargaNexusId(admin, organizationId, cargaId);
  const { data, error } = await admin
    .from("shipments")
    .select("id, numero, status, motorista_nome, rota_versao, started_at")
    .eq("id", nexusId)
    .eq("organization_id", organizationId)
    .maybeSingle();
  if (error) throw new CargaIndisponivelP4Error();
  if (!data) throw new CargaNaoEncontradaP4Error();
  const row = data as unknown as Record<string, unknown>;
  return {
    id: String(row.id),
    numero: typeof row.numero === "number" ? row.numero : 0,
    status: typeof row.status === "string" ? row.status : "montando",
    motorista_nome: typeof row.motorista_nome === "string" ? row.motorista_nome : null,
    rota_versao: typeof row.rota_versao === "number" ? row.rota_versao : 0,
    started_at: typeof row.started_at === "string" ? row.started_at : null,
  };
}

async function lerAvisosDaCarga(
  admin: ClienteBanco,
  organizationId: string,
  cargaId: string,
): Promise<Array<{ status: string; last_error: string | null }>> {
  const { data, error } = await admin
    .from("shipment_notices")
    .select("status, last_error")
    .eq("organization_id", organizationId)
    .eq("shipment_id", cargaId);
  if (error) throw new CargaIndisponivelP4Error();
  return ((data ?? []) as unknown as Array<Record<string, unknown>>).map((r) => ({
    status: typeof r.status === "string" ? r.status : "pendente",
    last_error: typeof r.last_error === "string" ? r.last_error : null,
  }));
}

// -----------------------------------------------------------------------------
// AD-P4.1-04 — aviso WhatsApp e publicação da carga (gate fail-closed)
// -----------------------------------------------------------------------------

export async function carregarAvisoWhatsappP4(input: {
  organizationId: string;
  cargaId: string;
  admin?: ClienteBanco;
}): Promise<{ carga: CargaF2Row; aviso: AvisoWhatsapp | null }> {
  const admin = input.admin ?? createAdminClient();
  const carga = await lerCargaF2(admin, input.organizationId, input.cargaId);
  const avisos = await lerAvisosDaCarga(admin, input.organizationId, carga.id);
  const primeira = carga.started_at == null && carga.status === "montando";
  const aviso = montarAvisoWhatsappP4_1({
    primeiraPublicacao: primeira,
    avisos,
  });
  return { carga, aviso };
}

export async function carregarPublicacaoCargaP4(input: {
  organizationId: string;
  cargaId: string;
  admin?: ClienteBanco;
}): Promise<{ carga: CargaF2Row; publicacao: PublicacaoCargaP4_1 }> {
  const admin = input.admin ?? createAdminClient();
  const carga = await lerCargaF2(admin, input.organizationId, input.cargaId);
  const cargaNexusId = carga.id;
  const { painel } = await carregarPainelSeparacao({
    organizationId: input.organizationId,
    cargaId: cargaNexusId,
    admin,
  });
  const avisos = await lerAvisosDaCarga(admin, input.organizationId, cargaNexusId);
  const primeira = carga.started_at == null && carga.status === "montando";
  const gate = montarGatePublicacaoCargaP4_1({
    carga: {
      status: carga.status,
      motorista_nome: carga.motorista_nome,
      rota_versao: carga.rota_versao,
    },
    itensSeparacao: painel.itens.map((i) => ({
      order_id: i.order_id,
      numero: i.numero,
      status: i.status,
    })),
    selecionados: painel.total,
    limite: LIMITE_SELECAO_PEDIDOS,
  });
  const aviso = montarAvisoWhatsappP4_1({
    primeiraPublicacao: primeira,
    avisos,
  });
  return {
    carga,
    publicacao: publicacaoCargaP4_1Schema.parse({
      status: carga.status,
      versao: carga.rota_versao,
      primeira_publicacao: primeira,
      gate,
      aviso_whatsapp: aviso,
    }),
  };
}

export async function publicarCargaP4(input: {
  organizationId: string;
  usuarioId: string;
  cargaId: string;
  versao: number;
  requestId: string;
  rota: string;
  admin?: ClienteBanco;
  avisar?: typeof avisarClientesDaCarga;
}): Promise<{ carga: CargaF2Row; publicacao: PublicacaoCargaP4_1; avisados: number }> {
  const admin = input.admin ?? createAdminClient();
  const carga = await lerCargaF2(admin, input.organizationId, input.cargaId);
  const cargaNexusId = carga.id;
  if (carga.status !== "montando") {
    throw new CargaEstadoConflitoP4Error(carga.status);
  }
  const { painel } = await carregarPainelSeparacao({
    organizationId: input.organizationId,
    cargaId: cargaNexusId,
    admin,
  });
  const gate = montarGatePublicacaoCargaP4_1({
    carga: {
      status: carga.status,
      motorista_nome: carga.motorista_nome,
      rota_versao: carga.rota_versao,
    },
    itensSeparacao: painel.itens.map((i) => ({
      order_id: i.order_id,
      numero: i.numero,
      status: i.status,
    })),
    selecionados: painel.total,
    limite: LIMITE_SELECAO_PEDIDOS,
    versaoInformada: input.versao,
  });
  if (!gate.liberado) {
    const soVersao = gate.pendencias.every((p) => p.regra === "versao");
    if (soVersao) {
      throw new CargaEstadoConflitoP4Error(carga.status, gate.pendencias);
    }
    throw new GatePublicacaoP4Error(gate.pendencias);
  }

  const agora = new Date().toISOString();
  const { data: atualizadas, error: erroUpdate } = await admin
    .from("shipments")
    .update({ status: "em_rota", started_at: agora, started_by: input.usuarioId })
    .eq("id", cargaNexusId)
    .eq("organization_id", input.organizationId)
    .eq("status", "montando")
    .eq("rota_versao", input.versao)
    .select("id");
  if (erroUpdate) throw new CargaIndisponivelP4Error();
  if (!Array.isArray(atualizadas) || atualizadas.length === 0) {
    throw new CargaEstadoConflitoP4Error("atualizada");
  }
  const { error: erroItens } = await admin
    .from("shipment_orders")
    .update({ status: "em_rota" })
    .eq("shipment_id", cargaNexusId)
    .eq("organization_id", input.organizationId)
    .eq("status", "na_carga");
  if (erroItens) {
    // Compensação sem migration: a carga não pode ficar em_rota com itens
    // ainda na_carga se o segundo UPDATE falhar (CAS reverso pela mesma org/ator).
    try {
      await admin
        .from("shipments")
        .update({ status: "montando", started_at: null, started_by: null })
        .eq("id", cargaNexusId)
        .eq("organization_id", input.organizationId)
        .eq("status", "em_rota")
        .eq("started_by", input.usuarioId);
    } catch {
      // A falha original continua sendo o erro devolvido (503).
    }
    throw new CargaIndisponivelP4Error();
  }

  await audit({
    action: "shipment.rota.iniciada",
    organizationId: input.organizationId,
    actorUserId: input.usuarioId,
    resourceType: "shipments",
    resourceId: cargaNexusId,
    requestId: input.requestId,
    metadata: {
      rota: input.rota,
      origem: "bff_p4_1",
      versao: carga.rota_versao,
      primeira_publicacao: true,
    },
  });

  const orderIds = [...new Set(painel.itens.map((i) => i.order_id))];
  const avisar = input.avisar ?? avisarClientesDaCarga;
  let avisados = 0;
  try {
    const res = await avisar(admin as unknown as SupabaseClient, {
      organizationId: input.organizationId,
      shipmentId: cargaNexusId,
      orderIds,
    });
    avisados = typeof res?.avisados === "number" ? res.avisados : 0;
  } catch {
    // Best-effort por contrato: aviso NÃO desfaz a publicação já confirmada.
    avisados = 0;
  }

  const depois = await carregarPublicacaoCargaP4({
    organizationId: input.organizationId,
    cargaId: cargaNexusId,
    admin,
  });
  return { ...depois, avisados };
}

// -----------------------------------------------------------------------------
// AD-P4.1-05 — endereços/CNEFE/"é aqui" e mapa same-origin
// -----------------------------------------------------------------------------

interface ParadaComDestinoP4 {
  destinationId: string;
  orderIds: string[];
  endereco: string;
  destino: DestinoEnderecoP4;
}

interface DestinoBancoP4 extends DestinoEnderecoP4 {
  id: string;
  endereco: string | null;
  latitude: number | null;
  longitude: number | null;
}

function numeroOuNull(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

async function carregarParadasComDestinoP4(
  admin: ClienteBanco,
  organizationId: string,
  cargaId: string,
): Promise<ParadaComDestinoP4[]> {
  const { data: itens, error: erroItens } = await admin
    .from("shipment_orders")
    .select("order_id, destination_id, sequencia")
    .eq("organization_id", organizationId)
    .eq("shipment_id", cargaId)
    .order("sequencia", { ascending: true });
  if (erroItens) throw new CargaIndisponivelP4Error();
  const linhas = (itens ?? []) as unknown as Array<Record<string, unknown>>;
  const porDestino = new Map<string, { orderIds: string[]; sequencia: number }>();
  const todosOrderIds: string[] = [];
  for (const linha of linhas) {
    const orderId = typeof linha.order_id === "string" ? linha.order_id : null;
    const destinationId =
      typeof linha.destination_id === "string" ? linha.destination_id : null;
    if (orderId) todosOrderIds.push(orderId);
    if (!orderId || !destinationId) continue;
    const atual = porDestino.get(destinationId) ?? {
      orderIds: [],
      sequencia: typeof linha.sequencia === "number" ? linha.sequencia : 0,
    };
    if (!atual.orderIds.includes(orderId)) atual.orderIds.push(orderId);
    porDestino.set(destinationId, atual);
  }
  if (porDestino.size === 0) return [];

  const ids = [...porDestino.keys()];
  const destinosRes = await coletarEmLotes<Record<string, unknown>>(ids, async (lote) => {
    const r = await admin
      .from("shipment_destinations")
      .select(
        "id, endereco, numero, complemento, bairro, cidade, uf, cep, latitude, longitude, " +
          "geo_status, geo_fonte, geo_precisao_m, entrada_confirmada_em, entrada_confirmada_por",
      )
      .eq("organization_id", organizationId)
      .in("id", lote);
    return {
      data: (r.data ?? null) as unknown as Record<string, unknown>[] | null,
      error: r.error,
    };
  });
  if (destinosRes.error) throw new CargaIndisponivelP4Error();
  const destinos = new Map<string, DestinoBancoP4>();
  for (const raw of destinosRes.data) {
    const r = raw as Record<string, unknown>;
    if (typeof r.id !== "string") continue;
    destinos.set(r.id, {
      id: r.id,
      endereco: typeof r.endereco === "string" ? r.endereco : null,
      latitude: numeroOuNull(r.latitude),
      longitude: numeroOuNull(r.longitude),
      geo_status: typeof r.geo_status === "string" ? r.geo_status : null,
      geo_fonte: typeof r.geo_fonte === "string" ? r.geo_fonte : null,
      entrada_confirmada_em:
        typeof r.entrada_confirmada_em === "string" ? r.entrada_confirmada_em : null,
      entrada_confirmada_por:
        typeof r.entrada_confirmada_por === "string" ? r.entrada_confirmada_por : null,
    });
  }

  // Fallback de endereço: snapshot do destino → endereço do pedido → cadastro
  // do contato (mesma precedência de `enderecoDaEntrega`).
  const pedidosRes = todosOrderIds.length
    ? await coletarEmLotes<Record<string, unknown>>(todosOrderIds, (lote) =>
        admin
          .from("commercial_orders")
          .select("id, endereco_entrega, contact_id, cliente_documento, cliente_nome")
          .eq("organization_id", organizationId)
          .in("id", lote),
      )
    : { data: [] as Record<string, unknown>[], error: null };
  if (pedidosRes.error) throw new CargaIndisponivelP4Error();
  // Ids da zona (`order_...`) via correspondência `pedido_comercial`, incluídos
  // em `order_ids` junto com o UUID Nexus para a UI filtrar pelo id que já tem.
  const zonaPorNexus = new Map<string, string>();
  if (todosOrderIds.length > 0) {
    const corrRes = await coletarEmLotes<Record<string, unknown>>(
      [...new Set(todosOrderIds)],
      (lote) =>
        admin
          .from("expedicao_correspondencia")
          .select("nexus_id, fleetbase_id")
          .eq("organization_id", organizationId)
          .eq("entidade", "pedido_comercial")
          .in("nexus_id", lote),
    );
    if (corrRes.error) throw new CargaIndisponivelP4Error();
    for (const raw of corrRes.data) {
      const r = raw as Record<string, unknown>;
      if (typeof r.nexus_id === "string" && typeof r.fleetbase_id === "string") {
        zonaPorNexus.set(r.nexus_id, r.fleetbase_id);
      }
    }
  }
  const pedidos = pedidosRes.data as Array<{
    id?: string;
    endereco_entrega?: string | null;
    contact_id?: string | null;
    cliente_documento?: string | null;
    cliente_nome?: string | null;
  }>;
  const contatos = await carregarContatosDaEntrega(
    admin as unknown as SupabaseClient,
    organizationId,
    pedidos,
  );
  const pedidoPorId = new Map(pedidos.map((p) => [String(p.id), p]));

  const paradas: ParadaComDestinoP4[] = [];
  for (const [destinationId, grupo] of porDestino) {
    const destino = destinos.get(destinationId);
    if (!destino) continue;
    let endereco = (destino.endereco ?? "").trim();
    if (!endereco) {
      for (const orderId of grupo.orderIds) {
        const pedido = pedidoPorId.get(orderId);
        if (!pedido) continue;
        const achado = enderecoDaEntrega(pedido, contatos);
        if (achado && achado.trim().length > 0) {
          endereco = achado.trim();
          break;
        }
      }
    }
    if (!endereco) continue;
    const orderIds = [...grupo.orderIds];
    for (const orderId of grupo.orderIds) {
      const zona = zonaPorNexus.get(orderId);
      if (zona && !orderIds.includes(zona)) orderIds.push(zona);
    }
    paradas.push({
      destinationId,
      orderIds,
      endereco,
      destino,
    });
  }
  paradas.sort((a, b) => {
    const sa = porDestino.get(a.destinationId)?.sequencia ?? 0;
    const sb = porDestino.get(b.destinationId)?.sequencia ?? 0;
    return sa - sb || a.destinationId.localeCompare(b.destinationId);
  });
  return paradas;
}

async function geocodificarParadasFaltantesP4(
  paradas: readonly ParadaComDestinoP4[],
  chave: string | null,
): Promise<Map<string, ResultadoGeocodificacaoGoogleP4>> {
  const resultado = new Map<string, ResultadoGeocodificacaoGoogleP4>();
  if (!chave) return resultado;
  const faltam = paradas
    .filter((p) => p.destino.latitude == null || p.destino.longitude == null)
    .slice(0, 50);
  // Concorrência limitada: no máximo 5 chamadas simultâneas ao provedor.
  for (let i = 0; i < faltam.length; i += 5) {
    const lote = faltam.slice(i, i + 5);
    const respostas = await Promise.all(
      lote.map(async (p) => ({
        id: p.destinationId,
        r: await geocodificarEnderecoGoogleP4({ endereco: p.endereco, chave }),
      })),
    );
    for (const { id, r } of respostas) {
      if (r) resultado.set(id, r);
    }
  }
  return resultado;
}

/**
 * Polilinha da rota salva da carga (`shipments.rota_geojson`), escopada à
 * organização. Sem rota/vazia/inválida → `[]` (mapa sem traço). Erro de leitura
 * propaga como indisponível (mesmo tratamento dos demais selects da carga).
 */
async function lerGeometriaRotaCargaP4(
  admin: ClienteBanco,
  organizationId: string,
  cargaNexusId: string,
): Promise<[number, number][]> {
  const { data, error } = await admin
    .from("shipments")
    .select("rota_geojson")
    .eq("id", cargaNexusId)
    .eq("organization_id", organizationId)
    .maybeSingle();
  if (error) throw new CargaIndisponivelP4Error();
  return normalizarGeometriaRotaP4((data as { rota_geojson?: unknown } | null)?.rota_geojson ?? null);
}

export async function carregarEnderecosCargaP4(input: {
  organizationId: string;
  cargaId: string;
  admin?: ClienteBanco;
  chaveGoogle?: string | null;
  resolverNomes?: ResolvedorNomesP4;
}): Promise<{ carga: CargaF2Row; enderecos: EnderecosCargaP4_1 }> {
  const admin = input.admin ?? createAdminClient();
  const carga = await lerCargaF2(admin, input.organizationId, input.cargaId);
  const cargaNexusId = carga.id;
  const paradas = await carregarParadasComDestinoP4(
    admin,
    input.organizationId,
    cargaNexusId,
  );
  const chave = input.chaveGoogle === undefined ? chaveGoogleServidor() : input.chaveGoogle;
  const geocodificados = await geocodificarParadasFaltantesP4(paradas, chave);
  const nomes = await resolverNomesSeguro(
    paradas.map((p) => p.destino.entrada_confirmada_por),
    input.resolverNomes,
  );
  // O mapa do envelope é o MESMO resultado (com cache TTL) servido por
  // `/mapa`: provedor/degradado só dizem Google quando o Static Maps respondeu;
  // caso contrário o envelope já declara OSM degradado (sem contradição).
  const rota = await lerGeometriaRotaCargaP4(admin, input.organizationId, cargaNexusId);
  // O rótulo do pino é o índice 1..N da parada em `itens` (spec Design C-04):
  // parada sem coordenada continua numerada e o pino dela não existe — parada
  // 1 e 3 com coordenada, parada 2 sem → pinos "1" e "3", nunca "1" e "2".
  const pontosRotulados: PontoMapaP4[] = paradas.flatMap((p, indice) => {
    const g = geocodificados.get(p.destinationId);
    const lat = g?.latitude ?? p.destino.latitude;
    const lng = g?.longitude ?? p.destino.longitude;
    if (lat == null || lng == null || !Number.isFinite(lat) || !Number.isFinite(lng)) return [];
    return [{ latitude: lat, longitude: lng, rotulo: String(indice + 1) }];
  });
  const mapaServido = await gerarMapaDaCargaP4({
    pontos: pontosRotulados,
    rota,
    chave,
    cargaId: cargaNexusId,
  });
  const mapa: MapaP4_1 = montarMapaP4_1({
    cargaId: cargaNexusId,
    provedor: mapaServido.provedor,
    degradado: mapaServido.degradado,
    motivoDegradacao: mapaServido.motivoDegradacao,
  });
  const itens = paradas.map((p) => {
    const endereco = montarEnderecoP4_1({
      endereco: p.endereco,
      destino: p.destino,
      mapa,
      google: geocodificados.get(p.destinationId) ?? null,
      entradaConfirmadaPorNome: p.destino.entrada_confirmada_por
        ? (nomes.get(p.destino.entrada_confirmada_por) ?? null)
        : null,
    });
    return paradaEnderecoP4_1Schema.parse({
      destination_id: p.destinationId,
      order_ids: p.orderIds,
      endereco,
    });
  });
  return {
    carga,
    enderecos: enderecosCargaP4_1Schema.parse({ total: itens.length, itens }),
  };
}

export async function servirMapaCargaP4(input: {
  organizationId: string;
  cargaId: string;
  admin?: ClienteBanco;
  chaveGoogle?: string | null;
}): Promise<{ carga: CargaF2Row; mapa: MapaServidoP4 }> {
  const admin = input.admin ?? createAdminClient();
  const carga = await lerCargaF2(admin, input.organizationId, input.cargaId);
  const cargaNexusId = carga.id;
  const paradas = await carregarParadasComDestinoP4(
    admin,
    input.organizationId,
    cargaNexusId,
  );
  const chave = input.chaveGoogle === undefined ? chaveGoogleServidor() : input.chaveGoogle;
  const geocodificados = await geocodificarParadasFaltantesP4(paradas, chave);
  const rota = await lerGeometriaRotaCargaP4(admin, input.organizationId, cargaNexusId);
  const pontos: PontoMapaP4[] = [];
  // Mesmo índice 1..N de `/enderecos.itens`: parada sem coordenada mantém o
  // número na lista e não vira pino (pinos 1 e 3, não 1 e 2).
  paradas.forEach((p, indice) => {
    const g = geocodificados.get(p.destinationId);
    const lat = g?.latitude ?? p.destino.latitude;
    const lng = g?.longitude ?? p.destino.longitude;
    if (lat == null || lng == null || !Number.isFinite(lat) || !Number.isFinite(lng)) return;
    pontos.push({ latitude: lat, longitude: lng, rotulo: String(indice + 1) });
  });
  const mapa = await gerarMapaDaCargaP4({
    pontos,
    rota,
    chave,
    cargaId: cargaNexusId,
  });
  return { carga, mapa };
}

// -----------------------------------------------------------------------------
// AD-P4.1-07 — fechamento de caixa, conciliação e PDFs
// -----------------------------------------------------------------------------

export async function carregarFechamentoCargaP4(input: {
  organizationId: string;
  cargaId: string;
  admin?: ClienteBanco;
  resolverNomes?: ResolvedorNomesP4;
}): Promise<{ carga: CargaF2Row; fechamento: FechamentoP4_1 }> {
  const admin = input.admin ?? createAdminClient();
  const cargaNexusId = await resolverCargaNexusId(admin, input.organizationId, input.cargaId);
  const cargaLegado = await lerCarga(
    admin as unknown as SupabaseClient,
    input.organizationId,
    cargaNexusId,
  );
  if (!cargaLegado) throw new CargaNaoEncontradaP4Error();

  let montado: Awaited<ReturnType<typeof montarFechamento>>;
  try {
    montado = await montarFechamento(
      admin as unknown as SupabaseClient,
      input.organizationId,
      cargaLegado,
    );
  } catch {
    throw new CargaIndisponivelP4Error();
  }

  const { data: fechoRow, error: erroFecho } = await admin
    .from("shipment_closings")
    .select("conferente_user_id")
    .eq("organization_id", input.organizationId)
    .eq("shipment_id", cargaNexusId)
    .maybeSingle();
  if (erroFecho) throw new CargaIndisponivelP4Error();
  const conferenteUserId =
    fechoRow && typeof (fechoRow as Record<string, unknown>).conferente_user_id === "string"
      ? ((fechoRow as Record<string, unknown>).conferente_user_id as string)
      : null;

  const { data: auditoriaConciliacao } = await admin
    .from("api_audit_log")
    .select("created_at, actor_user_id")
    .eq("organization_id", input.organizationId)
    .eq("resource_type", "shipments")
    .eq("resource_id", cargaNexusId)
    .eq("action", "shipment.conciliado")
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  const conciliadoRow = auditoriaConciliacao as Record<string, unknown> | null;
  const conciliadoEm =
    conciliadoRow && typeof conciliadoRow.created_at === "string"
      ? conciliadoRow.created_at
      : null;
  const conciliadoActorId =
    conciliadoRow && typeof conciliadoRow.actor_user_id === "string"
      ? conciliadoRow.actor_user_id
      : null;

  const nomes = await resolverNomesSeguro(
    [conferenteUserId, conciliadoActorId],
    input.resolverNomes,
  );
  const fechamento = montarFechamentoP4_1({
    cargaId: cargaNexusId,
    paradas: montado.paradas.map((p) => ({
      order_id: p.order_id,
      numero: p.numero,
      total_cents: p.total_cents,
      conferido: p.conferido,
    })),
    fechamento: montado.fechamento
      ? {
          linhas: montado.fechamento.linhas,
          conta: montado.fechamento.conta,
          conferente_nome: montado.fechamento.conferente_nome,
          conferido_em: montado.fechamento.conferido_em,
          observacao: montado.fechamento.observacao,
        }
      : null,
    conferidoPor: nomeOuId(conferenteUserId, nomes),
    conciliadoEm,
    conciliadoPor: conciliadoEm ? nomeOuId(conciliadoActorId, nomes) : null,
  });

  return {
    carga: {
      id: cargaLegado.id,
      numero: cargaLegado.numero,
      status: cargaLegado.status,
      motorista_nome: cargaLegado.motorista_nome,
      rota_versao: 0,
      started_at: null,
    },
    fechamento,
  };
}

export async function gravarFechamentoCargaP4(input: {
  organizationId: string;
  usuarioId: string;
  cargaId: string;
  linhas: LinhasDoCaixa;
  conferidos: string[];
  conferenteNome?: string | null;
  observacao?: string | null;
  requestId: string;
  rota: string;
  admin?: ClienteBanco;
  resolverNomes?: ResolvedorNomesP4;
}): Promise<{ carga: CargaF2Row; fechamento: FechamentoP4_1 }> {
  const admin = input.admin ?? createAdminClient();
  const cargaNexusId = await resolverCargaNexusId(admin, input.organizationId, input.cargaId);
  const cargaLegado = await lerCarga(
    admin as unknown as SupabaseClient,
    input.organizationId,
    cargaNexusId,
  );
  if (!cargaLegado) throw new CargaNaoEncontradaP4Error();

  const { data: itens, error: erroItens } = await admin
    .from("shipment_orders")
    .select("id, order_id")
    .eq("organization_id", input.organizationId)
    .eq("shipment_id", cargaNexusId);
  if (erroItens) throw new CargaIndisponivelP4Error();
  const mapaOrderParaItem = new Map<string, string>();
  for (const raw of (itens ?? []) as unknown as Array<Record<string, unknown>>) {
    if (typeof raw.order_id === "string" && typeof raw.id === "string") {
      mapaOrderParaItem.set(raw.order_id, raw.id);
    }
  }
  const conferidosUnicos = [...new Set(input.conferidos)];
  for (const orderId of conferidosUnicos) {
    if (!mapaOrderParaItem.has(orderId)) {
      throw new ValidacaoP4Error("Uma das paradas não pertence a esta carga.", {
        order_id: orderId,
      });
    }
  }
  if (conferidosUnicos.length === 0) {
    throw new ValidacaoP4Error("O fechamento exige ao menos uma parada conferida.", {
      avisos: ["Nenhuma parada foi conferida."],
    });
  }

  let montado: Awaited<ReturnType<typeof montarFechamento>>;
  try {
    montado = await montarFechamento(
      admin as unknown as SupabaseClient,
      input.organizationId,
      cargaLegado,
    );
  } catch {
    throw new CargaIndisponivelP4Error();
  }

  const linhas = linhasDoCaixaSchema.parse(input.linhas);
  const legado = linhasDoCaixaParaLegado(linhas);
  const conta = contaDoCaixa(legado, montado.resumo.aCobrar);
  const avisos = avisosDoFechamento(conta, conferidosUnicos.length, montado.paradas.length);
  if (avisos.some((a) => a.nivel === "erro")) {
    throw new ValidacaoP4Error("O fechamento não pode ser gravado.", {
      avisos: avisos.map((a) => a.texto),
    });
  }

  const agora = new Date().toISOString();
  const { error: erroUpsert } = await admin.from("shipment_closings").upsert(
    {
      organization_id: input.organizationId,
      shipment_id: cargaNexusId,
      linhas: linhasCompletas(legado),
      entradas_cents: conta.entradas_cents,
      saidas_cents: conta.saidas_cents,
      liquido_cents: conta.liquido_cents,
      esperado_cents: conta.esperado_cents,
      diferenca_cents: conta.diferenca_cents,
      conferente_nome: input.conferenteNome?.trim() || null,
      conferente_user_id: input.usuarioId,
      conferido_em: agora,
      observacao: input.observacao?.trim() || null,
      updated_at: agora,
    },
    { onConflict: "shipment_id" },
  );
  if (erroUpsert) throw new CargaIndisponivelP4Error();

  const { error: erroDesmarca } = await admin
    .from("shipment_orders")
    .update({ conferido: false })
    .eq("organization_id", input.organizationId)
    .eq("shipment_id", cargaNexusId);
  if (erroDesmarca) throw new CargaIndisponivelP4Error();
  const idsMarcados = conferidosUnicos
    .map((orderId) => mapaOrderParaItem.get(orderId))
    .filter((id): id is string => Boolean(id));
  if (idsMarcados.length > 0) {
    const { error: erroMarca } = await admin
      .from("shipment_orders")
      .update({ conferido: true })
      .eq("organization_id", input.organizationId)
      .eq("shipment_id", cargaNexusId)
      .in("id", idsMarcados);
    if (erroMarca) throw new CargaIndisponivelP4Error();
  }

  await audit({
    action: "shipment.fechamento_salvo",
    organizationId: input.organizationId,
    actorUserId: input.usuarioId,
    resourceType: "shipments",
    resourceId: cargaNexusId,
    requestId: input.requestId,
    metadata: {
      rota: input.rota,
      carga: cargaLegado.numero,
      conferidas: conferidosUnicos.length,
      paradas: montado.paradas.length,
      entradas_cents: conta.entradas_cents,
      saidas_cents: conta.saidas_cents,
      liquido_cents: conta.liquido_cents,
      esperado_cents: conta.esperado_cents,
      diferenca_cents: conta.diferenca_cents,
      bate: conta.bate,
    },
  });

  return carregarFechamentoCargaP4({
    organizationId: input.organizationId,
    cargaId: cargaNexusId,
    admin,
    resolverNomes: input.resolverNomes,
  });
}

export interface ConfirmacaoConciliacaoP4Input {
  order_id: string;
  pago: boolean;
  valor_recebido_cents?: number | null;
  pago_em?: string | null;
  meio_pagamento?: string | null;
  observacao?: string | null;
}

export async function conciliarCargaP4(input: {
  organizationId: string;
  usuarioId: string;
  cargaId: string;
  confirmacoes: ConfirmacaoConciliacaoP4Input[];
  requestId: string;
  rota: string;
  admin?: ClienteBanco;
  registrarPagamentoFn?: typeof registrarPagamento;
}): Promise<{ carga: CargaF2Row; conciliacao: ConciliacaoP4_1 }> {
  const admin = input.admin ?? createAdminClient();
  if (input.confirmacoes.length === 0) {
    throw new ValidacaoP4Error("Informe ao menos uma confirmação para conciliar.", {
      confirmacoes: "lista vazia",
    });
  }
  const carga = await lerCargaF2(admin, input.organizationId, input.cargaId);
  const cargaNexusId = carga.id;
  if (carga.status !== "concluida") {
    throw new CargaEstadoConflitoP4Error(carga.status);
  }

  const { data: auditoriaAnterior } = await admin
    .from("api_audit_log")
    .select("id")
    .eq("organization_id", input.organizationId)
    .eq("resource_type", "shipments")
    .eq("resource_id", cargaNexusId)
    .eq("action", "shipment.conciliado")
    .limit(1)
    .maybeSingle();
  const jaConciliada = Boolean(auditoriaAnterior);

  const { data: itens, error: erroItens } = await admin
    .from("shipment_orders")
    .select("order_id")
    .eq("organization_id", input.organizationId)
    .eq("shipment_id", cargaNexusId);
  if (erroItens) throw new CargaIndisponivelP4Error();
  const ids = [
    ...new Set(
      ((itens ?? []) as unknown as Array<Record<string, unknown>>)
        .map((i) => i.order_id)
        .filter((v): v is string => typeof v === "string"),
    ),
  ];
  if (ids.length === 0) {
    return {
      carga,
      conciliacao: conciliarP4Vazio(jaConciliada),
    };
  }
  const idsSet = new Set(ids);
  for (const c of input.confirmacoes) {
    if (!idsSet.has(c.order_id)) {
      throw new ValidacaoP4Error("Pedido não pertence a esta carga.", {
        order_id: c.order_id,
      });
    }
  }

  const { data: pedidosRes, error: erroPedidos } = await admin
    .from("commercial_orders")
    .select("id, numero, cliente_nome, total_cents, status")
    .eq("organization_id", input.organizationId)
    .in("id", ids);
  if (erroPedidos) throw new CargaIndisponivelP4Error();
  const pedidos = ((pedidosRes ?? []) as unknown as Array<Record<string, unknown>>).map(
    (p) => ({
      id: String(p.id),
      numero: typeof p.numero === "number" ? p.numero : 0,
      cliente_nome: typeof p.cliente_nome === "string" ? p.cliente_nome : "",
      total_cents: typeof p.total_cents === "number" ? p.total_cents : Number(p.total_cents ?? 0),
      status: typeof p.status === "string" ? p.status : "",
    }),
  );
  if (pedidos.length !== ids.length) throw new CargaIndisponivelP4Error();

  const { data: recebiveisRes, error: erroRecebiveis } = await admin
    .from("financial_receivables")
    .select("id, order_id, valor_original_cents, status")
    .eq("organization_id", input.organizationId)
    .in("order_id", ids);
  if (erroRecebiveis) throw new CargaIndisponivelP4Error();
  const recebiveis = (recebiveisRes ?? []) as unknown as Array<Record<string, unknown>>;
  const recvIds = recebiveis
    .map((r) => (typeof r.id === "string" ? r.id : null))
    .filter((id): id is string => Boolean(id));
  const recebidoPorRecebivel = new Map<string, number>();
  if (recvIds.length > 0) {
    const { data: pagamentos, error: erroPagamentos } = await admin
      .from("financial_payments")
      .select("receivable_id, valor_cents")
      .eq("organization_id", input.organizationId)
      .in("receivable_id", recvIds);
    if (erroPagamentos) throw new CargaIndisponivelP4Error();
    for (const p of (pagamentos ?? []) as unknown as Array<Record<string, unknown>>) {
      const rid = typeof p.receivable_id === "string" ? p.receivable_id : null;
      if (!rid) continue;
      recebidoPorRecebivel.set(
        rid,
        (recebidoPorRecebivel.get(rid) ?? 0) + Number(p.valor_cents ?? 0),
      );
    }
  }
  const recebivelPorPedido = new Map<string, RecebivelDoPedido>();
  for (const r of recebiveis) {
    const orderId = typeof r.order_id === "string" ? r.order_id : null;
    const rid = typeof r.id === "string" ? r.id : null;
    if (!orderId || !rid) continue;
    recebivelPorPedido.set(orderId, {
      id: rid,
      valor_original_cents: Number(r.valor_original_cents ?? 0),
      valor_recebido_cents: recebidoPorRecebivel.get(rid) ?? 0,
      status: typeof r.status === "string" ? r.status : "aberto",
      vencimento: null,
    });
  }

  const hoje = new Date().toISOString().slice(0, 10);
  const confirmacoes: ConfirmacaoDoRecebimento[] = input.confirmacoes.map((c) => ({
    pedidoId: c.order_id,
    pago: c.pago,
    valorRecebidoCents: c.valor_recebido_cents ?? null,
    pagoEm: c.pago_em ?? null,
    meioPagamento: c.meio_pagamento ?? null,
    observacao: c.observacao ?? null,
  }));
  const decisoes = conciliarFechamentoDeCarga(
    pedidos as PedidoDoRomaneio[],
    recebivelPorPedido,
    confirmacoes,
    hoje,
  );
  const registrar = input.registrarPagamentoFn ?? registrarPagamento;
  const numeroPorPedido = new Map(pedidos.map((p) => [p.id, p.numero]));
  const linhas: Array<{
    order_id: string;
    numero: string;
    resultado: "baixado" | "em_aberto";
    valor_cents: number | null;
    motivo: string;
    saldo_restante_cents: number | null;
  }> = [];
  for (const d of decisoes) {
    const numero = numeroDoPedido(numeroPorPedido.get(d.pedidoId) ?? 0);
    if (d.tipo === "baixa") {
      const resultado = await registrar(admin as unknown as SupabaseClient, {
        orgId: input.organizationId,
        receivableId: d.recebivelId,
        valorCents: d.valorCents,
        pagoEm: d.pagoEm,
        forma: d.meioPagamento,
        observacao: d.observacao,
        chave: chaveDaBaixa(carga.id, d.pedidoId),
        criadoPor: input.usuarioId,
        hojeIso: new Date().toISOString(),
      });
      if (resultado.ok) {
        linhas.push({
          order_id: d.pedidoId,
          numero,
          resultado: "baixado",
          valor_cents: d.valorCents,
          motivo: textoDoMotivo(d.motivo),
          saldo_restante_cents: 0,
        });
      } else {
        linhas.push({
          order_id: d.pedidoId,
          numero,
          resultado: "em_aberto",
          valor_cents: null,
          // Nunca interpola o erro interno do serviço no texto devolvido.
          motivo: "Não foi possível registrar o recebimento.",
          saldo_restante_cents: d.valorCents,
        });
      }
      continue;
    }
    linhas.push({
      order_id: d.pedidoId,
      numero,
      resultado: "em_aberto",
      valor_cents: null,
      motivo: textoDoMotivo(d.motivo),
      saldo_restante_cents: d.saldoRestanteCents ?? null,
    });
  }

  const conciliacao = montarConciliacaoP4_1({ jaConciliada, linhas });
  // Só registra o ato de conciliação quando houve ao menos uma baixa efetiva;
  // nada confirmado/pago não pode marcar a carga como conciliada.
  if (conciliacao.baixados > 0) {
    await audit({
      action: "shipment.conciliado",
      organizationId: input.organizationId,
      actorUserId: input.usuarioId,
      resourceType: "shipments",
      resourceId: cargaNexusId,
      requestId: input.requestId,
      metadata: {
        rota: input.rota,
        carga: carga.numero,
        baixados: conciliacao.baixados,
        em_aberto: conciliacao.em_aberto,
        total_baixado_cents: conciliacao.total_baixado_cents,
      },
    });
  }
  return { carga, conciliacao: conciliacaoP4_1Schema.parse(conciliacao) };
}

function conciliarP4Vazio(jaConciliada: boolean): ConciliacaoP4_1 {
  return conciliacaoP4_1Schema.parse({
    ja_conciliada: jaConciliada,
    baixados: 0,
    em_aberto: 0,
    total_baixado_cents: 0,
    linhas: [],
  });
}

export async function gerarRomaneioPdfP4(input: {
  organizationId: string;
  usuarioId: string;
  cargaId: string;
  requestId: string;
  rota: string;
  admin?: ClienteBanco;
}): Promise<{ nome: string; buffer: Buffer }> {
  const admin = input.admin ?? createAdminClient();
  const cargaNexusId = await resolverCargaNexusId(admin, input.organizationId, input.cargaId);
  const { data: cargaData, error: erroCarga } = await admin
    .from("shipments")
    .select("numero, placa, veiculo_tipo, motorista_nome")
    .eq("id", cargaNexusId)
    .eq("organization_id", input.organizationId)
    .maybeSingle();
  if (erroCarga) throw new CargaIndisponivelP4Error();
  if (!cargaData) throw new CargaNaoEncontradaP4Error();
  const carga = cargaData as unknown as {
    numero: number;
    placa: string | null;
    veiculo_tipo: string | null;
    motorista_nome: string | null;
  };

  const [{ data: org }, { data: itens, error: erroItens }] = await Promise.all([
    admin
      .from("organizations")
      .select("display_name, legal_name")
      .eq("id", input.organizationId)
      .maybeSingle(),
    admin
      .from("shipment_orders")
      .select("sequencia, status, order_id")
      .eq("organization_id", input.organizationId)
      .eq("shipment_id", cargaNexusId)
      .order("sequencia"),
  ]);
  if (erroItens) throw new CargaIndisponivelP4Error();
  const linhasItens = (itens ?? []) as unknown as Array<{
    sequencia: number;
    status: string;
    order_id: string;
  }>;
  const ids = linhasItens.map((i) => i.order_id);
  interface LinhaPedido {
    id: string;
    numero: number;
    cliente_nome: string;
    endereco_entrega: string | null;
    contact_id: string | null;
    cliente_documento: string | null;
    total_cents: number;
    condicao_pagamento: string | null;
    created_at: string | null;
  }
  const pedidos: Record<string, LinhaPedido> = {};
  const itensPorPedido: Record<string, ItemDaParada[]> = {};
  if (ids.length > 0) {
    const [{ data: pedidosRes, error: erroPedidos }, { data: itensPedidos, error: erroItensPed }] =
      await Promise.all([
        admin
          .from("commercial_orders")
          .select(
            "id, numero, cliente_nome, endereco_entrega, contact_id, cliente_documento, total_cents, condicao_pagamento, created_at",
          )
          .eq("organization_id", input.organizationId)
          .in("id", ids),
        admin
          .from("commercial_order_items")
          .select("order_id, produto_codigo, produto_nome, quantidade, posicao, preco_unit_cents, product_id")
          .eq("organization_id", input.organizationId)
          .in("order_id", ids)
          .order("posicao"),
      ]);
    if (erroPedidos || erroItensPed) throw new CargaIndisponivelP4Error();
    for (const p of (pedidosRes ?? []) as unknown as LinhaPedido[]) pedidos[p.id] = p;
    const itensLista = (itensPedidos ?? []) as unknown as Array<{
      order_id: string;
      produto_codigo: string;
      produto_nome: string;
      quantidade: number;
      preco_unit_cents: number | null;
      product_id: string | null;
    }>;
    const idsProdutos = [
      ...new Set(itensLista.map((i) => i.product_id).filter((v): v is string => Boolean(v))),
    ];
    const pesos: Record<string, number> = {};
    if (idsProdutos.length > 0) {
      const { data: prods } = await admin
        .from("catalog_products")
        .select("id, peso_bruto_kg")
        .eq("organization_id", input.organizationId)
        .in("id", idsProdutos);
      for (const pr of (prods ?? []) as unknown as Array<{
        id: string;
        peso_bruto_kg: number | null;
      }>) {
        if (pr.peso_bruto_kg != null) pesos[pr.id] = pr.peso_bruto_kg;
      }
    }
    for (const it of itensLista) {
      const lista = itensPorPedido[it.order_id] ?? [];
      lista.push({
        codigo: it.produto_codigo,
        nome: it.produto_nome,
        quantidade: it.quantidade,
        preco_unit_cents: it.preco_unit_cents,
        peso_kg: it.product_id ? (pesos[it.product_id] ?? null) : null,
      });
      itensPorPedido[it.order_id] = lista;
    }
  }
  const contatos = await carregarContatosDaEntrega(
    admin as unknown as SupabaseClient,
    input.organizationId,
    Object.values(pedidos),
  );
  const o = (org ?? {}) as unknown as { display_name: string | null; legal_name: string | null };
  const buffer = await renderRomaneioPdf(
    { nome: o.legal_name ?? o.display_name ?? "Empresa" },
    {
      numero: carga.numero,
      placa: carga.placa,
      veiculo_tipo: carga.veiculo_tipo,
      motorista_nome: carga.motorista_nome,
      paradas: linhasItens.map((i) => {
        const ped = pedidos[i.order_id];
        return {
          sequencia: i.sequencia,
          numero: ped?.numero ?? 0,
          cliente_nome: ped ? nomeDaEntrega(ped, contatos) || "—" : "—",
          endereco_entrega: ped ? enderecoDaEntrega(ped, contatos) : null,
          cidade: ped ? cidadeDaEntrega(ped, contatos) : null,
          total_cents: ped?.total_cents ?? 0,
          status: i.status,
          condicao_pagamento: ped?.condicao_pagamento ?? null,
          emissao: ped?.created_at ?? null,
          itens: itensPorPedido[i.order_id] ?? [],
        };
      }),
    },
  );
  await audit({
    action: "shipment.romaneio_gerado",
    organizationId: input.organizationId,
    actorUserId: input.usuarioId,
    resourceType: "shipments",
    resourceId: cargaNexusId,
    requestId: input.requestId,
    metadata: { rota: input.rota, carga: carga.numero },
  });
  const nome = `romaneio-${numeroDaCarga(carga.numero).replace(/\s+/g, "-").toLowerCase()}.pdf`;
  return { nome, buffer };
}

export async function gerarFechamentoPdfP4(input: {
  organizationId: string;
  usuarioId: string;
  cargaId: string;
  requestId: string;
  rota: string;
  admin?: ClienteBanco;
}): Promise<{ nome: string; buffer: Buffer }> {
  const admin = input.admin ?? createAdminClient();
  const cargaNexusId = await resolverCargaNexusId(admin, input.organizationId, input.cargaId);
  const carga = await lerCarga(
    admin as unknown as SupabaseClient,
    input.organizationId,
    cargaNexusId,
  );
  if (!carga) throw new CargaNaoEncontradaP4Error();
  let payload: Awaited<ReturnType<typeof montarFechamento>>;
  try {
    payload = await montarFechamento(
      admin as unknown as SupabaseClient,
      input.organizationId,
      carga,
    );
  } catch {
    throw new CargaIndisponivelP4Error();
  }
  const { data: org } = await admin
    .from("organizations")
    .select("display_name, legal_name")
    .eq("id", input.organizationId)
    .maybeSingle();
  const o = (org ?? {}) as unknown as { display_name: string | null; legal_name: string | null };
  const buffer = await renderFechamentoPdf(
    { nome: o.legal_name ?? o.display_name ?? "Empresa" },
    payload,
  );
  await audit({
    action: "shipment.fechamento_pdf_gerado",
    organizationId: input.organizationId,
    actorUserId: input.usuarioId,
    resourceType: "shipments",
    resourceId: cargaNexusId,
    requestId: input.requestId,
    metadata: { rota: input.rota, carga: carga.numero },
  });
  const nome = `fechamento-${numeroDaCarga(carga.numero).replace(/\s+/g, "-").toLowerCase()}.pdf`;
  return { nome, buffer };
}

// -----------------------------------------------------------------------------
// AD-P4.1-08 — timeline da carga (auditoria + estado, rótulos humanos)
// -----------------------------------------------------------------------------

function isoValido(valor: unknown): string | null {
  if (typeof valor !== "string") return null;
  const d = new Date(valor);
  return Number.isFinite(d.getTime()) ? d.toISOString() : null;
}

export async function carregarTimelineCargaP4(input: {
  organizationId: string;
  cargaId: string;
  admin?: ClienteBanco;
  resolverNomes?: ResolvedorNomesP4;
}): Promise<{ eventos: EventoP4_1[]; cargaId: string }> {
  const admin = input.admin ?? createAdminClient();
  const cargaNexusId = await resolverCargaNexusId(admin, input.organizationId, input.cargaId);

  const { data: cargaData, error: erroCarga } = await admin
    .from("shipments")
    .select(
      "id, numero, status, created_at, created_by, started_at, started_by, finished_at, " +
        "rota_versao, rota_versao_confirmada, rota_confirmada_em",
    )
    .eq("id", cargaNexusId)
    .eq("organization_id", input.organizationId)
    .maybeSingle();
  if (erroCarga) throw new CargaIndisponivelP4Error();
  if (!cargaData) throw new CargaNaoEncontradaP4Error();
  type CargaRow = {
    id: string;
    numero: number;
    status: string;
    created_at: string;
    created_by?: string | null;
    started_at: string | null;
    started_by?: string | null;
    finished_at: string | null;
    rota_versao: number;
    rota_versao_confirmada: number | null;
    rota_confirmada_em: string | null;
  };
  const carga = cargaData as unknown as CargaRow;

  const [itensRes, provasRes, fechamentosRes, avisosRes] = await Promise.all([
    admin
      .from("shipment_orders")
      .select("id, order_id, status, separado_em, separado_por, entregue_em, entregue_lat, entregue_lng, motivo, destination_id")
      .eq("organization_id", input.organizationId)
      .eq("shipment_id", cargaNexusId)
      .order("sequencia"),
    admin
      .from("shipment_proofs")
      .select("id, order_id, created_at, created_by")
      .eq("organization_id", input.organizationId)
      .eq("shipment_id", cargaNexusId)
      .order("created_at"),
    admin
      .from("shipment_closings")
      .select("id, conferido_em, updated_at, conferente_user_id")
      .eq("organization_id", input.organizationId)
      .eq("shipment_id", cargaNexusId),
    admin
      .from("shipment_notices")
      .select("id, order_id, status, sent_at, created_at, updated_at, last_error")
      .eq("organization_id", input.organizationId)
      .eq("shipment_id", cargaNexusId),
  ]);
  if (itensRes.error || provasRes.error || fechamentosRes.error || avisosRes.error) {
    throw new CargaIndisponivelP4Error();
  }
  type ItemRow = {
    id: string;
    order_id: string;
    status: string;
    separado_em: string | null;
    separado_por?: string | null;
    entregue_em: string | null;
    entregue_lat?: number | null;
    entregue_lng?: number | null;
    motivo?: string | null;
    destination_id?: string | null;
  };
  const itens = (itensRes.data ?? []) as unknown as ItemRow[];
  const provas = (provasRes.data ?? []) as unknown as Array<{
    id: string;
    order_id: string;
    created_at: string;
    created_by?: string | null;
  }>;
  const fechamentos = (fechamentosRes.data ?? []) as unknown as Array<{
    id: string;
    conferido_em: string | null;
    updated_at: string | null;
    conferente_user_id?: string | null;
  }>;
  const avisos = (avisosRes.data ?? []) as unknown as Array<{
    id: string;
    order_id: string;
    status: string;
    sent_at: string | null;
    created_at: string | null;
    updated_at: string | null;
    last_error: string | null;
  }>;

  const idsDestinos = [
    ...new Set(
      itens
        .map((i) => i.destination_id)
        .filter((v): v is string => typeof v === "string" && v.length > 0),
    ),
  ];
  const [destinosRes, eventLogRes] = await Promise.all([
    idsDestinos.length > 0
      ? coletarEmLotes<Record<string, unknown>>(idsDestinos, (lote) =>
          admin
            .from("shipment_destinations")
            .select("id, entrada_confirmada_em, entrada_confirmada_por")
            .eq("organization_id", input.organizationId)
            .in("id", lote),
        )
      : Promise.resolve({ data: [] as Record<string, unknown>[], error: null }),
    idsDestinos.length > 0
      ? coletarEmLotes<Record<string, unknown>>(idsDestinos, (lote) =>
          admin
            .from("event_log")
            .select("id, created_at, event_type, entity_kind, entity_id, payload")
            .eq("organization_id", input.organizationId)
            .eq("event_type", "shipment.geocode_requested")
            .eq("entity_kind", "shipment_destination")
            .in("entity_id", lote)
            .order("created_at", { ascending: true })
            .order("id", { ascending: true }),
        )
      : Promise.resolve({ data: [] as Record<string, unknown>[], error: null }),
  ]);
  if (destinosRes.error || eventLogRes.error) throw new CargaIndisponivelP4Error();
  const destinos = (destinosRes.data ?? []) as unknown as Array<{
    id: string;
    entrada_confirmada_em: string | null;
    entrada_confirmada_por?: string | null;
  }>;
  const eventLog = (eventLogRes.data ?? []) as unknown as Array<{
    id: string;
    created_at: string;
    event_type: string;
    entity_kind: string;
    entity_id: string | null;
    payload?: unknown;
  }>;

  // Auditoria lida com o service role e filtrada por organização + recursos da
  // carga; a projeção passa pelo mesmo saneador da timeline (sem PII/payload).
  const itemIds = itens.map((i) => i.id);
  const proofIds = provas.map((p) => p.id);
  const auditoriaQueries: Array<PromiseLike<{ data: Record<string, unknown>[] | null; error: unknown }>> =
    [
      admin
        .from("api_audit_log")
        .select("id, created_at, action, resource_type, resource_id, actor_user_id, metadata")
        .eq("organization_id", input.organizationId)
        .eq("resource_type", "shipments")
        .eq("resource_id", cargaNexusId)
        .order("created_at", { ascending: true })
        .limit(500),
    ];
  if (itemIds.length > 0) {
    auditoriaQueries.push(
      coletarEmLotes<Record<string, unknown>>(itemIds, (lote) =>
        admin
          .from("api_audit_log")
          .select("id, created_at, action, resource_type, resource_id, actor_user_id, metadata")
          .eq("organization_id", input.organizationId)
          .eq("resource_type", "shipment_orders")
          .in("resource_id", lote)
          .order("created_at", { ascending: true }),
      ),
    );
  }
  if (proofIds.length > 0) {
    auditoriaQueries.push(
      coletarEmLotes<Record<string, unknown>>(proofIds, (lote) =>
        admin
          .from("api_audit_log")
          .select("id, created_at, action, resource_type, resource_id, actor_user_id, metadata")
          .eq("organization_id", input.organizationId)
          .eq("resource_type", "shipment_proofs")
          .in("resource_id", lote)
          .order("created_at", { ascending: true }),
      ),
    );
  }
  const auditoriaPartes = await Promise.all(auditoriaQueries);
  if (auditoriaPartes.some((p) => p.error)) throw new CargaIndisponivelP4Error();
  const auditoriaPorId = new Map<string, Record<string, unknown>>();
  for (const parte of auditoriaPartes) {
    for (const row of parte.data ?? []) {
      const id = typeof row.id === "string" ? row.id : null;
      if (id) auditoriaPorId.set(id, row);
    }
  }
  const auditoriaRows = [...auditoriaPorId.values()].sort((a, b) => {
    const ta = isoValido(a.created_at) ?? "";
    const tb = isoValido(b.created_at) ?? "";
    return ta.localeCompare(tb);
  });
  const auditActorIds = auditoriaRows
    .map((r) => (typeof r.actor_user_id === "string" ? r.actor_user_id : null))
    .filter((v): v is string => Boolean(v));

  const nomes = await resolverNomesSeguro(
    [
      carga.created_by,
      carga.started_by,
      ...itens.map((i) => i.separado_por),
      ...destinos.map((d) => d.entrada_confirmada_por),
      ...provas.map((p) => p.created_by),
      ...fechamentos.map((f) => f.conferente_user_id),
      ...auditActorIds,
    ],
    input.resolverNomes,
  );

  const eventosAuditoria = auditoriaRows.flatMap((row) => {
    const id = typeof row.id === "string" ? row.id : null;
    const em = isoValido(row.created_at);
    const tipo = typeof row.action === "string" ? row.action : null;
    if (!id || !em || !tipo) return [];
    const actorId = typeof row.actor_user_id === "string" ? row.actor_user_id : null;
    const nome = actorId ? (nomes.get(actorId) ?? null) : null;
    return [
      {
        id,
        em,
        tipo,
        ator: { user_id: actorId, nome },
        resource: {
          tipo: typeof row.resource_type === "string" ? row.resource_type : null,
          id: typeof row.resource_id === "string" ? row.resource_id : null,
        },
        detalhes: sanitizarDetalhes(row.metadata),
      },
    ];
  });

  const resultado = montarTimelineDaCarga({
    carga: carga as unknown as Parameters<typeof montarTimelineDaCarga>[0]["carga"],
    itens: itens as unknown as Parameters<typeof montarTimelineDaCarga>[0]["itens"],
    destinos: destinos as unknown as Parameters<typeof montarTimelineDaCarga>[0]["destinos"],
    provas: provas as unknown as Parameters<typeof montarTimelineDaCarga>[0]["provas"],
    fechamentos:
      fechamentos as unknown as Parameters<typeof montarTimelineDaCarga>[0]["fechamentos"],
    avisos: avisos.map((a) => ({
      id: a.id,
      order_id: a.order_id,
      status: a.status,
      sent_at: a.sent_at,
    })),
    auditoria: {
      eventos: eventosAuditoria,
      total: eventosAuditoria.length,
      primeiro_em: eventosAuditoria[0]?.em ?? null,
    },
    eventLog: eventLog as unknown as Parameters<typeof montarTimelineDaCarga>[0]["eventLog"],
    fontes: [...FONTES_TIMELINE],
    limite: 200,
    ordem: "asc",
  });

  // A timeline legada só projeta o aviso ENVIADO; aqui o bloco cobre também
  // enfileirado/falhou com o motivo (sem telefone/PII).
  const eventosBase: EventoTimeline[] = resultado.eventos.filter(
    (e) => !e.id.startsWith("estado:aviso_enviado:"),
  );
  const eventosAviso: EventoTimeline[] = [];
  for (const a of avisos) {
    const criadoEm = isoValido(a.created_at) ?? isoValido(a.updated_at);
    if (criadoEm) {
      eventosAviso.push({
        id: `estado:aviso_enfileirado:${a.id}`,
        em: criadoEm,
        tipo: "aviso_whatsapp_enfileirado",
        fonte: "estado",
        ator: { user_id: null, nome: null },
        resource: { tipo: "shipment_notices", id: a.id },
        local: null,
        evidencia: null,
        detalhes: { order_id: a.order_id },
      });
    }
    const enviadoEm = isoValido(a.sent_at);
    if (enviadoEm) {
      eventosAviso.push({
        id: `estado:aviso_enviado:${a.id}`,
        em: enviadoEm,
        tipo: "aviso_whatsapp_enviado",
        fonte: "estado",
        ator: { user_id: null, nome: null },
        resource: { tipo: "shipment_notices", id: a.id },
        local: null,
        evidencia: null,
        detalhes: { order_id: a.order_id },
      });
    }
    if (a.status === "falhou") {
      const falhouEm = isoValido(a.updated_at) ?? criadoEm;
      if (falhouEm) {
        eventosAviso.push({
          id: `estado:aviso_falhou:${a.id}`,
          em: falhouEm,
          tipo: "aviso_whatsapp_falhou",
          fonte: "estado",
          ator: { user_id: null, nome: null },
          resource: { tipo: "shipment_notices", id: a.id },
          local: null,
          evidencia: null,
          detalhes: {
            order_id: a.order_id,
            ...(sanitizarMotivoAvisoP4(a.last_error)
              ? { motivo: sanitizarMotivoAvisoP4(a.last_error) }
              : {}),
          },
        });
      }
    }
  }
  const todos = [...eventosBase, ...eventosAviso].sort((a, b) => {
    const ta = Date.parse(a.em);
    const tb = Date.parse(b.em);
    if (Number.isFinite(ta) && Number.isFinite(tb) && ta !== tb) return ta - tb;
    return a.id.localeCompare(b.id);
  });
  const eventos = todos
    .slice(0, 200)
    .map((e) => montarEventoP4_1(e, { nomesPorUserId: nomes }))
    .filter((e): e is NonNullable<typeof e> => e !== null);
  return { cargaId: cargaNexusId, eventos };
}
