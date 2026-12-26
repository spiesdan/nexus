/**
 * PAPÉIS DO MAPA — leitura dos tokens `--map-*` de `app/globals.css`.
 *
 * Componente não espalha hex solto: o fallback existe em UM lugar (tabela de
 * referência da direção de design §2.3) e o valor vivo vem sempre do CSS, para
 * claro/escuro acompanharem o `data-theme` do Nexus.
 */
import type { TemaDoMapa } from "@/lib/mapas/provedor";
import type { EstadoDoPino } from "@/lib/rotas/pinos";

export interface PaletaDoMapa {
  bg: string;
  road: string;
  roadMajor: string;
  water: string;
  park: string;
  label: string;
  block: string;
  route: string;
  routeHalo: string;
  routeSecondary: string;
  stateQueued: string;
  stateNext: string;
  stateActive: string;
  stateDone: string;
  stateIssue: string;
  pinRing: string;
  pinText: string;
  attributionBg: string;
  surface: string;
  text: string;
  borderStrong: string;
  focus: string;
}

export const VAR_DO_ESTADO: Record<EstadoDoPino, string> = {
  pendente: "--map-state-queued",
  proxima: "--map-state-next",
  atendimento: "--map-state-active",
  entregue: "--map-state-done",
  problema: "--map-state-issue",
};

const FALLBACK_CLARO: PaletaDoMapa = {
  bg: "#f1f0ec",
  road: "#ffffff",
  roadMajor: "#f7f1dc",
  water: "#d6e4ea",
  park: "#e4eadf",
  label: "#525252",
  block: "#e8e5de",
  route: "#171717",
  routeHalo: "#ffffff",
  routeSecondary: "#8a8780",
  stateQueued: "#475569",
  stateNext: "#2563eb",
  stateActive: "#b45309",
  stateDone: "#15803d",
  stateIssue: "#dc2626",
  pinRing: "#ffffff",
  pinText: "#ffffff",
  attributionBg: "rgba(255,255,255,0.92)",
  surface: "#ffffff",
  text: "#0a0a0a",
  borderStrong: "#d4d4d4",
  focus: "#737373",
};

const FALLBACK_ESCURO: PaletaDoMapa = {
  ...FALLBACK_CLARO,
  bg: "#17191b",
  road: "#282b2e",
  roadMajor: "#3b362b",
  water: "#16262d",
  park: "#1a241c",
  label: "#a8a8a8",
  block: "#202326",
  route: "#e5e5e5",
  routeHalo: "#0a0a0a",
  routeSecondary: "#6b7075",
  pinRing: "#fafafa",
  attributionBg: "rgba(23,23,23,0.92)",
  surface: "#171717",
  text: "#fafafa",
  borderStrong: "rgba(255,255,255,0.20)",
  focus: "#737373",
};

const VARIAVEIS: Record<keyof PaletaDoMapa, string> = {
  bg: "--map-bg",
  road: "--map-road",
  roadMajor: "--map-road-major",
  water: "--map-water",
  park: "--map-park",
  label: "--map-label",
  block: "--map-block",
  route: "--map-route",
  routeHalo: "--map-route-halo",
  routeSecondary: "--map-route-secondary",
  stateQueued: "--map-state-queued",
  stateNext: "--map-state-next",
  stateActive: "--map-state-active",
  stateDone: "--map-state-done",
  stateIssue: "--map-state-issue",
  pinRing: "--map-pin-ring",
  pinText: "--map-pin-text",
  attributionBg: "--map-attribution-bg",
  surface: "--color-surface",
  text: "--color-text",
  borderStrong: "--color-border-strong",
  focus: "--color-border-control",
};

export function lerTokensDoMapa(tema: TemaDoMapa = "claro"): PaletaDoMapa {
  const fallback = tema === "escuro" ? FALLBACK_ESCURO : FALLBACK_CLARO;
  if (typeof document === "undefined") return fallback;
  const css = getComputedStyle(document.documentElement);
  const resultado = { ...fallback };
  for (const chave of Object.keys(VARIAVEIS) as Array<keyof PaletaDoMapa>) {
    const valor = css.getPropertyValue(VARIAVEIS[chave]).trim();
    if (valor) resultado[chave] = valor;
  }
  // O fallback de `bg` é a referência da direção; se o CSS ainda não aplicou
  // `data-theme`, o tema explícito garante a paleta certa.
  return { ...resultado, bg: resultado.bg || fallback.bg };
}

/** Cor CSS do estado (funciona nos dois temas sem recalcular no JS). */
export function corDoEstadoCss(estado: EstadoDoPino): string {
  return `var(${VAR_DO_ESTADO[estado]}, ${FALLBACK_CLARO[chaveDaPaleta(estado)]})`;
}

function chaveDaPaleta(estado: EstadoDoPino): keyof PaletaDoMapa {
  switch (estado) {
    case "proxima":
      return "stateNext";
    case "atendimento":
      return "stateActive";
    case "entregue":
      return "stateDone";
    case "problema":
      return "stateIssue";
    default:
      return "stateQueued";
  }
}

export function corDoEstadoPaleta(paleta: PaletaDoMapa, estado: EstadoDoPino): string {
  return paleta[chaveDaPaleta(estado)];
}
