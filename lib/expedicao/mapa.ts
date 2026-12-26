/**
 * MAPA AGREGADO DAS CARGAS ATIVAS (B1-1 / F1).
 *
 * Leitura pura, aditiva e paginada: uma lista curta de cargas (`status`
 * `montando`/`em_rota`) com paradas agrupadas por destino, rotas salvas, última
 * posição do motorista, contagens, gate Google Maps e exceções do despacho.
 *
 * REGRAS QUE VALEM AQUI:
 *  - nenhuma regra nova de rota/parada/gate: reusa `agruparParadas`,
 *    `avaliarGateGoogle`/`checkParaGate`/`motivoBloqueioGoogle` e
 *    `calcularExcecoesDoDespacho` (uma única chamada para o conjunto);
 *  - nenhuma escrita, nenhum service role, nenhum cálculo de geometria;
 *  - `organization_id` explícito em TODA tabela, mesmo com a RLS do chamador;
 *  - segunda onda em lote (sem N+1 e sem `.in()` gigante — lotes de 100);
 *  - ponteiro de publicação é da F3: na F1 devolve `null` ("não registrado")
 *    sem confundir com `shipment_route_versions.ativa`.
 */
import { enderecoEmLinha } from "@/lib/contacts/endereco-em-linha";
import { linhaComRua } from "@/lib/expedicao/endereco-da-entrega";
import {
  type CargaParaExcecao,
  type ExcecaoDoDespacho,
  type ItemParaExcecao,
  calcularExcecoesDoDespacho,
} from "@/lib/expedicao/excecoes-do-despacho";
import {
  type GateGoogle,
  type GoogleCheck,
  avaliarGateGoogle,
  checkParaGate,
  motivoBloqueioGoogle,
} from "@/lib/expedicao/google-checks";
import { termosDeBusca } from "@/lib/api/busca";
import { buscarIdsDeCargasPorTermos, termoLiteralDeFiltro } from "@/lib/api/expedicao-lista";
import type { FiltrosDoMapa } from "@/lib/api/expedicao-lista";
import {
  camposFaltandoDoEndereco,
  motivoDaGeocodificacao,
  partesEfetivas,
} from "@/lib/rotas/geocodificacao-automatica";
import type { EntradaDoEndereco } from "@/lib/rotas/entradas";
import {
  agruparParadas,
  type ItemDaCargaParaParada,
  type ParadaDaRota,
} from "@/lib/rotas/paradas";
import { coletarEmLotes } from "@/lib/supabase/consultas-em-lote";
import type { createClient } from "@/lib/supabase/server";

type Supabase = Awaited<ReturnType<typeof createClient>>;

export interface CargaDoMapaRow {
  id: string;
  numero: number;
  status: string;
  placa: string | null;
  veiculo_tipo: string | null;
  motorista_nome: string | null;
  created_at: string;
  updated_at: string;
  started_at: string | null;
  finished_at: string | null;
  rota_versao: number;
  rota_versao_confirmada: number | null;
  rota_confirmada_em: string | null;
  rota_geojson: { geometria?: unknown; [chave: string]: unknown } | null;
  rota_em: string | null;
  distancia_m: number | null;
  duracao_s: number | null;
}

const COLUNAS_MAPA =
  "id, numero, status, placa, veiculo_tipo, motorista_nome, created_at, updated_at, " +
  "started_at, finished_at, rota_versao, rota_versao_confirmada, rota_confirmada_em, " +
  "rota_geojson, rota_em, distancia_m, duracao_s";

interface ItemDaCargaRow {
  id: string;
  shipment_id: string;
  order_id: string;
  sequencia: number;
  status: string;
  separado_em: string | null;
  entregue_em: string | null;
  motivo: string | null;
  veiculo_id: string | null;
  motorista_id: string | null;
  sequencia_veiculo: number | null;
  janela_inicio: string | null;
  janela_fim: string | null;
  destination_id: string | null;
}

interface PedidoRow {
  id: string;
  numero: number;
  cliente_nome: string;
  contact_id: string | null;
  endereco_entrega: string | null;
  total_cents: number;
}

interface ContatoRow {
  id: string;
  display_name: string | null;
  name: string | null;
  phone_number: string | null;
  logradouro: string | null;
  numero_end: string | null;
  complemento: string | null;
  bairro: string | null;
  cidade: string | null;
  uf: string | null;
  cep: string | null;
  latitude: number | null;
  longitude: number | null;
  geo_status: string | null;
  geo_fonte: string | null;
}

interface DestinoRow {
  id: string;
  endereco: string | null;
  numero: string | null;
  complemento: string | null;
  bairro: string | null;
  cidade: string | null;
  uf: string | null;
  cep: string | null;
  latitude: number | null;
  longitude: number | null;
  geo_status: string | null;
  geo_fonte: string | null;
  geo_precisao_m: number | null;
  entrada_id: string | null;
  entrada_confirmada_em: string | null;
}

interface EntradaRow {
  id: string;
  referencia: string | null;
  marcado_em: string;
  confirmacoes: number;
  confirmado_em: string | null;
}

interface VersaoRotaRow {
  id: string;
  shipment_id: string;
  versao: number;
  algoritmo?: string | null;
  veiculos: unknown;
  distancia_m: number | null;
  duracao_s: number | null;
  tempo_execucao_ms?: number | null;
  criado_em?: string | null;
}

interface PosicaoRow {
  shipment_id: string;
  latitude: number;
  longitude: number;
  precisao_m: number | null;
  em: string;
}

export interface UltimaPosicao {
  latitude: number;
  longitude: number;
  precisao_m: number | null;
  em: string;
}

export interface RotaDoMapa {
  veiculo_id: string | null;
  placa: string | null;
  motorista_nome: string | null;
  geometria: number[][] | null;
  distancia_m: number | null;
  duracao_s: number | null;
  versao: number;
  publicada: boolean | null;
  origem: "distribuicao_ativa" | "rota_geojson";
}

export interface PedidoDaParadaDoMapa {
  order_id: string;
  numero: number;
  status: string;
  total_cents: number;
  separado_em: string | null;
}

export interface ParadaDoMapa {
  chave: string;
  destination_id: string | null;
  shipment_order_ids: string[];
  sequencia: number;
  veiculo_id: string | null;
  motorista_id: string | null;
  sequencia_veiculo: number | null;
  cliente_nome: string;
  endereco: string | null;
  cidade: string | null;
  uf: string | null;
  latitude: number | null;
  longitude: number | null;
  geo_status: string;
  geo_fonte: string | null;
  geo_precisao_m: number | null;
  campos_faltando: string[];
  geo_motivo: string | null;
  status: string;
  entregue_em: string | null;
  motivo: string | null;
  entrada: EntradaDoEndereco | null;
  google_check_status: string;
  google_check_bloqueio: boolean;
  pedidos: PedidoDaParadaDoMapa[];
}

export interface ContagensDoMapa {
  paradas: number;
  pedidos: number;
  separadas: number;
  pendentes: number;
  entregues: number;
  devolvidas: number;
  com_comprovante: number;
  google_checks_bloqueados: number;
}

export interface ExcecaoDaCarga {
  chave: string;
  rotulo: string;
  urgente: boolean;
}

export interface CargaDoMapa {
  id: string;
  numero: number;
  status: string;
  placa: string | null;
  veiculo_tipo: string | null;
  motorista_nome: string | null;
  created_at: string;
  updated_at: string;
  started_at: string | null;
  finished_at: string | null;
  rota_versao: number;
  /** F1: ponteiro nasce na F3 (migration 0397); `null` = não registrado. */
  rota_versao_publicada: number | null;
  rota_publicada_em: string | null;
  rota_versao_confirmada: number | null;
  rota_confirmada_em: string | null;
  ultima_posicao: UltimaPosicao | null;
  rotas: RotaDoMapa[];
  paradas: ParadaDoMapa[];
  google_checks: { gate: GateGoogle };
  contagens: ContagensDoMapa;
  excecoes: ExcecaoDaCarga[];
}

export interface ResultadoMapa {
  cargas: CargaDoMapa[];
  total: number;
  erro: string | null;
}

/**
 * Status da parada derivado dos pedidos (a parada não é tabela; não há estado
 * novo): todos entregues = entregue; alguém no portão = em atendimento; algum
 * devolvido = devolvido; algum em rota (ou parcialmente entregue) = em rota;
 * senão ainda na carga.
 */
export function statusDaParada(statuses: readonly string[]): string {
  if (statuses.length === 0) return "na_carga";
  if (statuses.every((s) => s === "entregue")) return "entregue";
  if (statuses.some((s) => s === "em_atendimento")) return "em_atendimento";
  if (statuses.some((s) => s === "devolvido")) return "devolvido";
  if (statuses.some((s) => s === "em_rota" || s === "entregue")) return "em_rota";
  return "na_carga";
}

/**
 * Geometria/atribuição para o mapa. O snapshot ativo (`shipment_route_versions`)
 * vence a geometria da carga; `publicada` só existe quando o ponteiro real
 * (`rota_versao_publicada`) existir — na F1 ele é sempre null, e a UI rotula.
 */
export function montarRotasDoMapa({
  carga,
  versaoAtiva,
  rotaVersaoPublicada,
}: {
  carga: Pick<
    CargaDoMapaRow,
    "placa" | "motorista_nome" | "rota_geojson" | "rota_versao" | "distancia_m" | "duracao_s"
  >;
  versaoAtiva: VersaoRotaRow | null;
  rotaVersaoPublicada: number | null;
}): RotaDoMapa[] {
  const publicadaDe = (versao: number): boolean | null =>
    rotaVersaoPublicada == null ? null : versao <= rotaVersaoPublicada;

  const veiculos = versaoAtiva?.veiculos;
  if (versaoAtiva && Array.isArray(veiculos) && veiculos.length > 0) {
    return (veiculos as unknown as Record<string, unknown>[])
      .filter((v): v is Record<string, unknown> => v != null && typeof v === "object")
      .map((v) => ({
        veiculo_id: typeof v.veiculo_id === "string" ? v.veiculo_id : null,
        placa: typeof v.placa === "string" ? v.placa : null,
        motorista_nome: typeof v.motorista_nome === "string" ? v.motorista_nome : null,
        geometria: Array.isArray(v.geometria) ? (v.geometria as number[][]) : null,
        distancia_m: typeof v.distancia_m === "number" ? v.distancia_m : null,
        duracao_s: typeof v.duracao_s === "number" ? v.duracao_s : null,
        versao: versaoAtiva.versao,
        publicada: publicadaDe(versaoAtiva.versao),
        origem: "distribuicao_ativa" as const,
      }));
  }

  const geojson = carga.rota_geojson;
  const geometria =
    geojson && Array.isArray(geojson.geometria) && geojson.geometria.length > 0
      ? (geojson.geometria as number[][])
      : null;
  if (!geometria) return [];
  return [
    {
      veiculo_id: null,
      placa: carga.placa,
      motorista_nome: carga.motorista_nome,
      geometria,
      distancia_m: carga.distancia_m,
      duracao_s: carga.duracao_s,
      versao: carga.rota_versao,
      publicada: publicadaDe(carga.rota_versao),
      origem: "rota_geojson",
    },
  ];
}

/** A entrada marcada que a parada mostra (mesma forma de `_carga.ts`). */
export function entradaDaParadaDoMapa(
  destino: DestinoRow | undefined,
  porEntrada: Map<string, EntradaRow>,
): EntradaDoEndereco | null {
  if (!destino?.entrada_id) return null;
  const memoria = porEntrada.get(destino.entrada_id);
  if (!memoria) return null;
  return { ...memoria, confirmada_em: destino.entrada_confirmada_em ?? null };
}

function contarProvasPorCarga(provas: { shipment_id: string }[]): Map<string, number> {
  const contagem = new Map<string, number>();
  for (const p of provas) contagem.set(p.shipment_id, (contagem.get(p.shipment_id) ?? 0) + 1);
  return contagem;
}

async function carregarUltimasPosicoes(
  supabase: Supabase,
  orgId: string,
  shipmentIds: string[],
): Promise<{ porCarga: Map<string, UltimaPosicao>; erro: string | null }> {
  const porCarga = new Map<string, UltimaPosicao>();
  if (shipmentIds.length === 0) return { porCarga, erro: null };

  // Lotes de 100 (teto de URL do Kong); cada lote pagina em blocos de 1000
  // porque a resposta ordenada por `em desc` do PostgREST tem teto de linhas.
  const lotes = await Promise.all(
    dividirEmLotesSeguro(shipmentIds).map(async (lote) => {
      const doLote = new Map<string, UltimaPosicao>();
      let inicio = 0;
      const tamanhoPagina = 1000;
      while (true) {
        const { data, error } = await supabase
          .from("shipment_positions")
          .select("shipment_id, latitude, longitude, precisao_m, em")
          .eq("organization_id", orgId)
          .in("shipment_id", lote)
          .order("em", { ascending: false })
          .order("id", { ascending: false })
          .range(inicio, inicio + tamanhoPagina - 1);
        if (error) return { dados: new Map<string, UltimaPosicao>(), erro: "Não foi possível ler a última posição." };
        const linhas = (data ?? []) as unknown as PosicaoRow[];
        for (const p of linhas) {
          if (doLote.has(p.shipment_id)) continue;
          doLote.set(p.shipment_id, {
            latitude: p.latitude,
            longitude: p.longitude,
            precisao_m: p.precisao_m,
            em: p.em,
          });
        }
        if (linhas.length < tamanhoPagina || doLote.size >= lote.length) break;
        inicio += tamanhoPagina;
      }
      return { dados: doLote, erro: null };
    }),
  );
  for (const r of lotes) {
    if (r.erro) return { porCarga, erro: r.erro };
    for (const [id, p] of r.dados) porCarga.set(id, p);
  }
  return { porCarga, erro: null };
}

function dividirEmLotesSeguro(ids: string[]): string[][] {
  const lotes: string[][] = [];
  for (let i = 0; i < ids.length; i += 100) lotes.push(ids.slice(i, i + 100));
  return lotes;
}

export async function carregarMapaDasCargas(
  supabase: Supabase,
  orgId: string,
  filtros: FiltrosDoMapa,
): Promise<ResultadoMapa> {
  const termosBusca = filtros.busca ? termosDeBusca(filtros.busca) : [];
  const termoCidade = termoLiteralDeFiltro(filtros.cidade);
  const termosEquipe = filtros.equipe ? termosDeBusca(filtros.equipe) : [];
  const inicio = (filtros.pagina - 1) * filtros.limite;

  let linhas: CargaDoMapaRow[];
  let total: number;

  if (termosBusca.length > 0) {
    // Busca em campos da carga × nome do cliente: o PostgREST 16 não aceita
    // caminho pontilhado dentro de `or=(...)` (PGRST100). O helper resolve cada
    // termo em duas cláusulas (top-level × `referencedTable`), une por termo e
    // intersecta entre termos; o `.in("id")` da página vai em lotes de 100.
    const correspondencia = await buscarIdsDeCargasPorTermos(
      supabase,
      {
        organizationId: orgId,
        status: filtros.status,
        de: filtros.de,
        ate: filtros.ate,
        cidade: filtros.cidade,
        equipe: filtros.equipe,
      },
      termosBusca,
    );
    if (correspondencia.erro) {
      return { cargas: [], total: 0, erro: "Não foi possível listar as cargas do mapa." };
    }
    total = correspondencia.ids.length;
    const idsDaPagina = correspondencia.ids.slice(inicio, inicio + filtros.limite);
    if (idsDaPagina.length === 0) return { cargas: [], total, erro: null };
    const paginadas = await coletarEmLotes<CargaDoMapaRow>(idsDaPagina, async (lote) => {
      const r = await supabase
        .from("shipments")
        .select(COLUNAS_MAPA)
        .eq("organization_id", orgId)
        .in("id", lote);
      return { data: (r.data ?? null) as unknown as CargaDoMapaRow[] | null, error: r.error };
    });
    if (paginadas.error) {
      return { cargas: [], total, erro: "Não foi possível listar as cargas do mapa." };
    }
    const porId = new Map(paginadas.data.map((c) => [c.id, c]));
    linhas = idsDaPagina
      .map((id) => porId.get(id))
      .filter((c): c is CargaDoMapaRow => Boolean(c));
  } else {
    const embedsPedido: string[] = [];
    if (termoCidade) embedsPedido.push("shipment_destinations!inner(cidade)");
    const select =
      embedsPedido.length > 0
        ? `${COLUNAS_MAPA}, shipment_orders!inner(${embedsPedido.join(", ")})`
        : COLUNAS_MAPA;

    let q = supabase
      .from("shipments")
      .select(select, { count: "exact" })
      .eq("organization_id", orgId)
      .in("status", filtros.status);
    if (filtros.de) q = q.gte("created_at", filtros.de);
    if (filtros.ate) q = q.lte("created_at", filtros.ate);
    if (termoCidade) {
      q = q.or(`cidade.ilike.%${termoCidade}%`, {
        referencedTable: "shipment_orders.shipment_destinations",
      });
    }
    // `equipe` casa motorista_nome OU placa, com o mesmo parsing literal da busca.
    for (const termo of termosEquipe) {
      q = q.or(`motorista_nome.ilike.%${termo}%,placa.ilike.%${termo}%`);
    }

    const { data, count, error } = await q
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .range(inicio, inicio + filtros.limite - 1);
    if (error) {
      return { cargas: [], total: 0, erro: "Não foi possível listar as cargas do mapa." };
    }

    linhas = (
      (data ?? []) as unknown as (Record<string, unknown> & { shipment_orders?: unknown })[]
    ).map(({ shipment_orders: _embeds, ...carga }) => carga as unknown as CargaDoMapaRow);
    total = count ?? linhas.length;
  }

  if (linhas.length === 0) return { cargas: [], total, erro: null };

  const idsCargas = linhas.map((c) => c.id);

  const [itensRes, versoesRes, checksRes, provasRes, posicoesRes] = await Promise.all([
    coletarEmLotes<ItemDaCargaRow>(idsCargas, async (lote) => {
      const r = await supabase
        .from("shipment_orders")
        .select(
          "id, shipment_id, order_id, sequencia, status, separado_em, entregue_em, motivo, " +
            "veiculo_id, motorista_id, sequencia_veiculo, janela_inicio, janela_fim, destination_id",
        )
        .eq("organization_id", orgId)
        .in("shipment_id", lote)
        .order("sequencia", { ascending: true });
      return { data: (r.data ?? null) as unknown as ItemDaCargaRow[] | null, error: r.error };
    }),
    coletarEmLotes<VersaoRotaRow>(idsCargas, (lote) =>
      supabase
        .from("shipment_route_versions")
        .select("id, shipment_id, versao, algoritmo, veiculos, distancia_m, duracao_s, tempo_execucao_ms, criado_em")
        .eq("organization_id", orgId)
        .eq("ativa", true)
        .in("shipment_id", lote),
    ),
    coletarEmLotes<GoogleCheck>(idsCargas, (lote) =>
      supabase
        .from("shipment_destination_google_checks")
        .select("*")
        .eq("organization_id", orgId)
        .in("shipment_id", lote),
    ),
    coletarEmLotes<{ id: string; shipment_id: string; order_id: string }>(idsCargas, (lote) =>
      supabase
        .from("shipment_proofs")
        .select("id, shipment_id, order_id")
        .eq("organization_id", orgId)
        .in("shipment_id", lote),
    ),
    carregarUltimasPosicoes(supabase, orgId, idsCargas),
  ]);

  if (itensRes.error || versoesRes.error || checksRes.error || provasRes.error || posicoesRes.erro) {
    return { cargas: [], total, erro: "Não foi possível carregar os dados do mapa." };
  }

  const itens = [...itensRes.data].sort(
    (a, b) => a.sequencia - b.sequencia || a.id.localeCompare(b.id),
  );
  const idsPedidos = [...new Set(itens.map((i) => i.order_id))];
  const idsDestinos = [...new Set(itens.map((i) => i.destination_id).filter(Boolean))] as string[];

  const [pedidosRes, destinosRes] = await Promise.all([
    coletarEmLotes<PedidoRow>(idsPedidos, (lote) =>
      supabase
        .from("commercial_orders")
        .select("id, numero, cliente_nome, contact_id, endereco_entrega, total_cents")
        .eq("organization_id", orgId)
        .in("id", lote),
    ),
    coletarEmLotes<DestinoRow>(idsDestinos, async (lote) => {
      const r = await supabase
        .from("shipment_destinations")
        .select(
          "id, endereco, numero, complemento, bairro, cidade, uf, cep, latitude, longitude, " +
            "geo_status, geo_fonte, geo_precisao_m, entrada_id, entrada_confirmada_em",
        )
        .eq("organization_id", orgId)
        .in("id", lote);
      return { data: (r.data ?? null) as unknown as DestinoRow[] | null, error: r.error };
    }),
  ]);
  if (pedidosRes.error || destinosRes.error) {
    return { cargas: [], total, erro: "Não foi possível carregar os pedidos do mapa." };
  }

  const idsContatos = [
    ...new Set(pedidosRes.data.map((p) => p.contact_id).filter(Boolean)),
  ] as string[];
  const idsEntradas = [
    ...new Set(destinosRes.data.map((d) => d.entrada_id).filter(Boolean)),
  ] as string[];

  const [contatosRes, entradasRes] = await Promise.all([
    coletarEmLotes<ContatoRow>(idsContatos, async (lote) => {
      const r = await supabase
        .from("contacts")
        .select(
          "id, display_name, name, phone_number, logradouro, numero_end, complemento, " +
            "bairro, cidade, uf, cep, latitude, longitude, geo_status, geo_fonte",
        )
        .eq("organization_id", orgId)
        .in("id", lote);
      return { data: (r.data ?? null) as unknown as ContatoRow[] | null, error: r.error };
    }),
    coletarEmLotes<EntradaRow>(idsEntradas, (lote) =>
      supabase
        .from("endereco_entradas")
        .select("id, referencia, marcado_em, confirmacoes, confirmado_em")
        .eq("organization_id", orgId)
        .in("id", lote),
    ),
  ]);
  if (contatosRes.error || entradasRes.error) {
    return { cargas: [], total, erro: "Não foi possível carregar os contatos do mapa." };
  }

  const pedidoPorId = new Map(pedidosRes.data.map((p) => [p.id, p]));
  const contatoPorId = new Map(contatosRes.data.map((c) => [c.id, c]));
  const destinoPorId = new Map(destinosRes.data.map((d) => [d.id, d]));
  const entradaPorId = new Map(entradasRes.data.map((e) => [e.id, e]));
  const versaoPorCarga = new Map<string, VersaoRotaRow>();
  for (const v of versoesRes.data) {
    const atual = versaoPorCarga.get(v.shipment_id);
    if (!atual || v.versao > atual.versao) versaoPorCarga.set(v.shipment_id, v);
  }
  const checkPorCargaDestino = new Map<string, GoogleCheck>();
  for (const c of checksRes.data) checkPorCargaDestino.set(`${c.shipment_id}|${c.destination_id}`, c);
  const provasPorCarga = contarProvasPorCarga(provasRes.data);
  const itensPorCarga = new Map<string, ItemDaCargaRow[]>();
  for (const i of itens) {
    const lista = itensPorCarga.get(i.shipment_id) ?? [];
    lista.push(i);
    itensPorCarga.set(i.shipment_id, lista);
  }

  type CargaMontada = { carga: CargaDoMapa; semCoordenada: number };
  const montadas: CargaMontada[] = [];

  for (const linha of linhas) {
    const itensDaCarga = itensPorCarga.get(linha.id) ?? [];
    const porOrderId = new Map<string, ItemDaCargaRow>();
    for (const item of itensDaCarga) porOrderId.set(item.order_id, item);

    const paraParada: ItemDaCargaParaParada[] = [];

    for (const item of itensDaCarga) {
      const pedido = pedidoPorId.get(item.order_id);
      const contato = pedido?.contact_id ? contatoPorId.get(pedido.contact_id) : undefined;
      const destino = item.destination_id ? destinoPorId.get(item.destination_id) : undefined;
      const enderecoDaParada =
        linhaComRua(destino?.endereco) ??
        linhaComRua(pedido?.endereco_entrega) ??
        (enderecoEmLinha(contato ?? null) || null);
      const camposFaltando = camposFaltandoDoEndereco(
        partesEfetivas(
          destino
            ? {
                logradouro: null,
                numero_end: destino.numero,
                bairro: destino.bairro,
                cidade: destino.cidade,
                uf: destino.uf,
                cep: destino.cep,
              }
            : {
                logradouro: contato?.logradouro ?? null,
                numero_end: contato?.numero_end ?? null,
                bairro: contato?.bairro ?? null,
                cidade: contato?.cidade ?? null,
                uf: contato?.uf ?? null,
                cep: contato?.cep ?? null,
              },
          enderecoDaParada,
        ),
      );
      const geoStatus = destino
        ? (destino.geo_status ?? "pendente")
        : (contato?.geo_status ?? "pendente");
      const googleCheck = destino
        ? (checkPorCargaDestino.get(`${linha.id}|${destino.id}`) ?? null)
        : null;

      paraParada.push({
        shipment_order_id: item.id,
        order_id: item.order_id,
        sequencia: item.sequencia,
        status: item.status,
        separado_em: item.separado_em,
        numero: pedido?.numero ?? 0,
        cliente_nome: pedido?.cliente_nome ?? "?",
        contact_id: pedido?.contact_id ?? null,
        destination_id: item.destination_id,
        contato_nome: contato ? (contato.display_name ?? contato.name) : null,
        fone: contato?.phone_number ?? null,
        endereco_entrega: enderecoDaParada,
        latitude: destino ? destino.latitude : (contato?.latitude ?? null),
        longitude: destino ? destino.longitude : (contato?.longitude ?? null),
        geo_status: geoStatus,
        geo_fonte: destino ? destino.geo_fonte : (contato?.geo_fonte ?? null),
        geo_precisao_m: destino ? destino.geo_precisao_m : null,
        campos_faltando: camposFaltando,
        geo_motivo: motivoDaGeocodificacao({ geo_status: geoStatus }, camposFaltando),
        numero_endereco: destino?.numero ?? contato?.numero_end ?? null,
        entrada: entradaDaParadaDoMapa(destino, entradaPorId),
        total_cents: pedido?.total_cents ?? 0,
        veiculo_id: item.veiculo_id,
        motorista_id: item.motorista_id,
        sequencia_veiculo: item.sequencia_veiculo,
        janela_inicio: item.janela_inicio,
        janela_fim: item.janela_fim,
        google_check_status: googleCheck?.status ?? "pendente",
        google_check: googleCheck,
      });
    }

    const paradasBase: ParadaDaRota[] = agruparParadas(paraParada);
    const paradas: ParadaDoMapa[] = paradasBase.map((p) => {
      // A ordem da parada é a menor sequência entre os pedidos que a compõem
      // (a mesma régua de `agruparParadas`, agora explícita no payload).
      let sequencia = Number.MAX_SAFE_INTEGER;
      for (const ped of p.pedidos) {
        const raw = porOrderId.get(ped.order_id);
        if (raw && raw.sequencia < sequencia) sequencia = raw.sequencia;
      }
      if (sequencia === Number.MAX_SAFE_INTEGER) sequencia = 1;

      const primeiroPedido = p.pedidos[0] ? pedidoPorId.get(p.pedidos[0].order_id) : undefined;
      const destino = p.destination_id ? destinoPorId.get(p.destination_id) : undefined;
      const contato = primeiroPedido?.contact_id
        ? contatoPorId.get(primeiroPedido.contact_id)
        : undefined;
      const idsDosPedidos = p.pedidos.map((x) => x.order_id);
      const entregues = itensDaCarga
        .filter((i) => idsDosPedidos.includes(i.order_id) && i.entregue_em)
        .map((i) => i.entregue_em as string)
        .sort();
      const motivo =
        itensDaCarga.find((i) => idsDosPedidos.includes(i.order_id) && i.motivo)?.motivo ?? null;
      const googleCheck = p.destination_id
        ? (checkPorCargaDestino.get(`${linha.id}|${p.destination_id}`) ?? null)
        : null;

      return {
        chave: p.chave,
        destination_id: p.destination_id ?? null,
        shipment_order_ids: p.pedidos.map((x) => x.shipment_order_id),
        sequencia,
        veiculo_id: p.veiculo_id ?? null,
        motorista_id: p.motorista_id ?? null,
        sequencia_veiculo: p.sequencia_veiculo ?? null,
        cliente_nome: p.cliente,
        endereco: p.endereco,
        cidade: destino?.cidade ?? contato?.cidade ?? null,
        uf: destino?.uf ?? contato?.uf ?? null,
        latitude: p.latitude,
        longitude: p.longitude,
        geo_status: p.geo_status,
        geo_fonte: p.geo_fonte,
        geo_precisao_m: p.geo_precisao_m ?? null,
        campos_faltando: p.campos_faltando ?? [],
        geo_motivo: p.geo_motivo ?? null,
        status: statusDaParada(p.pedidos.map((x) => x.status)),
        entregue_em: entregues.length > 0 ? entregues[entregues.length - 1]! : null,
        motivo,
        entrada: p.entrada ?? null,
        google_check_status: googleCheck?.status ?? p.google_check_status ?? "pendente",
        google_check_bloqueio: p.destination_id
          ? Boolean(motivoBloqueioGoogle(googleCheck ? checkParaGate(googleCheck) : undefined))
          : false,
        pedidos: p.pedidos.map((ped) => ({
          order_id: ped.order_id,
          numero: ped.numero,
          status: ped.status,
          total_cents: ped.total_cents,
          separado_em: porOrderId.get(ped.order_id)?.separado_em ?? null,
        })),
      };
    });

    const idsDestinosDaCarga = [
      ...new Set(itensDaCarga.map((i) => i.destination_id).filter(Boolean)),
    ] as string[];
    const checksDaCarga = idsDestinosDaCarga
      .map((destId) => checkPorCargaDestino.get(`${linha.id}|${destId}`))
      .filter((c): c is GoogleCheck => Boolean(c));
    const gate = avaliarGateGoogle(
      idsDestinosDaCarga,
      checksDaCarga.map((c) => checkParaGate(c)),
    );

    const rotas = montarRotasDoMapa({
      carga: linha,
      versaoAtiva: versaoPorCarga.get(linha.id) ?? null,
      rotaVersaoPublicada: null,
    });

    const pedidosDaCarga = itensDaCarga.length;
    const entregues = itensDaCarga.filter((i) => i.status === "entregue").length;
    const devolvidas = itensDaCarga.filter((i) => i.status === "devolvido").length;
    const pendentes = itensDaCarga.filter((i) =>
      ["na_carga", "em_rota", "em_atendimento"].includes(i.status),
    ).length;
    const separadas = itensDaCarga.filter((i) => Boolean(i.separado_em)).length;

    const cargaMontada: CargaDoMapa = {
      id: linha.id,
      numero: linha.numero,
      status: linha.status,
      placa: linha.placa,
      veiculo_tipo: linha.veiculo_tipo,
      motorista_nome: linha.motorista_nome,
      created_at: linha.created_at,
      updated_at: linha.updated_at,
      started_at: linha.started_at,
      finished_at: linha.finished_at,
      rota_versao: linha.rota_versao,
      rota_versao_publicada: null,
      rota_publicada_em: null,
      rota_versao_confirmada: linha.rota_versao_confirmada,
      rota_confirmada_em: linha.rota_confirmada_em,
      ultima_posicao: posicoesRes.porCarga.get(linha.id) ?? null,
      rotas,
      paradas,
      google_checks: { gate },
      contagens: {
        paradas: paradas.length,
        pedidos: pedidosDaCarga,
        separadas,
        pendentes,
        entregues,
        devolvidas,
        com_comprovante: provasPorCarga.get(linha.id) ?? 0,
        google_checks_bloqueados: gate.bloqueios.length,
      },
      excecoes: [],
    };

    const destinosSemPino = new Set<string>();
    for (const item of itensDaCarga) {
      if (!item.destination_id) continue;
      const destino = destinoPorId.get(item.destination_id);
      if (destino?.latitude != null && destino.longitude != null) continue;
      destinosSemPino.add(item.destination_id);
    }
    const semCoordenada = destinosSemPino.size;
    montadas.push({ carga: cargaMontada, semCoordenada });
  }

  // Exceções do despacho: UMA chamada para o conjunto; por carga filtra os
  // grupos cujo `cargaIds` contém o id, preservando a ordem canônica.
  const enderecosPorPedido = new Map<string, string | null>(
    pedidosRes.data.map((p) => [p.id, p.endereco_entrega]),
  );
  const cargasParaExcecao: CargaParaExcecao[] = linhas.map((c) => ({
    id: c.id,
    status: c.status,
    placa: c.placa,
    motorista_nome: c.motorista_nome,
    rota_em: c.rota_em,
    created_at: c.created_at,
  }));
  const itensParaExcecao: ItemParaExcecao[] = itens.map((i) => ({
    shipment_id: i.shipment_id,
    order_id: i.order_id,
    status: i.status,
    separado_em: i.separado_em,
  }));
  const excecoes = calcularExcecoesDoDespacho({
    cargas: cargasParaExcecao,
    itens: itensParaExcecao,
    enderecosPorPedido,
    semCoordenadaPorCarga: new Map(
      montadas.map((m) => [m.carga.id, m.semCoordenada]),
    ),
  });
  const excecoesPorCarga = new Map<string, ExcecaoDaCarga[]>();
  for (const grupo of excecoes as ExcecaoDoDespacho[]) {
    for (const cargaId of grupo.cargaIds) {
      const lista = excecoesPorCarga.get(cargaId) ?? [];
      lista.push({ chave: grupo.chave, rotulo: grupo.rotulo, urgente: grupo.urgente });
      excecoesPorCarga.set(cargaId, lista);
    }
  }
  for (const m of montadas) {
    m.carga.excecoes = excecoesPorCarga.get(m.carga.id) ?? [];
  }

  return { cargas: montadas.map((m) => m.carga), total, erro: null };
}
