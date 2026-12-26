/**
 * LEITURA DOS PAPÉIS `--map-*` EM RUNTIME — nenhum hex solto em componente.
 *
 * O fallback visual mora só em `app/globals.css`; aqui os componentes leem o
 * valor vivo pelo `data-theme` do documento. `corDoEstadoCss` devolve `var()`
 * (funciona nos marcadores DOM); `lerPaletaDoMapa` resolve os valores para os
 * ícones SVG do Google Maps (data URL não enxerga variáveis CSS da página).
 */
import type { TemaDoMapa } from "@/lib/mapas/provedor";
import type { EstadoDoPino } from "@/lib/rotas/pinos";

/** Símbolo legível do estado (além da cor) para cluster/legenda/listas. */
export const SIMBOLO_DO_ESTADO: Record<EstadoDoPino, string> = {
  pendente: "•",
  proxima: "→",
  atendimento: "◉",
  entregue: "✓",
  problema: "!",
};

export const VAR_DO_ESTADO: Record<EstadoDoPino, string> = {
  pendente: "--map-state-queued",
  proxima: "--map-state-next",
  atendimento: "--map-state-active",
  entregue: "--map-state-done",
  problema: "--map-state-issue",
};

export function corDoEstadoCss(estado: EstadoDoPino): string {
  return `var(${VAR_DO_ESTADO[estado]})`;
}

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
  borderControl: string;
  accent: string;
  accentFg: string;
}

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
  borderControl: "--color-border-control",
  accent: "--color-accent",
  accentFg: "--color-accent-fg",
};

/** Lê os tokens computados do documento (chamado só no cliente, após o CSS). */
export function lerPaletaDoMapa(_tema?: TemaDoMapa): PaletaDoMapa {
  const saida = Object.fromEntries(Object.keys(VARIAVEIS).map((k) => [k, ""])) as unknown as PaletaDoMapa;
  if (typeof document === "undefined") return saida;
  const css = getComputedStyle(document.documentElement);
  for (const chave of Object.keys(VARIAVEIS) as Array<keyof PaletaDoMapa>) {
    saida[chave] = css.getPropertyValue(VARIAVEIS[chave]).trim();
  }
  return saida;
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
