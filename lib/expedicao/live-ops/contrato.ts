/**
 * CONTRATO B1 (Expedição v2 / F1) — tipos e regras puras compartilhadas pela
 * prévia Live Ops. Os nomes de campo são os mesmos de
 * `GET /api/v1/shipments/mapa` (B1-1) e `GET /api/v1/shipments/[id]/timeline`
 * (B1-2) definidos em `contrato-b1-backend-f0.md`; nenhum campo novo é
 * inventado aqui. Enquanto o Backend não mergeia o #1371, a prévia usa
 * fixtures que respeitam exatamente este formato.
 */
import type { GateGoogle } from "@/lib/expedicao/google-checks";
import type { EstadoDoPino } from "@/lib/rotas/pinos";

export type StatusDaCarga = "montando" | "em_rota" | "concluida" | "cancelada";
export type StatusDoItem = "na_carga" | "em_rota" | "em_atendimento" | "entregue" | "devolvido";

export interface MetaDoMapa {
  total: number;
  pagina: number;
  limite: number;
  tem_mais: boolean;
  truncada: boolean;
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
  status: StatusDoItem;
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
  status: StatusDoItem;
  entregue_em: string | null;
  motivo: string | null;
  entrada: Record<string, unknown> | null;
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
  status: StatusDaCarga;
  placa: string | null;
  veiculo_tipo: string | null;
  motorista_nome: string | null;
  created_at: string;
  updated_at: string;
  started_at: string | null;
  finished_at: string | null;
  rota_versao: number;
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

export interface RespostaDoMapa {
  cargas: CargaDoMapa[];
  gps_sem_sinal_minutos: number;
  gerado_em: string;
  meta: MetaDoMapa;
}

export type FonteTimeline = "auditoria" | "event_log" | "estado";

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

export interface RespostaTimeline {
  shipment_id: string;
  cobertura: CoberturaTimeline;
  eventos: EventoTimeline[];
  lacunas: LacunaTimeline[];
  meta: { tem_mais: boolean; limite: number; ordem: "asc" | "desc" };
}

export interface ParametrosDoMapa {
  status?: string;
  busca?: string;
  cidade?: string;
  equipe?: string;
  de?: string;
  ate?: string;
  pagina?: string | number;
  limite?: string | number;
}

export interface FiltrosDoMapa {
  status: Array<"em_rota" | "montando">;
  busca: string;
  cidade: string;
  equipe: string;
  deMs: number | null;
  ateMs: number | null;
  pagina: number;
  limite: number;
}

export type LeituraDeFiltros =
  | { ok: true; filtros: FiltrosDoMapa }
  | { ok: false; mensagem: string; campo?: string };

export const LIMITE_PADRAO_DO_MAPA = 50;
export const LIMITE_MAXIMO_DO_MAPA = 200;
export const TAMANHO_MAXIMO_DE_TEXTO = 120;

const STATUS_ATIVOS: ReadonlyArray<"em_rota" | "montando"> = ["em_rota", "montando"];

/**
 * Status da parada derivado dos pedidos — mesma regra do contrato B1 (§1.2):
 * todos entregues = entregue; alguém no portão = em atendimento; algum
 * devolvido = devolvido; algum em rota (ou parcialmente entregue) = em rota;
 * senão ainda na carga. A parada não é tabela e não cria estado novo.
 */
export function statusDaParada(statuses: readonly string[]): StatusDoItem {
  if (statuses.length === 0) return "na_carga";
  if (statuses.every((s) => s === "entregue")) return "entregue";
  if (statuses.some((s) => s === "em_atendimento")) return "em_atendimento";
  if (statuses.some((s) => s === "devolvido")) return "devolvido";
  if (statuses.some((s) => s === "em_rota" || s === "entregue")) return "em_rota";
  return "na_carga";
}

/** Mapeia o status derivado da parada para os cinco estados de pino da casa. */
export function estadoDoPinoDaParada(parada: Pick<ParadaDoMapa, "status">): EstadoDoPino {
  switch (parada.status) {
    case "entregue":
      return "entregue";
    case "em_atendimento":
      return "atendimento";
    case "em_rota":
      return "proxima";
    case "devolvido":
      return "problema";
    default:
      return "pendente";
  }
}

export function rotuloDoStatusDaCarga(status: string): string {
  switch (status) {
    case "em_rota":
      return "Na rua";
    case "montando":
      return "Na doca";
    case "concluida":
      return "Concluída";
    case "cancelada":
      return "Cancelada";
    default:
      return status;
  }
}

export function rotuloDoStatusDaParada(status: StatusDoItem): string {
  switch (status) {
    case "entregue":
      return "Entregue";
    case "em_atendimento":
      return "Em atendimento";
    case "em_rota":
      return "Próxima";
    case "devolvido":
      return "Problema";
    default:
      return "Na fila";
  }
}

export interface SinalDaPosicao {
  tipo: "ok" | "sem_sinal" | "sem_posicao" | "nao_se_aplica";
  idadeMin: number | null;
  texto: string | null;
}

/**
 * Idade honesta do último sinal: nunca chama de "ao vivo" uma posição velha e
 * nunca inventa posição para carga que não é `em_rota`. Distingue "sem sinal"
 * (houve posição, passou do limite) de "sem posição recebida" (nunca houve).
 */
export function sinalDaPosicao(
  ultima: UltimaPosicao | null,
  statusDaCarga: string,
  agoraMs: number,
  limiteMin: number,
): SinalDaPosicao {
  if (statusDaCarga !== "em_rota") return { tipo: "nao_se_aplica", idadeMin: null, texto: null };
  if (!ultima) {
    return { tipo: "sem_posicao", idadeMin: null, texto: "Sem sinal · nenhuma posição recebida" };
  }
  const emMs = Date.parse(ultima.em);
  if (!Number.isFinite(emMs)) {
    return { tipo: "sem_posicao", idadeMin: null, texto: "Sem sinal · nenhuma posição recebida" };
  }
  const idadeMin = Math.max(0, Math.floor((agoraMs - emMs) / 60_000));
  if (idadeMin > limiteMin) {
    return { tipo: "sem_sinal", idadeMin, texto: `Sem sinal há ${idadeMin} min` };
  }
  return { tipo: "ok", idadeMin, texto: `Último sinal há ${idadeMin} min` };
}

function textoLimitado(valor: string | undefined, campo: string): { ok: true; valor: string } | { ok: false; mensagem: string } {
  const limpo = (valor ?? "").trim();
  if (limpo.length > TAMANHO_MAXIMO_DE_TEXTO) {
    return { ok: false, mensagem: `O campo ${campo} aceita até ${TAMANHO_MAXIMO_DE_TEXTO} caracteres.` };
  }
  return { ok: true, valor: limpo };
}

function lerInteiro(valor: string | number | undefined, padrao: number): number {
  if (valor === undefined || valor === null || valor === "") return padrao;
  const numero = typeof valor === "number" ? valor : Number(String(valor).trim());
  if (!Number.isInteger(numero)) return padrao;
  return numero;
}

/** Aceita YYYY-MM-DD (dia inteiro em UTC) ou ISO-8601 com offset. */
function lerDataDoFiltro(valor: string | undefined, campo: "de" | "ate"): { ok: true; ms: number | null } | { ok: false; mensagem: string } {
  const bruto = (valor ?? "").trim();
  if (!bruto) return { ok: true, ms: null };
  if (/^\d{4}-\d{2}-\d{2}$/.test(bruto)) {
    const iso = `${bruto}T${campo === "de" ? "00:00:00.000" : "23:59:59.999"}Z`;
    const ms = Date.parse(iso);
    if (!Number.isFinite(ms)) return { ok: false, mensagem: `Data inválida em ${campo}. Use AAAA-MM-DD ou ISO-8601.` };
    // Rejeita datas que o Date "rola" (ex.: 2026-02-31).
    const dia = new Date(ms).toISOString().slice(0, 10);
    if (dia !== bruto) return { ok: false, mensagem: `Data inválida em ${campo}: ${bruto}.` };
    return { ok: true, ms };
  }
  if (!/^\d{4}-\d{2}-\d{2}T/.test(bruto)) {
    return { ok: false, mensagem: `Data inválida em ${campo}. Use AAAA-MM-DD ou ISO-8601.` };
  }
  const ms = Date.parse(bruto);
  if (!Number.isFinite(ms)) return { ok: false, mensagem: `Data inválida em ${campo}. Use AAAA-MM-DD ou ISO-8601.` };
  return { ok: true, ms };
}

/**
 * Interpreta os parâmetros do mapa com o mesmo contrato do `/mapa`:
 * status (em_rota/montando), busca/cidade/equipe (até 120), de/ate inclusivos
 * em UTC ou ISO, pagina>=1, limite 1..200 (default 50). Valor inválido devolve
 * 422 — aqui representado por `ok: false` para a tela não mandar lixo.
 */
export function interpretarFiltrosDoMapa(parametros: ParametrosDoMapa): LeituraDeFiltros {
  const statusBruto = (parametros.status ?? "").trim();
  let status: Array<"em_rota" | "montando"> = [...STATUS_ATIVOS];
  if (statusBruto) {
    const partes = statusBruto
      .split(",")
      .map((p) => p.trim())
      .filter(Boolean);
    const invalido = partes.find((p) => !STATUS_ATIVOS.includes(p as "em_rota" | "montando"));
    if (invalido || partes.length === 0) {
      return {
        ok: false,
        campo: "status",
        mensagem: "Status inválido. Use em_rota e/ou montando.",
      };
    }
    status = [...new Set(partes)] as Array<"em_rota" | "montando">;
  }

  const busca = textoLimitado(parametros.busca, "busca");
  if (!busca.ok) return { ok: false, campo: "busca", mensagem: busca.mensagem };
  const cidade = textoLimitado(parametros.cidade, "cidade");
  if (!cidade.ok) return { ok: false, campo: "cidade", mensagem: cidade.mensagem };
  const equipe = textoLimitado(parametros.equipe, "equipe");
  if (!equipe.ok) return { ok: false, campo: "equipe", mensagem: equipe.mensagem };

  const de = lerDataDoFiltro(parametros.de, "de");
  if (!de.ok) return { ok: false, campo: "de", mensagem: de.mensagem };
  const ate = lerDataDoFiltro(parametros.ate, "ate");
  if (!ate.ok) return { ok: false, campo: "ate", mensagem: ate.mensagem };
  if (de.ms !== null && ate.ms !== null && de.ms > ate.ms) {
    return { ok: false, campo: "de", mensagem: "A data inicial não pode ser depois da data final." };
  }

  const pagina = Math.max(1, lerInteiro(parametros.pagina, 1));
  const limite = Math.min(LIMITE_MAXIMO_DO_MAPA, Math.max(1, lerInteiro(parametros.limite, LIMITE_PADRAO_DO_MAPA)));

  return {
    ok: true,
    filtros: {
      status,
      busca: busca.valor,
      cidade: cidade.valor,
      equipe: equipe.valor,
      deMs: de.ms,
      ateMs: ate.ms,
      pagina,
      limite,
    },
  };
}

function contem(valor: string | null | undefined, termo: string): boolean {
  return (valor ?? "").toLowerCase().includes(termo);
}

/** Aplica filtros e paginação do contrato a um acervo já tipado. */
export function consultarMapaNoAcervo(acervo: readonly CargaDoMapa[], filtros: FiltrosDoMapa, agoraMs: number): RespostaDoMapa {
  const busca = filtros.busca.toLowerCase();
  const cidade = filtros.cidade.toLowerCase();
  const equipe = filtros.equipe.toLowerCase();

  const filtradas = acervo.filter((carga) => {
    if (!filtros.status.includes(carga.status === "montando" ? "montando" : "em_rota")) {
      if (carga.status !== "em_rota" && carga.status !== "montando") return false;
      if (!filtros.status.includes(carga.status)) return false;
    }
    const criado = Date.parse(carga.created_at);
    if (filtros.deMs !== null && (!Number.isFinite(criado) || criado < filtros.deMs)) return false;
    if (filtros.ateMs !== null && (!Number.isFinite(criado) || criado > filtros.ateMs)) return false;
    if (cidade && !carga.paradas.some((p) => contem(p.cidade, cidade))) return false;
    if (equipe && !contem(carga.motorista_nome, equipe) && !contem(carga.placa, equipe)) return false;
    if (busca) {
      const casaNumero = String(carga.numero).includes(busca);
      const casaPlaca = contem(carga.placa, busca);
      const casaMotorista = contem(carga.motorista_nome, busca);
      const casaCliente = carga.paradas.some((p) => contem(p.cliente_nome, busca));
      if (!casaNumero && !casaPlaca && !casaMotorista && !casaCliente) return false;
    }
    return true;
  });

  filtradas.sort((a, b) => {
    const ta = Date.parse(a.created_at);
    const tb = Date.parse(b.created_at);
    if (Number.isFinite(ta) && Number.isFinite(tb) && ta !== tb) return tb - ta;
    return b.numero - a.numero;
  });

  const inicio = (filtros.pagina - 1) * filtros.limite;
  const cargas = filtradas.slice(inicio, inicio + filtros.limite);
  const total = filtradas.length;

  return {
    cargas,
    gps_sem_sinal_minutos: 15,
    gerado_em: new Date(agoraMs).toISOString(),
    meta: {
      total,
      pagina: filtros.pagina,
      limite: filtros.limite,
      tem_mais: filtros.pagina * filtros.limite < total,
      truncada: total > cargas.length,
    },
  };
}
