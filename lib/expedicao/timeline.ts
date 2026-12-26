/**
 * LINHA DO TEMPO DA CARGA (B1-2/F1) — montagem pura, sem banco.
 *
 * Três fontes rotuladas e nenhuma invenção de passado:
 *  - `auditoria`: eventos de `api_audit_log` projetados pela função SQL
 *    `fn_expedicao_carga_timeline` (whitelist sem IP/UA/request_id/metadata
 *    bruta/PII);
 *  - `event_log`: somente o pedido técnico de geocodificação dos destinos da
 *    carga (nunca afirma que o endereço foi localizado);
 *  - `estado`: marcos do estado ATUAL (`shipments`, itens, destinos, provas,
 *    fechamento, avisos), somente quando NÃO existir evento de auditoria
 *    equivalente — o estado é o agora, não uma reconstrução do passado.
 *
 * Lacuna inicial explícita (criação × primeiro evento auditado), limitações
 * fixas declaradas, dedupe por (fonte, id), ordenação e corte com `tem_mais`
 * + `cobertura.truncada`. Este módulo não escreve nada.
 */
export const FONTES_TIMELINE = ["auditoria", "event_log", "estado"] as const;
export type FonteTimeline = (typeof FONTES_TIMELINE)[number];

export interface AtorTimeline {
  user_id: string | null;
  nome: string | null;
}

export interface EventoTimeline {
  id: string;
  em: string;
  tipo: string;
  fonte: FonteTimeline;
  ator: AtorTimeline;
  resource: { tipo: string | null; id: string | null };
  local: null;
  evidencia: null;
  detalhes: Record<string, unknown>;
}

export interface LacunaTimeline {
  de: string | null;
  ate: string | null;
  motivo: string | null;
}

export interface CoberturaTimeline {
  origens: FonteTimeline[];
  auditoria_disponivel: boolean;
  primeiro_evento_em: string | null;
  lacuna_inicial: LacunaTimeline;
  limitacoes: string[];
  truncada: boolean;
}

export interface CargaTimeline {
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
}

export interface ItemTimeline {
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
}

export interface DestinoTimeline {
  id: string;
  entrada_confirmada_em: string | null;
  entrada_confirmada_por?: string | null;
}

export interface ProvaTimeline {
  id: string;
  order_id: string;
  created_at: string;
  created_by?: string | null;
}

export interface FechamentoTimeline {
  id: string;
  conferido_em: string | null;
  updated_at: string | null;
  conferente_user_id?: string | null;
}

export interface AvisoTimeline {
  id: string;
  order_id: string;
  status: string;
  sent_at: string | null;
}

export interface EventoEventLogTimeline {
  id: string;
  created_at: string;
  event_type: string;
  entity_kind: string;
  entity_id: string | null;
  payload?: unknown;
}

export interface PresencasAuditoria {
  acoes_carga: string[];
  itens_separados: string[];
  itens_status: string[];
  provas: string[];
  destinos_entrada: string[];
  entrada_sem_destino: boolean;
}

export interface AuditoriaCarregada {
  /** Janela mais antiga (ordem ASC) devolvida pela função SQL. */
  eventos: unknown[];
  /** Janela mais recente (ordem DESC); usada quando a rota pede `ordem=desc`. */
  eventos_fim?: unknown[];
  total: number;
  primeiro_em: string | null;
  /** Existência dos fatos auditados em TODO o conjunto (independe da janela). */
  presencas?: Partial<PresencasAuditoria>;
}

export interface EntradaMontarTimeline {
  carga: CargaTimeline;
  itens: ItemTimeline[];
  destinos: DestinoTimeline[];
  provas: ProvaTimeline[];
  fechamentos: FechamentoTimeline[];
  avisos: AvisoTimeline[];
  auditoria: AuditoriaCarregada | null;
  eventLog: EventoEventLogTimeline[];
  fontes: readonly FonteTimeline[];
  limite: number;
  ordem: "asc" | "desc";
}

export interface ResultadoTimeline {
  shipment_id: string;
  cobertura: CoberturaTimeline;
  eventos: EventoTimeline[];
  lacunas: LacunaTimeline[];
  meta: { tem_mais: boolean; limite: number; ordem: "asc" | "desc" };
}

/** Campos de metadata que podem sair na projeção — nunca a metadata bruta. */
export const CAMPOS_DETALHES_PERMITIDOS: ReadonlySet<string> = new Set([
  "status_antes",
  "status_depois",
  "destino",
  "motivo",
  "versao",
  "versao_publicada",
  "versao_anterior_publicada",
  "status",
  "numero",
  "order_id",
  "destination_id",
  "shipment_id",
  "campos",
  "quantidade",
  "marcados",
  "total",
  "ja_separados",
  "entrada_id",
  "entrada_nova",
]);

/** Falhas de narrativa que o endpoint declara em vez de esconder. */
export const LIMITACOES_TIMELINE: readonly string[] = [
  "Eventos de itens removidos sem shipment_id no metadata podem não aparecer na timeline.",
  "event_log sem organization_id (ex.: cron) não aparece pela RLS de event_log.",
];

const TOLERANCIA_LACUNA_MS = 5_000;

function textoOuNull(v: unknown): string | null {
  return typeof v === "string" && v.trim() !== "" ? v : null;
}

export function sanitizarDetalhes(valor: unknown): Record<string, unknown> {
  if (!valor || typeof valor !== "object" || Array.isArray(valor)) return {};
  const saida: Record<string, unknown> = {};
  for (const [chave, v] of Object.entries(valor as Record<string, unknown>)) {
    if (!CAMPOS_DETALHES_PERMITIDOS.has(chave) || v == null) continue;
    if (typeof v === "string" || typeof v === "number" || typeof v === "boolean") {
      saida[chave] = v;
    } else if (Array.isArray(v) && v.every((x) => typeof x === "string")) {
      saida[chave] = v.slice(0, 100);
    }
  }
  return saida;
}

/**
 * Re-projeta um evento vindo da função SQL: só as chaves conhecidas saem.
 * Se a função algum dia devolver `actor_ip`/`request_id`/metadata bruta, o
 * construtor explícito abaixo os descarta (defesa em profundidade).
 */
export function normalizarEventoAuditoria(bruto: unknown): EventoTimeline | null {
  if (!bruto || typeof bruto !== "object" || Array.isArray(bruto)) return null;
  const e = bruto as Record<string, unknown>;
  const id = textoOuNull(e.id);
  const em = textoOuNull(e.em);
  const tipo = textoOuNull(e.tipo);
  if (!id || !em || !tipo) return null;
  const atorBruto =
    e.ator && typeof e.ator === "object" && !Array.isArray(e.ator)
      ? (e.ator as Record<string, unknown>)
      : {};
  const resourceBruto =
    e.resource && typeof e.resource === "object" && !Array.isArray(e.resource)
      ? (e.resource as Record<string, unknown>)
      : {};
  return {
    id: id.startsWith("audit:") ? id : `audit:${id}`,
    em,
    tipo,
    fonte: "auditoria",
    ator: {
      user_id: textoOuNull(atorBruto.user_id),
      nome: textoOuNull(atorBruto.nome),
    },
    resource: {
      tipo: textoOuNull(resourceBruto.tipo),
      id: textoOuNull(resourceBruto.id),
    },
    local: null,
    evidencia: null,
    detalhes: sanitizarDetalhes(e.detalhes),
  };
}

function atorDe(userId?: string | null): AtorTimeline {
  return { user_id: userId ?? null, nome: null };
}

function estado(
  id: string,
  em: string,
  tipo: string,
  resource: { tipo: string; id: string | null },
  ator: AtorTimeline,
  detalhes: Record<string, unknown> = {},
): EventoTimeline {
  return {
    id,
    em,
    tipo,
    fonte: "estado",
    ator,
    resource,
    local: null,
    evidencia: null,
    detalhes,
  };
}

function eventosDeEventLog(
  linhas: readonly EventoEventLogTimeline[],
  destinosDaCarga: ReadonlySet<string>,
): EventoTimeline[] {
  return linhas
    .filter(
      (l) =>
        l.event_type === "shipment.geocode_requested" &&
        l.entity_kind === "shipment_destination" &&
        typeof l.entity_id === "string" &&
        destinosDaCarga.has(l.entity_id),
    )
    .map((l) => ({
      id: `event:${l.id}`,
      em: l.created_at,
      tipo: "geocodificacao_solicitada",
      fonte: "event_log" as const,
      ator: atorDe(null),
      resource: { tipo: "shipment_destinations" as const, id: l.entity_id },
      local: null,
      evidencia: null,
      detalhes: { destination_id: l.entity_id },
    }));
}

function listaDeStrings(valor: unknown): string[] | null {
  if (!Array.isArray(valor)) return null;
  return valor.filter((v): v is string => typeof v === "string");
}

function derivarPresencas(cargaId: string, eventos: EventoTimeline[]): PresencasAuditoria {
  const acoes = new Set<string>();
  const separados = new Set<string>();
  const status = new Set<string>();
  const provas = new Set<string>();
  const destinos = new Set<string>();
  let entradaSemDestino = false;
  for (const e of eventos) {
    const daCarga =
      (e.resource.tipo === "shipments" && e.resource.id === cargaId) ||
      e.detalhes.shipment_id === cargaId;
    if (daCarga) acoes.add(e.tipo);
    if (e.tipo === "shipment_order.separado" && e.resource.tipo === "shipment_orders" && e.resource.id) {
      separados.add(e.resource.id);
    }
    if (e.tipo === "shipment_order.status" && e.resource.tipo === "shipment_orders" && e.resource.id) {
      status.add(e.resource.id);
    }
    if (e.tipo === "shipment.proof_uploaded" && e.resource.tipo === "shipment_proofs" && e.resource.id) {
      provas.add(e.resource.id);
    }
    if (e.tipo === "shipment.rota.entrada_confirmada") {
      if (typeof e.detalhes.destination_id === "string") destinos.add(e.detalhes.destination_id);
      else entradaSemDestino = true;
    }
  }
  return {
    acoes_carga: [...acoes],
    itens_separados: [...separados],
    itens_status: [...status],
    provas: [...provas],
    destinos_entrada: [...destinos],
    entrada_sem_destino: entradaSemDestino,
  };
}

/**
 * Presenças para o dedupe estado × auditoria. Quando a função SQL manda o
 * resumo `presencas` (calculado sobre TODOS os eventos da carga), ele vence a
 * derivação das janelas; os testes puros podem omitir e derivar dos eventos.
 */
function presencasDaAuditoria(
  auditoria: AuditoriaCarregada | null,
  cargaId: string,
): PresencasAuditoria {
  const todasAsJanelas = [...(auditoria?.eventos ?? []), ...(auditoria?.eventos_fim ?? [])]
    .map(normalizarEventoAuditoria)
    .filter((e): e is EventoTimeline => e !== null);
  const derivadas = derivarPresencas(cargaId, todasAsJanelas);
  const p = auditoria?.presencas;
  if (!p) return derivadas;
  return {
    acoes_carga: listaDeStrings(p.acoes_carga) ?? derivadas.acoes_carga,
    itens_separados: listaDeStrings(p.itens_separados) ?? derivadas.itens_separados,
    itens_status: listaDeStrings(p.itens_status) ?? derivadas.itens_status,
    provas: listaDeStrings(p.provas) ?? derivadas.provas,
    destinos_entrada: listaDeStrings(p.destinos_entrada) ?? derivadas.destinos_entrada,
    entrada_sem_destino:
      typeof p.entrada_sem_destino === "boolean"
        ? p.entrada_sem_destino
        : derivadas.entrada_sem_destino,
  };
}

function montarEventosDeEstado({
  carga,
  itens,
  destinos,
  provas,
  fechamentos,
  avisos,
  presencas,
}: Pick<
  EntradaMontarTimeline,
  "carga" | "itens" | "destinos" | "provas" | "fechamentos" | "avisos"
> & { presencas: PresencasAuditoria }): EventoTimeline[] {
  const acoesDaCarga = new Set(presencas.acoes_carga);
  const separadosAuditados = new Set(presencas.itens_separados);
  const statusAuditados = new Set(presencas.itens_status);
  const provasAuditadas = new Set(presencas.provas);
  const destinosComEntradaAuditada = new Set(presencas.destinos_entrada);
  const entradaAuditadaSemDestino = presencas.entrada_sem_destino;
  const rotaConfirmadaAuditada =
    acoesDaCarga.has("shipment.rota.confirmada") || acoesDaCarga.has("shipment.rota.confirmar");

  const saida: EventoTimeline[] = [];

  if (!acoesDaCarga.has("shipment.created") && carga.created_at) {
    saida.push(
      estado(
        `estado:carga_criada:${carga.id}`,
        carga.created_at,
        "carga_criada",
        { tipo: "shipments", id: carga.id },
        atorDe(carga.created_by),
        { numero: carga.numero },
      ),
    );
  }

  // `shipment.separacao_lote` audita a doca inteira num evento só: mostrar um
  // marco por item ao lado dele repetiria o mesmo fato.
  if (!acoesDaCarga.has("shipment.separacao_lote")) {
    for (const item of itens) {
      if (!item.separado_em || separadosAuditados.has(item.id)) continue;
      saida.push(
        estado(
          `estado:pedido_separado:${item.id}`,
          item.separado_em,
          "pedido_separado",
          { tipo: "shipment_orders", id: item.id },
          atorDe(item.separado_por),
          { order_id: item.order_id },
        ),
      );
    }
  }

  for (const item of itens) {
    if (!item.entregue_em || statusAuditados.has(item.id)) continue;
    const detalhes: Record<string, unknown> = { order_id: item.order_id };
    if (item.entregue_lat != null && item.entregue_lng != null) {
      detalhes.latitude = item.entregue_lat;
      detalhes.longitude = item.entregue_lng;
    }
    saida.push(
      estado(
        `estado:pedido_entregue:${item.id}`,
        item.entregue_em,
        "pedido_entregue",
        { tipo: "shipment_orders", id: item.id },
        atorDe(null),
        detalhes,
      ),
    );
  }

  for (const destino of destinos) {
    if (!destino.entrada_confirmada_em) continue;
    if (entradaAuditadaSemDestino || destinosComEntradaAuditada.has(destino.id)) continue;
    saida.push(
      estado(
        `estado:entrada_confirmada:${destino.id}`,
        destino.entrada_confirmada_em,
        "entrada_confirmada",
        { tipo: "shipment_destinations", id: destino.id },
        atorDe(destino.entrada_confirmada_por),
        { destination_id: destino.id },
      ),
    );
  }

  if (carga.rota_confirmada_em && !rotaConfirmadaAuditada) {
    saida.push(
      estado(
        `estado:rota_confirmada_pelo_motorista:${carga.id}`,
        carga.rota_confirmada_em,
        "rota_confirmada_pelo_motorista",
        { tipo: "shipments", id: carga.id },
        atorDe(null),
        { versao: carga.rota_versao_confirmada },
      ),
    );
  }

  for (const prova of provas) {
    if (!prova.created_at || provasAuditadas.has(prova.id)) continue;
    saida.push(
      estado(
        `estado:comprovante:${prova.id}`,
        prova.created_at,
        "comprovante",
        { tipo: "shipment_proofs", id: prova.id },
        atorDe(prova.created_by),
        { order_id: prova.order_id },
      ),
    );
  }

  if (!acoesDaCarga.has("shipment.fechamento_salvo")) {
    for (const fechamento of fechamentos) {
      const em = fechamento.conferido_em ?? fechamento.updated_at;
      if (!em) continue;
      saida.push(
        estado(
          `estado:fechamento_salvo:${fechamento.id}`,
          em,
          "fechamento_salvo",
          { tipo: "shipment_closings", id: fechamento.id },
          atorDe(fechamento.conferente_user_id),
          {},
        ),
      );
    }
  }

  if (carga.started_at && !acoesDaCarga.has("shipment.rota.iniciada")) {
    saida.push(
      estado(
        `estado:rota_iniciada:${carga.id}`,
        carga.started_at,
        "rota_iniciada",
        { tipo: "shipments", id: carga.id },
        atorDe(carga.started_by),
      ),
    );
  }

  if (carga.finished_at && !acoesDaCarga.has("shipment.rota.finalizada")) {
    saida.push(
      estado(
        `estado:rota_finalizada:${carga.id}`,
        carga.finished_at,
        "rota_finalizada",
        { tipo: "shipments", id: carga.id },
        atorDe(null),
      ),
    );
  }

  for (const aviso of avisos) {
    if (!aviso.sent_at) continue;
    saida.push(
      estado(
        `estado:aviso_enviado:${aviso.id}`,
        aviso.sent_at,
        "aviso_enviado",
        { tipo: "shipment_notices", id: aviso.id },
        atorDe(null),
        { order_id: aviso.order_id },
      ),
    );
  }

  return saida;
}

export function montarTimelineDaCarga(entrada: EntradaMontarTimeline): ResultadoTimeline {
  const { carga, auditoria, eventLog, fontes, limite, ordem } = entrada;
  const fontesAtivas = FONTES_TIMELINE.filter((f) => fontes.includes(f));
  const incluirAuditoria = fontesAtivas.includes("auditoria");
  const incluirEventLog = fontesAtivas.includes("event_log");
  const incluirEstado = fontesAtivas.includes("estado");

  const presencas = presencasDaAuditoria(auditoria, carga.id);
  const auditoriaDaDirecao =
    ordem === "desc" && auditoria?.eventos_fim ? auditoria.eventos_fim : (auditoria?.eventos ?? []);
  const eventosAuditoria = incluirAuditoria
    ? auditoriaDaDirecao
        .map(normalizarEventoAuditoria)
        .filter((e): e is EventoTimeline => e !== null)
    : [];
  const destinosDaCarga = new Set(entrada.destinos.map((d) => d.id));
  const eventosEventLog = incluirEventLog ? eventosDeEventLog(eventLog, destinosDaCarga) : [];
  const eventosEstado = incluirEstado
    ? montarEventosDeEstado({
        carga,
        itens: entrada.itens,
        destinos: entrada.destinos,
        provas: entrada.provas,
        fechamentos: entrada.fechamentos,
        avisos: entrada.avisos,
        presencas,
      })
    : [];

  const unicos = new Map<string, EventoTimeline>();
  for (const evento of [...eventosAuditoria, ...eventosEventLog, ...eventosEstado]) {
    const chave = `${evento.fonte}|${evento.id}`;
    if (!unicos.has(chave)) unicos.set(chave, evento);
  }

  const direcao = ordem === "desc" ? -1 : 1;
  const ordenados = [...unicos.values()].sort((a, b) => {
    const ta = Date.parse(a.em);
    const tb = Date.parse(b.em);
    const diff =
      Number.isFinite(ta) && Number.isFinite(tb)
        ? ta - tb
        : a.em.localeCompare(b.em);
    if (diff !== 0) return diff * direcao;
    return a.id.localeCompare(b.id) * direcao;
  });

  const totalAuditoria = auditoria?.total ?? 0;
  const auditTruncada =
    incluirAuditoria && auditoria != null && totalAuditoria > auditoriaDaDirecao.length;
  const cortou = ordenados.length > limite;
  const pagina = ordenados.slice(0, limite);
  const temMais = cortou || auditTruncada;

  const emAuditoria = [...(auditoria?.eventos ?? []), ...(auditoria?.eventos_fim ?? [])]
    .map(normalizarEventoAuditoria)
    .filter((e): e is EventoTimeline => e !== null)
    .map((e) => e.em)
    .filter((em) => Number.isFinite(Date.parse(em)))
    .sort((a, b) => Date.parse(a) - Date.parse(b));
  const primeiroAudit = auditoria?.primeiro_em ?? emAuditoria[0] ?? null;
  const criadoMs = Date.parse(carga.created_at);
  const primeiroMs = primeiroAudit ? Date.parse(primeiroAudit) : Number.NaN;
  const temLacunaInicial =
    !primeiroAudit ||
    !Number.isFinite(primeiroMs) ||
    !Number.isFinite(criadoMs) ||
    primeiroMs > criadoMs + TOLERANCIA_LACUNA_MS;

  const lacunaInicial: LacunaTimeline = temLacunaInicial
    ? {
        de: carga.created_at,
        ate: primeiroAudit,
        motivo: "sem_evento_registrado_no_periodo",
      }
    : { de: null, ate: null, motivo: null };

  return {
    shipment_id: carga.id,
    cobertura: {
      origens: fontesAtivas,
      auditoria_disponivel: auditoria != null,
      primeiro_evento_em: primeiroAudit,
      lacuna_inicial: lacunaInicial,
      limitacoes: [...LIMITACOES_TIMELINE],
      truncada: temMais,
    },
    eventos: pagina,
    lacunas: temLacunaInicial ? [lacunaInicial] : [],
    meta: { tem_mais: temMais, limite, ordem },
  };
}
