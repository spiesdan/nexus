/**
 * CHECAGEM GOOGLE MAPS DOS DESTINOS — a regra e o gate.
 *
 * Regra do dono (16/12/2026): toda carga tem de passar por checagem de
 * nome+endereço no Google Maps antes de ir para `em_rota`. A evidência mora em
 * `shipment_destination_google_checks` (0388); aqui fica a decisão, pura e
 * testável sem banco, para a rota e a API lerem exatamente a mesma régua.
 *
 * O gate é aplicado só na transição `montando → em_rota`. Carga que já está
 * em rota não é reavaliada: retroagir um portão sobre uma estrada onde o
 * caminhão já está só quebraria a operação atual.
 */
import type { createClient } from "@/lib/supabase/server";

type Supabase = Awaited<ReturnType<typeof createClient>>;

export const GOOGLE_CHECK_STATUS = [
  "pendente",
  "confirmado",
  "divergente",
  "sem_ficha_google",
  "erro",
] as const;

export type GoogleCheckStatus = (typeof GOOGLE_CHECK_STATUS)[number];

export const ROTULO_GOOGLE_CHECK: Record<GoogleCheckStatus, string> = {
  pendente: "Pendente",
  confirmado: "Confirmado no Google Maps",
  divergente: "Divergente",
  sem_ficha_google: "Sem ficha no Google Maps",
  erro: "Erro na checagem",
};

export interface GoogleCheck {
  id: string;
  organization_id: string;
  shipment_id: string;
  shipment_order_id: string | null;
  destination_id: string;
  status: GoogleCheckStatus;
  empresa_consultada: string | null;
  endereco_consultado: string | null;
  consulta: string | null;
  resultado_nome: string | null;
  latitude_google: number | null;
  longitude_google: number | null;
  fonte: string | null;
  url_ref: string | null;
  evidencia_path: string | null;
  evidencia_sha256: string | null;
  checked_at: string | null;
  checked_by: string | null;
  justificativa_excecao: string | null;
  versao: number;
  criado_em: string;
  atualizado_em: string;
}

export type MotivoBloqueioGoogle =
  | "sem_checagem"
  | "pendente"
  | "sem_justificativa"
  | "decisao_nao_registrada"
  | "sem_evidencia";

export interface BloqueioGoogle {
  destination_id: string;
  status: GoogleCheckStatus;
  motivo: MotivoBloqueioGoogle;
}

export interface GateGoogle {
  liberado: boolean;
  total: number;
  confirmados: number;
  sem_ficha_google: number;
  divergentes: number;
  erros: number;
  pendentes: number;
  bloqueios: BloqueioGoogle[];
  erro_consulta?: string | null;
}

export interface CheckParaGate {
  destination_id: string;
  status: string | null;
  justificativa_excecao?: string | null;
  /** Evidência da checagem — obrigatória para `confirmado` liberar. */
  empresa_consultada?: string | null;
  endereco_consultado?: string | null;
  resultado_nome?: string | null;
  latitude_google?: number | null;
  longitude_google?: number | null;
  fonte?: string | null;
  url_ref?: string | null;
  evidencia_path?: string | null;
  evidencia_sha256?: string | null;
  checked_at?: string | null;
  checked_by?: string | null;
}

const CAMPOS_DE_EVIDENCIA = [
  "empresa_consultada",
  "endereco_consultado",
  "resultado_nome",
  "latitude_google",
  "longitude_google",
  "fonte",
  "url_ref",
  "evidencia_path",
  "evidencia_sha256",
  "checked_at",
  "checked_by",
] as const;

function textoPreenchido(valor: string | null | undefined): boolean {
  return Boolean((valor ?? "").trim());
}

/**
 * A evidência real de `confirmado`: o que foi consultado, o que foi achado, as
 * coordenadas do Google, uma URL/fonte com URL, o arquivo + sha256 e quando/por
 * quem. Sem isto o status não libera a carga — `confirmado` vazio era um
 * atalho para pular o portão.
 */
export function evidenciaConfirmadaCompleta(check: CheckParaGate): boolean {
  const url = (check.url_ref ?? "").trim();
  const fonte = (check.fonte ?? "").trim();
  const temUrl = /^https?:\/\/[^\s]+$/i.test(url) || /https?:\/\/[^\s]+/i.test(fonte);
  return (
    textoPreenchido(check.empresa_consultada) &&
    textoPreenchido(check.endereco_consultado) &&
    textoPreenchido(check.resultado_nome) &&
    typeof check.latitude_google === "number" &&
    Number.isFinite(check.latitude_google) &&
    typeof check.longitude_google === "number" &&
    Number.isFinite(check.longitude_google) &&
    temUrl &&
    textoPreenchido(check.evidencia_path) &&
    /^[a-f0-9]{64}$/i.test((check.evidencia_sha256 ?? "").trim()) &&
    textoPreenchido(check.checked_at) &&
    textoPreenchido(check.checked_by)
  );
}

/**
 * Algum campo de evidência veio no objeto? A leitura do banco sempre passa o
 * registro completo (`checkParaGate`), e 100% dos chamadores de produção
 * (carregarGateGoogleDaCarga, rota GET/POST de google-checks e rota/_carga)
 * usam `checkParaGate`. A forma mínima de 3 campos fica só para chamadas puras
 * antigas/harness de QA: nesse formato não há como medir a evidência aqui e o
 * schema/POST já recusam `confirmado` vazio antes de chegar ao gate.
 */
function trazFormatoDeEvidencia(check: CheckParaGate): boolean {
  return CAMPOS_DE_EVIDENCIA.some((campo) => Object.prototype.hasOwnProperty.call(check, campo));
}

/** Converte a linha completa do banco na forma que o gate avalia. */
export function checkParaGate(check: GoogleCheck): CheckParaGate {
  return {
    destination_id: check.destination_id,
    status: check.status,
    justificativa_excecao: check.justificativa_excecao,
    empresa_consultada: check.empresa_consultada,
    endereco_consultado: check.endereco_consultado,
    resultado_nome: check.resultado_nome,
    latitude_google: check.latitude_google,
    longitude_google: check.longitude_google,
    fonte: check.fonte,
    url_ref: check.url_ref,
    evidencia_path: check.evidencia_path,
    evidencia_sha256: check.evidencia_sha256,
    checked_at: check.checked_at,
    checked_by: check.checked_by,
  };
}

function statusValido(status: string | null | undefined): GoogleCheckStatus {
  return (GOOGLE_CHECK_STATUS as readonly string[]).includes(status ?? "")
    ? (status as GoogleCheckStatus)
    : "pendente";
}

/**
 * O motivo pelo qual um destino ainda NÃO libera a carga, ou null se libera.
 *
 * - `confirmado` libera só com evidência real completa (empresa, endereço,
 *   resultado, coordenadas, URL/fonte com URL, arquivo + sha256, checked_at/by);
 * - `sem_ficha_google` só libera com justificativa/fallback escrito;
 * - `divergente`/`erro` só liberam com decisão registrada em
 *   `justificativa_excecao` (o status continua visível na UI como divergência);
 * - `pendente` ou linha ausente nunca liberam.
 */
export function motivoBloqueioGoogle(check: CheckParaGate | undefined): MotivoBloqueioGoogle | null {
  if (!check) return "sem_checagem";
  const status = statusValido(check.status);
  if (status === "confirmado") {
    if (trazFormatoDeEvidencia(check) && !evidenciaConfirmadaCompleta(check)) return "sem_evidencia";
    return null;
  }
  const temJustificativa = Boolean((check.justificativa_excecao ?? "").trim());
  if (status === "sem_ficha_google") return temJustificativa ? null : "sem_justificativa";
  if (status === "divergente" || status === "erro") {
    return temJustificativa ? null : "decisao_nao_registrada";
  }
  return "pendente";
}

export function avaliarGateGoogle(
  destinos: readonly string[],
  checks: readonly CheckParaGate[],
): GateGoogle {
  const unicos = [...new Set(destinos.filter(Boolean))];
  const porDestino = new Map<string, CheckParaGate>();
  for (const c of checks) porDestino.set(c.destination_id, c);

  const gate: GateGoogle = {
    liberado: true,
    total: unicos.length,
    confirmados: 0,
    sem_ficha_google: 0,
    divergentes: 0,
    erros: 0,
    pendentes: 0,
    bloqueios: [],
  };

  for (const destino of unicos) {
    const check = porDestino.get(destino);
    const status = statusValido(check?.status);
    if (status === "confirmado") gate.confirmados += 1;
    else if (status === "sem_ficha_google") gate.sem_ficha_google += 1;
    else if (status === "divergente") gate.divergentes += 1;
    else if (status === "erro") gate.erros += 1;
    else gate.pendentes += 1;

    const motivo = motivoBloqueioGoogle(check);
    if (motivo) {
      gate.bloqueios.push({ destination_id: destino, status, motivo });
    }
  }

  gate.liberado = gate.bloqueios.length === 0;
  return gate;
}

export function gateGoogleIndisponivel(mensagem: string): GateGoogle {
  return {
    liberado: false,
    total: 0,
    confirmados: 0,
    sem_ficha_google: 0,
    divergentes: 0,
    erros: 0,
    pendentes: 0,
    bloqueios: [],
    erro_consulta: mensagem,
  };
}

export interface DestinoDaCargaGoogle {
  destination_id: string;
  shipment_order_id: string | null;
}

/**
 * Lê os destinos da carga e as checagens gravadas e devolve o gate.
 * Erro de leitura é fail-closed (nunca libera por não conseguir consultar).
 */
export async function carregarGateGoogleDaCarga(
  supabase: Supabase,
  orgId: string,
  shipmentId: string,
): Promise<{ gate: GateGoogle; destinos: DestinoDaCargaGoogle[]; checks: GoogleCheck[] }> {
  const { data: itens, error: erroItens } = await supabase
    .from("shipment_orders")
    .select("id, destination_id")
    .eq("organization_id", orgId)
    .eq("shipment_id", shipmentId)
    .order("sequencia");
  if (erroItens) {
    return {
      gate: gateGoogleIndisponivel("Não foi possível ler os destinos da carga."),
      destinos: [],
      checks: [],
    };
  }

  const destinos: DestinoDaCargaGoogle[] = [];
  const porDestino = new Set<string>();
  for (const item of (itens ?? []) as unknown as { id: string; destination_id: string | null }[]) {
    if (!item.destination_id) continue;
    if (porDestino.has(item.destination_id)) continue;
    porDestino.add(item.destination_id);
    destinos.push({ destination_id: item.destination_id, shipment_order_id: item.id });
  }

  if (destinos.length === 0) {
    return { gate: avaliarGateGoogle([], []), destinos: [], checks: [] };
  }

  const ids = destinos.map((d) => d.destination_id);
  const { data: checks, error: erroChecks } = await supabase
    .from("shipment_destination_google_checks")
    .select("*")
    .eq("organization_id", orgId)
    .eq("shipment_id", shipmentId)
    .in("destination_id", ids);
  if (erroChecks) {
    return {
      gate: gateGoogleIndisponivel("Não foi possível ler as checagens Google Maps."),
      destinos,
      checks: [],
    };
  }

  const lista = (checks ?? []) as unknown as GoogleCheck[];
  return {
    gate: avaliarGateGoogle(
      ids,
      lista.map((c) => checkParaGate(c)),
    ),
    destinos,
    checks: lista,
  };
}

export function mensagemBloqueioGoogle(gate: GateGoogle): string {
  if (gate.erro_consulta) return gate.erro_consulta;
  const n = gate.bloqueios.length;
  if (n === 0) return "Checagem Google Maps liberada.";
  return `${n} destino(s) sem checagem Google Maps aprovada. Registre a checagem ou a justificativa antes de colocar a carga em rota.`;
}
