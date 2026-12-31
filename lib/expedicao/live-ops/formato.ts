import type { EventoTimeline, FonteTimeline } from "./contrato";

const FUSO = "America/Sao_Paulo";

export function formatarHora(iso: string | null | undefined, tagIdioma: string): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return new Intl.DateTimeFormat(tagIdioma, { hour: "2-digit", minute: "2-digit", timeZone: FUSO }).format(d);
}

export function formatarHoraComSegundos(iso: string | null | undefined, tagIdioma: string): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return new Intl.DateTimeFormat(tagIdioma, {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    timeZone: FUSO,
  }).format(d);
}

export function formatarDataHora(iso: string | null | undefined, tagIdioma: string): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return new Intl.DateTimeFormat(tagIdioma, {
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: FUSO,
  }).format(d);
}

export function formatarData(iso: string | null | undefined, tagIdioma: string): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return new Intl.DateTimeFormat(tagIdioma, { day: "2-digit", month: "2-digit", year: "numeric", timeZone: FUSO }).format(d);
}

export function formatarMoeda(cents: number, tagIdioma: string): string {
  return (cents / 100).toLocaleString(tagIdioma, { style: "currency", currency: "BRL" });
}

export function formatarDistancia(metros: number | null): string {
  if (metros == null) return "—";
  if (metros < 1000) return `${Math.round(metros)} m`;
  return `${(metros / 1000).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} km`;
}

export function formatarDuracao(segundos: number | null): string {
  if (segundos == null) return "—";
  const min = Math.round(segundos / 60);
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  const r = min % 60;
  return r === 0 ? `${h} h` : `${h} h ${String(r).padStart(2, "0")} min`;
}

export function formatarCoordenada(lat: number, lng: number, tagIdioma: string): string {
  return `${lat.toLocaleString(tagIdioma, { minimumFractionDigits: 4, maximumFractionDigits: 5 })}, ${lng.toLocaleString(tagIdioma, { minimumFractionDigits: 4, maximumFractionDigits: 5 })}`;
}

export function rotuloDaFonteTimeline(fonte: FonteTimeline): string {
  switch (fonte) {
    case "auditoria":
      return "Auditoria";
    case "event_log":
      return "Evento técnico";
    default:
      return "Estado atual";
  }
}

export function rotuloDoMotivoDaLacuna(motivo: string | null): string {
  if (!motivo) return "Sem registro disponível neste período.";
  if (motivo === "sem_evento_registrado_no_periodo") {
    return "O histórico não registrou eventos neste intervalo.";
  }
  return motivo;
}

export function rotuloDeStatus(valor: string): string {
  const texto = valor.replaceAll("_", " ").trim();
  if (!texto) return "—";
  return texto.charAt(0).toUpperCase() + texto.slice(1);
}

export function textoDoDetalheDoEvento(evento: EventoTimeline, tagIdioma: string): string[] {
  const linhas: string[] = [];
  const d = evento.detalhes;
  if (typeof d.status_antes === "string" || typeof d.status_depois === "string") {
    const antes = typeof d.status_antes === "string" ? rotuloDeStatus(d.status_antes) : null;
    const depois = typeof d.status_depois === "string" ? rotuloDeStatus(d.status_depois) : null;
    if (antes && depois) linhas.push(`${antes} → ${depois}`);
    else if (depois) linhas.push(`Status: ${depois}`);
    else if (antes) linhas.push(`Status anterior: ${antes}`);
  } else if (typeof d.status === "string" && d.status.trim()) {
    linhas.push(`Status: ${rotuloDeStatus(d.status)}`);
  }
  if (typeof d.motivo === "string" && d.motivo.trim()) linhas.push(`Motivo: ${d.motivo.trim()}`);
  if (typeof d.versao === "number") linhas.push(`Versão ${d.versao}`);
  if (typeof d.latitude === "number" && typeof d.longitude === "number") {
    linhas.push(`Coordenada ${formatarCoordenada(d.latitude, d.longitude, tagIdioma)}`);
  }
  if (evento.tipo === "comprovante" || evento.tipo === "shipment.proof_uploaded") {
    linhas.push("Comprovante registrado");
  }
  if (evento.tipo === "geocodificacao_solicitada") {
    linhas.push("Pedido técnico de geocodificação (não confirma que o endereço foi localizado)");
  }
  return linhas;
}

const ROTULOS_DOS_EVENTOS: Readonly<Record<string, string>> = {
  // Vocabulário canônico de `lib/audit/actions.ts` (ações de carga/pedido).
  "shipment.created": "Carga criada",
  "shipment.updated": "Carga atualizada",
  "shipment.deleted": "Carga excluída",
  "shipment.conciliado": "Carga conciliada",
  "shipment.fechamento_salvo": "Fechamento salvo",
  "shipment.romaneio_gerado": "Romaneio gerado",
  "shipment.fechamento_pdf_gerado": "Fechamento em PDF gerado",
  "shipment_order.status": "Status do pedido alterado",
  "shipment_order.removed": "Pedido removido da carga",
  "shipment_order.added": "Pedido adicionado à carga",
  "shipment_order.separado": "Pedido separado",
  "shipment.separacao_lote": "Separação em lote",
  "shipment_order.reconferido": "Pedido reconferido",
  "shipment.proof_uploaded": "Comprovante registrado",
  "shipment.rota.geocodificada": "Endereço geocodificado",
  "shipment.rota.posicao_manual": "Posição manual registrada",
  "shipment.rota.ordenada": "Rota ordenada",
  "shipment.rota.iniciada": "Rota iniciada",
  "shipment.rota.finalizada": "Rota finalizada",
  "shipment.rota.distribuida": "Rota distribuída por veículo",
  "shipment.rota.entrada_marcada": "Entrada marcada",
  "shipment.rota.entrada_confirmada": "Entrada confirmada",
  "shipment.google_check.registrado": "Checagem Google Maps registrada",
  "shipment.google_check.atualizado": "Checagem Google Maps atualizada",
  // Aliases legados/sintéticos e estados derivados da timeline.
  "carga_criada": "Carga criada",
  "pedido_separado": "Pedido separado",
  "pedido_entregue": "Pedido entregue",
  "rota_iniciada": "Rota iniciada",
  "rota_finalizada": "Rota finalizada",
  "rota_confirmada_pelo_motorista": "Rota confirmada pelo motorista",
  "shipment.rota.confirmada": "Rota confirmada pelo motorista",
  "shipment.rota.confirmar": "Rota confirmada pelo motorista",
  "geocodificacao_solicitada": "Pedido de geocodificação",
  "entrada_confirmada": "Entrada confirmada",
  "comprovante": "Comprovante registrado",
  "fechamento_salvo": "Fechamento salvo",
};

/** Rótulo humano do evento; nunca devolve o código cru de auditoria. */
export function rotuloDoEventoDaTimeline(tipo: string): string {
  return ROTULOS_DOS_EVENTOS[tipo] ?? "Evento registrado";
}
