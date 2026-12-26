import type { EventoTimeline, FonteTimeline } from "./contrato";

const FUSO = "America/Sao_Paulo";

export function formatarHora(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return new Intl.DateTimeFormat("pt-BR", { hour: "2-digit", minute: "2-digit", timeZone: FUSO }).format(d);
}

export function formatarHoraComSegundos(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return new Intl.DateTimeFormat("pt-BR", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    timeZone: FUSO,
  }).format(d);
}

export function formatarDataHora(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return new Intl.DateTimeFormat("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: FUSO,
  }).format(d);
}

export function formatarData(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return new Intl.DateTimeFormat("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric", timeZone: FUSO }).format(d);
}

export function formatarMoeda(cents: number): string {
  return (cents / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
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

export function formatarCoordenada(lat: number, lng: number): string {
  return `${lat.toLocaleString("pt-BR", { minimumFractionDigits: 4, maximumFractionDigits: 5 })}, ${lng.toLocaleString("pt-BR", { minimumFractionDigits: 4, maximumFractionDigits: 5 })}`;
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

export function textoDoDetalheDoEvento(evento: EventoTimeline): string[] {
  const linhas: string[] = [];
  const d = evento.detalhes;
  if (typeof d.status_antes === "string" || typeof d.status_depois === "string") {
    const antes = typeof d.status_antes === "string" ? d.status_antes.replaceAll("_", " ") : null;
    const depois = typeof d.status_depois === "string" ? d.status_depois.replaceAll("_", " ") : null;
    if (antes && depois) linhas.push(`${antes} → ${depois}`);
    else if (depois) linhas.push(`Status: ${depois}`);
  }
  if (typeof d.motivo === "string" && d.motivo.trim()) linhas.push(`Motivo: ${d.motivo}`);
  if (typeof d.versao === "number") linhas.push(`Versão ${d.versao}`);
  if (typeof d.latitude === "number" && typeof d.longitude === "number") {
    linhas.push(`Coordenada ${formatarCoordenada(d.latitude, d.longitude)}`);
  }
  if (evento.tipo === "comprovante" || evento.tipo === "shipment.proof_uploaded") {
    linhas.push("Comprovante registrado");
  }
  if (evento.tipo === "geocodificacao_solicitada") {
    linhas.push("Pedido técnico de geocodificação (não confirma que o endereço foi localizado)");
  }
  return linhas;
}
