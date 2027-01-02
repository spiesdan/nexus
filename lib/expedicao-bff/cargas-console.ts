/**
 * Cargas da Expedição para o console (Recorte 1 — Fase 1 SOMENTE LEITURA).
 *
 * Fonte de verdade: o MESMO schema Nexus usado pela tela antiga e pelo BFF
 * P4.1 (`shipments`, `shipment_orders`, `commercial_orders`, `contacts`).
 * O tenant vem SÓ da sessão de console (`organizationId`); toda query é
 * filtrada por ele mesmo usando o client administrativo.
 *
 * - Lista: paginada (`pagina`/`por_pagina`, teto cumulativo de 200 linhas) com
 *   `count: "exact"`, status estrito, período em `created_at` na janela do dia
 *   em `America/Sao_Paulo`, busca por número, ordem `created_at desc, id desc`.
 * - Detalhe: aceita UUID Nexus (ou id de correspondência `manifest_...`),
 *   devolve cabeçalho da carga + itens no contrato canônico `PedidoNaCarga`
 *   (cliente resolvido pelo contato com fallback no snapshot) + resumos de
 *   itens/rota/publicação. Id inválido/inexistente/outra org → `null` (404
 *   uniforme no handler).
 * - Rota: leitura pura do mesmo conteúdo de `GET /api/v1/shipments/[id]/rota`
 *   (reusa `carregarCargaComParadas`), para o mapa/rota do console; sem
 *   roteirizador (`POST otimizar`/`distribuir`) — isso é P2-B.
 *
 * Sem log de query/corpo/PII. Sem escrita, sem migration.
 */
import type { NextRequest, NextResponse } from "next/server";

import { fail } from "@/lib/api/wrappers";
import { extremosDoPeriodo, FUSO_PADRAO, janelaDoDia } from "@/lib/comercial/janela-do-dia";
import { nomeDeExibicao } from "@/lib/contacts/nome-de-exibicao";
import { SEM_NOME } from "@/lib/contacts/rotulo-do-contato";
import { env } from "@/lib/env";
import {
  COLUNAS_DA_CARGA,
  STATUS_DA_CARGA,
  type PedidoNaCarga,
  type StatusDaCarga,
} from "@/lib/schemas/expedicao";
import { createAdminClient } from "@/lib/supabase/admin";
import { coletarEmLotes } from "@/lib/supabase/consultas-em-lote";
import type { createClient } from "@/lib/supabase/server";
import { carregarCargaComParadas } from "@/app/api/v1/shipments/[id]/rota/_carga";

import {
  CargaIndisponivelP4Error,
  CargaNaoEncontradaP4Error,
  resolverCargaNexusId,
} from "./p4-1-cargas";

export const CARGAS_CONSOLE_QUERY_KEYS = [
  "status",
  "de",
  "ate",
  "busca",
  "pagina",
  "por_pagina",
] as const;

export const CARGAS_CONSOLE_HEADERS: Readonly<Record<string, string>> = {
  "Cache-Control": "no-store, private",
  Pragma: "no-cache",
  "X-Content-Type-Options": "nosniff",
};

export const TETO_LEITURA_CARGAS_CONSOLE = 200;
export const POR_PAGINA_CARGAS_PADRAO = 50;
export const POR_PAGINA_CARGAS_MAX = 100;
export const PAGINA_CARGAS_PADRAO = 1;

const DATA_RE = /^\d{4}-\d{2}-\d{2}$/;
const INTEIRO_RE = /^[1-9][0-9]*$/;
const BUSCA_NUMERO_RE = /^(?:carga\s*)?#?(\d{1,9})$/i;

const CAMPOS_DA_CARGA = COLUNAS_DA_CARGA.split(",").map((campo) => campo.trim());
const CAMPOS_LISTA_CARGA = [
  ...CAMPOS_DA_CARGA,
  "rota_em",
  "rota_versao",
  "started_at",
  "finished_at",
  "saida_prevista",
] as const;
const COLUNAS_LISTA_CARGA = CAMPOS_LISTA_CARGA.join(", ");

const CAMPOS_DETALHE_CARGA = [
  "id",
  "numero",
  "status",
  "placa",
  "veiculo_tipo",
  "motorista_nome",
  "origem_endereco",
  "origem_lat",
  "origem_lng",
  "retornar_origem",
  "tempo_parada_min",
  "distancia_m",
  "duracao_s",
  "rota_em",
  "rota_versao",
  "rota_versao_confirmada",
  "rota_confirmada_em",
  "saida_prevista",
  "started_at",
  "started_by",
  "finished_at",
  "created_at",
  "updated_at",
] as const;
// `rota_geojson` só é lido para derivar `rota.tem_geometria` (a geometria em si
// sai por `GET /cargas/:id/rota`); nunca é devolvido no detalhe/resumo.
const COLUNAS_DETALHE_CARGA = [...CAMPOS_DETALHE_CARGA, "rota_geojson"].join(", ");

const CAMPOS_ITEM = [
  "id",
  "order_id",
  "sequencia",
  "status",
  "separado_em",
  "reconferir_em",
  "reconferir_motivo",
] as const;
const COLUNAS_ITEM = CAMPOS_ITEM.join(", ");

const CAMPOS_PEDIDO = [
  "id",
  "numero",
  "numero_mercos",
  "cliente_nome",
  "contact_id",
  "endereco_entrega",
  "total_cents",
  "status",
] as const;
const COLUNAS_PEDIDO = CAMPOS_PEDIDO.join(", ");

type ClienteBanco = ReturnType<typeof createAdminClient>;
type ClienteLegadoRota = Awaited<ReturnType<typeof createClient>>;

export class LeituraCargasConsoleError extends Error {
  constructor() {
    super("leitura de cargas indisponivel");
    this.name = "LeituraCargasConsoleError";
  }
}

export interface FiltrosCargasConsole {
  status: StatusDaCarga | null;
  de: string | null;
  ate: string | null;
  /** Número da carga (busca exata); `null` = sem busca. */
  buscaNumero: number | null;
  pagina: number;
  porPagina: number;
}

export interface ListaCargasConsole {
  cargas: Array<Record<string, unknown>>;
  total: number;
  pagina: number;
  por_pagina: number;
  limite: number;
  opcoes: { status: string[] };
}

export interface ResumoItensCargaConsole {
  total_pedidos: number;
  na_carga: number;
  em_rota: number;
  em_atendimento: number;
  entregues: number;
  devolvidos: number;
}

export interface ResumoRotaCargaConsole {
  versao: number;
  em: string | null;
  versao_confirmada: number | null;
  confirmada_em: string | null;
  tem_geometria: boolean;
  distancia_m: number | null;
  duracao_s: number | null;
}

export interface ResumoPublicacaoCargaConsole {
  status: string;
  primeira_publicacao: boolean;
  iniciada_em: string | null;
  finalizada_em: string | null;
}

export interface DetalheCargaConsole {
  carga: Record<string, unknown>;
  itens: PedidoNaCarga[];
  resumo: ResumoItensCargaConsole;
  rota: ResumoRotaCargaConsole;
  publicacao: ResumoPublicacaoCargaConsole;
}

export type LeituraFiltrosCargas =
  | { ok: true; filtros: FiltrosCargasConsole }
  | { ok: false; response: NextResponse };

export type RotaCargaConsole = Awaited<ReturnType<typeof carregarCargaComParadas>> & {
  ultima_posicao: Record<string, unknown> | null;
  gps_sem_sinal_minutos: number;
  rota_versao: number;
  distribuicao: Record<string, unknown> | null;
  historico_rotas: Array<Record<string, unknown>>;
};

function textoOuNulo(valor: unknown): string | null {
  return typeof valor === "string" ? valor : null;
}

function numeroOuNulo(valor: unknown): number | null {
  if (typeof valor === "number" && Number.isFinite(valor)) return valor;
  if (typeof valor === "string" && valor.trim() !== "") {
    const n = Number(valor);
    if (Number.isFinite(n)) return n;
  }
  return null;
}

function numeroOuZero(valor: unknown): number {
  return numeroOuNulo(valor) ?? 0;
}

function normalizarLinha(
  row: Record<string, unknown>,
  campos: readonly string[],
): Record<string, unknown> {
  const saida: Record<string, unknown> = {};
  for (const campo of campos) {
    if (campo in row) saida[campo] = row[campo];
  }
  return saida;
}

interface ContatoResumo {
  fantasia: string | null;
  display_name: string | null;
  name: string | null;
}

/** Nome do cliente: contato (fantasia → display_name → name) com fallback no snapshot. */
function nomeDoCliente(
  pedido: { contact_id?: unknown; cliente_nome?: unknown },
  contatosPorId: ReadonlyMap<string, ContatoResumo>,
): string {
  const snapshot = textoOuNulo(pedido.cliente_nome) ?? "";
  const contactId = textoOuNulo(pedido.contact_id);
  const contato = contactId ? contatosPorId.get(contactId) : undefined;
  if (!contato) return snapshot;
  const nome = nomeDeExibicao(contato);
  if (nome === SEM_NOME) return snapshot.trim() !== "" ? snapshot : nome;
  return nome;
}

/** Chaves presentes na query, para o guard de console não recusar antes do parser estrito. */
export function chavesDeQueryCargas(req: NextRequest): string[] {
  return [...new Set([...req.nextUrl.searchParams.keys()].map((chave) => chave.toLowerCase()))];
}

export function comHeadersCargasConsole(response: NextResponse): NextResponse {
  for (const [chave, valor] of Object.entries(CARGAS_CONSOLE_HEADERS)) {
    response.headers.set(chave, valor);
  }
  return response;
}

export function respostaValidacaoCargas(requestId: string): NextResponse {
  return fail("validacao", "Parâmetros inválidos.", 422, {
    requestId,
    headers: { ...CARGAS_CONSOLE_HEADERS },
  });
}

export function respostaNaoEncontradoCargas(requestId: string): NextResponse {
  return fail("not_found", "Carga não encontrada.", 404, {
    requestId,
    headers: { ...CARGAS_CONSOLE_HEADERS },
  });
}

export function respostaErroInternoCargas(
  requestId: string,
  mensagem = "Não foi possível carregar as cargas.",
): NextResponse {
  return fail("internal_error", mensagem, 500, {
    requestId,
    headers: { ...CARGAS_CONSOLE_HEADERS },
  });
}

/**
 * Query estrita: allowlist case-sensitive, sem repetição e sem eco do valor.
 * Chave desconhecida, valor fora do contrato, data inexistente ou `busca` que
 * não é número de carga → 422 `validacao`.
 */
export function lerFiltrosCargasConsole(
  req: NextRequest,
  requestId: string,
): LeituraFiltrosCargas {
  const params = req.nextUrl.searchParams;
  const permitidas = new Set<string>(CARGAS_CONSOLE_QUERY_KEYS);
  const valores = new Map<string, string>();
  for (const chave of params.keys()) {
    if (!permitidas.has(chave)) return { ok: false, response: respostaValidacaoCargas(requestId) };
    if (params.getAll(chave).length > 1) {
      return { ok: false, response: respostaValidacaoCargas(requestId) };
    }
    valores.set(chave, params.get(chave) ?? "");
  }

  const invalido = (): LeituraFiltrosCargas => ({
    ok: false,
    response: respostaValidacaoCargas(requestId),
  });

  let status: StatusDaCarga | null = null;
  if (valores.has("status")) {
    const valor = valores.get("status") ?? "";
    if (!(STATUS_DA_CARGA as readonly string[]).includes(valor)) return invalido();
    status = valor as StatusDaCarga;
  }

  let de: string | null = null;
  if (valores.has("de")) {
    const valor = valores.get("de") ?? "";
    if (!DATA_RE.test(valor) || janelaDoDia(valor, FUSO_PADRAO) === null) return invalido();
    de = valor;
  }

  let ate: string | null = null;
  if (valores.has("ate")) {
    const valor = valores.get("ate") ?? "";
    if (!DATA_RE.test(valor) || janelaDoDia(valor, FUSO_PADRAO) === null) return invalido();
    ate = valor;
  }

  let buscaNumero: number | null = null;
  if (valores.has("busca")) {
    const bruto = (valores.get("busca") ?? "").trim();
    const m = BUSCA_NUMERO_RE.exec(bruto);
    if (!m) return invalido();
    const n = Number(m[1]);
    if (!Number.isSafeInteger(n) || n < 1) return invalido();
    buscaNumero = n;
  }

  let pagina = PAGINA_CARGAS_PADRAO;
  if (valores.has("pagina")) {
    const valor = valores.get("pagina") ?? "";
    if (!INTEIRO_RE.test(valor)) return invalido();
    const n = Number(valor);
    if (!Number.isSafeInteger(n) || n < 1) return invalido();
    pagina = n;
  }

  let porPagina = POR_PAGINA_CARGAS_PADRAO;
  if (valores.has("por_pagina")) {
    const valor = valores.get("por_pagina") ?? "";
    if (!INTEIRO_RE.test(valor)) return invalido();
    const n = Number(valor);
    if (!Number.isSafeInteger(n) || n < 1 || n > POR_PAGINA_CARGAS_MAX) return invalido();
    porPagina = n;
  }

  return { ok: true, filtros: { status, de, ate, buscaNumero, pagina, porPagina } };
}

export async function listarCargasConsole(input: {
  organizationId: string;
  filtros: FiltrosCargasConsole;
  admin?: ClienteBanco;
}): Promise<ListaCargasConsole> {
  const admin = input.admin ?? createAdminClient();
  const { organizationId, filtros } = input;
  const periodo = extremosDoPeriodo(filtros.de ?? undefined, filtros.ate ?? undefined, FUSO_PADRAO);

  let query = admin
    .from("shipments")
    .select(COLUNAS_LISTA_CARGA, { count: "exact" })
    .eq("organization_id", organizationId);
  if (filtros.status) query = query.eq("status", filtros.status);
  if (filtros.buscaNumero != null) query = query.eq("numero", filtros.buscaNumero);
  if (periodo.de) query = query.gte("created_at", periodo.de);
  if (periodo.ate) query = query.lt("created_at", periodo.ate);

  const inicio = (filtros.pagina - 1) * filtros.porPagina;
  const alemDoTeto = inicio >= TETO_LEITURA_CARGAS_CONSOLE;
  const deRange = alemDoTeto ? TETO_LEITURA_CARGAS_CONSOLE - 1 : inicio;
  const ateRange = alemDoTeto
    ? TETO_LEITURA_CARGAS_CONSOLE - 1
    : Math.min(inicio + filtros.porPagina - 1, TETO_LEITURA_CARGAS_CONSOLE - 1);

  const { data, error, count } = await query
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .range(deRange, ateRange);
  if (error) throw new LeituraCargasConsoleError();

  const linhas = alemDoTeto ? [] : ((data ?? []) as unknown as Array<Record<string, unknown>>);
  const cargas = linhas.map((row) => normalizarLinha(row, CAMPOS_LISTA_CARGA));

  return {
    cargas,
    total: typeof count === "number" ? count : 0,
    pagina: filtros.pagina,
    por_pagina: filtros.porPagina,
    limite: TETO_LEITURA_CARGAS_CONSOLE,
    opcoes: { status: [...STATUS_DA_CARGA] },
  };
}

export async function buscarCargaConsole(input: {
  organizationId: string;
  id: string;
  admin?: ClienteBanco;
}): Promise<DetalheCargaConsole | null> {
  const admin = input.admin ?? createAdminClient();
  const { organizationId } = input;
  const idBruto = typeof input.id === "string" ? input.id.trim() : "";
  if (idBruto.length === 0 || idBruto.length > 200) return null;

  let cargaId: string;
  try {
    cargaId = await resolverCargaNexusId(admin, organizationId, idBruto);
  } catch (erro) {
    if (erro instanceof CargaNaoEncontradaP4Error) return null;
    if (erro instanceof CargaIndisponivelP4Error) throw new LeituraCargasConsoleError();
    throw new LeituraCargasConsoleError();
  }

  const { data: cargaData, error: erroCarga } = await admin
    .from("shipments")
    .select(COLUNAS_DETALHE_CARGA)
    .eq("id", cargaId)
    .eq("organization_id", organizationId)
    .maybeSingle();
  if (erroCarga) throw new LeituraCargasConsoleError();
  if (!cargaData) return null;
  const row = cargaData as unknown as Record<string, unknown>;

  const { data: itensData, error: erroItens } = await admin
    .from("shipment_orders")
    .select(COLUNAS_ITEM)
    .eq("shipment_id", cargaId)
    .eq("organization_id", organizationId)
    .order("sequencia", { ascending: true })
    .order("id", { ascending: true });
  if (erroItens) throw new LeituraCargasConsoleError();
  const itensRow = (itensData ?? []) as unknown as Array<Record<string, unknown>>;

  const orderIds = [
    ...new Set(
      itensRow
        .map((item) => textoOuNulo(item.order_id))
        .filter((id): id is string => id !== null && id.length > 0),
    ),
  ];
  const pedidosPorId = new Map<string, Record<string, unknown>>();
  if (orderIds.length > 0) {
    const pedidos = await coletarEmLotes<Record<string, unknown>>(orderIds, async (lote) => {
      const r = await admin
        .from("commercial_orders")
        .select(COLUNAS_PEDIDO)
        .eq("organization_id", organizationId)
        .in("id", lote);
      return {
        data: (r.data ?? null) as unknown as Record<string, unknown>[] | null,
        error: r.error,
      };
    });
    if (pedidos.error) throw new LeituraCargasConsoleError();
    for (const pedido of pedidos.data) {
      if (typeof pedido.id === "string") pedidosPorId.set(pedido.id, pedido);
    }
  }

  const contactIds = [
    ...new Set(
      [...pedidosPorId.values()]
        .map((pedido) => textoOuNulo(pedido.contact_id))
        .filter((id): id is string => id !== null && id.length > 0),
    ),
  ];
  const contatosPorId = new Map<string, ContatoResumo>();
  if (contactIds.length > 0) {
    const { data: contatos, error: erroContatos } = await admin
      .from("contacts")
      .select("id, fantasia, display_name, name")
      .eq("organization_id", organizationId)
      .in("id", contactIds);
    if (erroContatos) throw new LeituraCargasConsoleError();
    for (const contato of (contatos ?? []) as unknown as Array<Record<string, unknown>>) {
      if (typeof contato.id !== "string") continue;
      contatosPorId.set(contato.id, {
        fantasia: textoOuNulo(contato.fantasia),
        display_name: textoOuNulo(contato.display_name),
        name: textoOuNulo(contato.name),
      });
    }
  }

  const resumo: ResumoItensCargaConsole = {
    total_pedidos: itensRow.length,
    na_carga: 0,
    em_rota: 0,
    em_atendimento: 0,
    entregues: 0,
    devolvidos: 0,
  };

  const itens: PedidoNaCarga[] = itensRow.map((item) => {
    const orderId = textoOuNulo(item.order_id) ?? "";
    const pedido = pedidosPorId.get(orderId);
    if (!pedido) throw new LeituraCargasConsoleError();
    const statusItem = textoOuNulo(item.status) ?? "";
    if (statusItem === "na_carga") resumo.na_carga += 1;
    else if (statusItem === "em_rota") resumo.em_rota += 1;
    else if (statusItem === "em_atendimento") resumo.em_atendimento += 1;
    else if (statusItem === "entregue") resumo.entregues += 1;
    else if (statusItem === "devolvido") resumo.devolvidos += 1;

    return {
      id: textoOuNulo(item.id) ?? "",
      order_id: orderId,
      sequencia: numeroOuZero(item.sequencia),
      status: statusItem as PedidoNaCarga["status"],
      separado_em: textoOuNulo(item.separado_em),
      reconferir_em: textoOuNulo(item.reconferir_em),
      reconferir_motivo: textoOuNulo(item.reconferir_motivo),
      pedido: {
        numero: numeroOuZero(pedido.numero),
        numero_mercos: numeroOuNulo(pedido.numero_mercos),
        cliente_nome: nomeDoCliente(pedido, contatosPorId),
        endereco_entrega: textoOuNulo(pedido.endereco_entrega),
        total_cents: numeroOuZero(pedido.total_cents),
        status: textoOuNulo(pedido.status) ?? "",
      },
    };
  });

  const statusCarga = textoOuNulo(row.status) ?? "";
  const rota: ResumoRotaCargaConsole = {
    versao: numeroOuZero(row.rota_versao),
    em: textoOuNulo(row.rota_em),
    versao_confirmada: numeroOuNulo(row.rota_versao_confirmada),
    confirmada_em: textoOuNulo(row.rota_confirmada_em),
    tem_geometria: row.rota_geojson != null,
    distancia_m: numeroOuNulo(row.distancia_m),
    duracao_s: numeroOuNulo(row.duracao_s),
  };
  const publicacao: ResumoPublicacaoCargaConsole = {
    status: statusCarga,
    primeira_publicacao: row.started_at == null && statusCarga === "montando",
    iniciada_em: textoOuNulo(row.started_at),
    finalizada_em: textoOuNulo(row.finished_at),
  };

  return {
    carga: normalizarLinha(row, CAMPOS_DETALHE_CARGA),
    itens,
    resumo,
    rota,
    publicacao,
  };
}

/**
 * Leitura pura da rota da carga para o console (`GET /cargas/:id/rota`):
 * reusa o carregador da tela antiga (`carregarCargaComParadas`, que filtra
 * TODAS as tabelas por `organization_id`) com o client administrativo do BFF,
 * e anexa última posição, versões/distribuição ativa e histórico — o mesmo
 * payload de `GET /api/v1/shipments/[id]/rota`.
 */
export async function carregarRotaCargaConsole(input: {
  organizationId: string;
  cargaId: string;
  admin?: ClienteBanco;
}): Promise<RotaCargaConsole | null> {
  const admin = input.admin ?? createAdminClient();
  const { organizationId } = input;
  const idBruto = typeof input.cargaId === "string" ? input.cargaId.trim() : "";
  if (idBruto.length === 0 || idBruto.length > 200) return null;

  let nexusId: string;
  try {
    nexusId = await resolverCargaNexusId(admin, organizationId, idBruto);
  } catch (erro) {
    if (erro instanceof CargaNaoEncontradaP4Error) return null;
    throw new LeituraCargasConsoleError();
  }

  let detalhe: Awaited<ReturnType<typeof carregarCargaComParadas>>;
  try {
    detalhe = await carregarCargaComParadas(
      admin as unknown as ClienteLegadoRota,
      organizationId,
      nexusId,
    );
  } catch {
    throw new LeituraCargasConsoleError();
  }
  if (!detalhe) return null;

  const [{ data: ultima, error: erroUltima }, { data: versoes, error: erroVersoes }] =
    await Promise.all([
      admin
        .from("shipment_positions")
        .select("latitude, longitude, precisao_m, em")
        .eq("shipment_id", nexusId)
        .eq("organization_id", organizationId)
        .order("em", { ascending: false })
        .limit(1)
        .maybeSingle(),
      admin
        .from("shipment_route_versions")
        .select(
          "id, versao, algoritmo, distancia_m, duracao_s, tempo_execucao_ms, criado_em, criado_por, ativa",
        )
        .eq("shipment_id", nexusId)
        .eq("organization_id", organizationId)
        .order("versao", { ascending: false })
        .order("id", { ascending: false })
        .limit(20),
    ]);
  if (erroUltima || erroVersoes) throw new LeituraCargasConsoleError();

  const historico = (versoes ?? []) as unknown as Array<Record<string, unknown>>;
  const versaoAtiva = historico.find((v) => v.ativa === true) ?? null;
  let distribuicao: Record<string, unknown> | null = null;
  if (versaoAtiva && typeof versaoAtiva.id === "string") {
    const { data, error } = await admin
      .from("shipment_route_versions")
      .select(
        "id, versao, algoritmo, veiculos, distancia_m, duracao_s, tempo_execucao_ms, criado_em, criado_por, ativa",
      )
      .eq("id", versaoAtiva.id)
      .eq("organization_id", organizationId)
      .maybeSingle();
    if (error) throw new LeituraCargasConsoleError();
    distribuicao = (data as Record<string, unknown> | null) ?? null;
  }

  return {
    ...detalhe,
    ultima_posicao: (ultima as Record<string, unknown> | null) ?? null,
    gps_sem_sinal_minutos: env.GPS_SEM_SINAL_MINUTOS,
    rota_versao: detalhe.carga.rota_versao,
    distribuicao,
    historico_rotas: historico,
  };
}
