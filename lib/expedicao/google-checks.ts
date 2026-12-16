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
  | "decisao_nao_registrada";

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

interface CheckParaGate {
  destination_id: string;
  status: string | null;
  justificativa_excecao: string | null;
}

function statusValido(status: string | null | undefined): GoogleCheckStatus {
  return (GOOGLE_CHECK_STATUS as readonly string[]).includes(status ?? "")
    ? (status as GoogleCheckStatus)
    : "pendente";
}

/**
 * O motivo pelo qual um destino ainda NÃO libera a carga, ou null se libera.
 *
 * - `confirmado` libera;
 * - `sem_ficha_google` só libera com justificativa/fallback escrito;
 * - `divergente`/`erro` só liberam com decisão registrada em
 *   `justificativa_excecao` (o status continua visível na UI como divergência);
 * - `pendente` ou linha ausente nunca liberam.
 */
export function motivoBloqueioGoogle(check: CheckParaGate | undefined): MotivoBloqueioGoogle | null {
  if (!check) return "sem_checagem";
  const status = statusValido(check.status);
  if (status === "confirmado") return null;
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
      lista.map((c) => ({
        destination_id: c.destination_id,
        status: c.status,
        justificativa_excecao: c.justificativa_excecao,
      })),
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
