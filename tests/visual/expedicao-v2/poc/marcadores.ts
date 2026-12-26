/**
 * MARCADORES DA POC — reimplementação limpa sobre os papéis `--map-*` do Nexus,
 * sem HTML/CSS do Fleetbase.
 *
 * A semântica de estado (cor + símbolo + rótulo, alvo 44 px, a próxima nunca
 * escondida atrás de grupo) vem de `lib/rotas/pinos.ts`; o desenho usa os
 * papéis da direção de design F0 (claro/escuro via tokens de `app/globals.css`).
 */
import { ALVO_TOQUE_PX, PINOS, type EstadoDoPino } from "@/lib/rotas/pinos";

import { corDoEstadoCss, corDoEstadoPaleta, lerTokensDoMapa } from "./tokens-mapa";

export interface DadosMarcadorPino {
  chave: string;
  ordem: number;
  estado: EstadoDoPino;
  titulo: string;
  selecionado?: boolean;
}

function textoDoPino(dados: DadosMarcadorPino): string {
  const token = PINOS[dados.estado];
  return token.simbolo ?? String(dados.ordem);
}

/** Elemento DOM do pino (usado pelos `Marker` do MapLibre). */
export function criarElementoPino(dados: DadosMarcadorPino): HTMLButtonElement {
  const token = PINOS[dados.estado];
  const cor = corDoEstadoCss(dados.estado);
  const botao = document.createElement("button");
  botao.type = "button";
  botao.className = "poc-marcador";
  botao.setAttribute("data-pino", dados.estado);
  botao.setAttribute("data-chave", dados.chave);
  botao.setAttribute("data-alvo", String(ALVO_TOQUE_PX));
  botao.setAttribute("aria-label", dados.titulo);
  botao.title = dados.titulo;
  botao.style.cssText = [
    "position:relative",
    "width:44px",
    "height:52px",
    "padding:0",
    "border:0",
    "background:transparent",
    "cursor:pointer",
    "display:flex",
    "align-items:flex-start",
    "justify-content:center",
    "filter:drop-shadow(0 3px 4px rgba(0,0,0,.35))",
  ].join(";");

  const tamanho = token.tamanho;
  const anelSelecao = dados.selecionado
    ? "box-shadow:0 0 0 3px var(--map-pin-ring, #fff), 0 0 0 5px var(--map-state-next, #2563eb);"
    : "box-shadow:0 0 0 2px var(--map-pin-ring, #fff);";
  const selo = token.numeroEmSelo
    ? `<span aria-hidden="true" style="position:absolute;right:2px;top:0;min-width:20px;height:20px;padding:0 4px;` +
      `border-radius:10px;background:var(--map-pin-ring, #fff);color:var(--map-bg, #171723);` +
      `font:800 12px/19px system-ui,-apple-system,sans-serif;text-align:center;border:1.5px solid ${cor};pointer-events:none">${dados.ordem}</span>`
    : "";
  botao.innerHTML =
    `<span aria-hidden="true" style="position:relative;display:flex;align-items:center;justify-content:center;` +
    `width:${tamanho}px;height:${tamanho}px;border-radius:9999px;background:${cor};` +
    `color:var(--map-pin-text, #ffffff);font:700 ${tamanho >= 40 ? "16px" : "13px"}/1 system-ui,-apple-system,sans-serif;` +
    `${anelSelecao}">${textoDoPino(dados)}</span>` +
    `<span aria-hidden="true" style="position:absolute;left:50%;bottom:4px;transform:translateX(-50%);width:0;height:0;` +
    `border-left:6px solid transparent;border-right:6px solid transparent;border-top:10px solid ${cor}"></span>` +
    selo;
  return botao;
}

/** Cluster: pílula neutra com contagem + ponto do estado mais urgente. */
export function criarElementoCluster(quantidade: number, piorEstado: EstadoDoPino, titulo: string): HTMLButtonElement {
  const botao = document.createElement("button");
  botao.type = "button";
  botao.className = "poc-marcador";
  botao.setAttribute("data-marcador", "grupo");
  botao.setAttribute("data-alvo", String(ALVO_TOQUE_PX));
  botao.setAttribute("aria-label", titulo);
  botao.title = titulo;
  botao.style.cssText = [
    "position:relative",
    "width:44px",
    "height:44px",
    "padding:0",
    "border:0",
    "background:transparent",
    "cursor:pointer",
    "display:flex",
    "align-items:center",
    "justify-content:center",
  ].join(";");
  botao.innerHTML =
    `<span aria-hidden="true" style="min-width:44px;height:32px;padding:0 10px;border-radius:16px;` +
    `background:var(--map-attribution-bg, #fff);border:1.5px solid var(--color-border-strong, #d4d4d4);` +
    `display:inline-flex;align-items:center;justify-content:center;gap:6px;color:var(--color-text, #171717);` +
    `font:700 13px/1 system-ui,-apple-system,sans-serif;box-shadow:0 2px 5px rgba(0,0,0,.25)">` +
    `<span style="width:8px;height:8px;border-radius:9999px;background:${corDoEstadoCss(piorEstado)}"></span>${quantidade}</span>`;
  return botao;
}

export function criarElementoOrigem(titulo: string): HTMLDivElement {
  const div = document.createElement("div");
  div.setAttribute("data-marcador", "origem");
  div.setAttribute("role", "img");
  div.setAttribute("aria-label", titulo);
  div.title = titulo;
  div.style.cssText = "width:44px;height:44px;display:flex;align-items:center;justify-content:center;";
  div.innerHTML =
    `<span aria-hidden="true" style="width:34px;height:34px;border-radius:10px;` +
    `background:var(--color-accent, #171717);border:2.5px solid var(--map-pin-ring, #fff);` +
    `display:flex;align-items:center;justify-content:center;box-shadow:0 2px 4px rgba(0,0,0,.3)">` +
    `<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="var(--color-accent-fg, #fafafa)" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">` +
    `<path d="M3 21V8l9-5 9 5v13"/><path d="M7 21v-8h10v8"/><path d="M7 17h10"/></svg></span>`;
  return div;
}

export function criarElementoMotorista(titulo: string): HTMLDivElement {
  const div = document.createElement("div");
  div.setAttribute("data-marcador", "motorista");
  div.setAttribute("role", "img");
  div.setAttribute("aria-label", titulo);
  div.title = titulo;
  div.style.cssText = "width:44px;height:44px;display:flex;align-items:center;justify-content:center;";
  div.innerHTML =
    `<span aria-hidden="true" style="width:36px;height:36px;border-radius:9999px;` +
    `background:var(--color-surface, #fff);border:3px solid var(--map-state-next, #2563eb);` +
    `display:flex;align-items:center;justify-content:center;box-shadow:0 2px 5px rgba(0,0,0,.3)">` +
    `<svg width="17" height="17" viewBox="0 0 24 24" fill="var(--map-state-next, #2563eb)"><path d="M12 3l7 18-7-4-7 4z"/></svg></span>`;
  return div;
}

/** SVG em data URL para os marcadores clássicos do Google Maps. */
export function svgPino(dados: DadosMarcadorPino): {
  url: string;
  width: number;
  height: number;
  anchorX: number;
  anchorY: number;
} {
  const paleta = lerTokensDoMapa();
  const token = PINOS[dados.estado];
  const cor = corDoEstadoPaleta(paleta, dados.estado);
  const width = 48;
  const height = 58;
  const cx = width / 2;
  const cy = 22;
  const r = token.tamanho >= 40 ? 19 : 15;
  const anel = dados.selecionado
    ? `<circle cx="${cx}" cy="${cy}" r="${r + 5}" fill="none" stroke="${paleta.stateNext}" stroke-width="3"/>`
    : "";
  const selo = token.numeroEmSelo
    ? `<circle cx="${cx + 15}" cy="${cy - 15}" r="10" fill="${paleta.pinRing}" stroke="${cor}" stroke-width="2"/>` +
      `<text x="${cx + 15}" y="${cy - 10.5}" text-anchor="middle" font-family="system-ui,-apple-system,sans-serif" font-size="12" font-weight="800" fill="${paleta.bg}">${dados.ordem}</text>`
    : "";
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">` +
    `<path d="M${cx} ${height - 2} L${cx - 8} ${cy + r - 4} L${cx + 8} ${cy + r - 4} Z" fill="${cor}" stroke="${paleta.pinRing}" stroke-width="3"/>` +
    `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${cor}" stroke="${paleta.pinRing}" stroke-width="3"/>` +
    anel +
    `<text x="${cx}" y="${cy + (token.simbolo ? 6 : 5)}" text-anchor="middle" font-family="system-ui,-apple-system,sans-serif" font-size="${token.tamanho >= 40 ? 17 : 14}" font-weight="700" fill="${paleta.pinText}">${textoDoPino(dados)}</text>` +
    selo +
    `</svg>`;
  return {
    url: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`,
    width,
    height,
    anchorX: cx,
    anchorY: height,
  };
}

export function svgCluster(quantidade: number, piorEstado: EstadoDoPino): {
  url: string;
  width: number;
  height: number;
  anchorX: number;
  anchorY: number;
} {
  const paleta = lerTokensDoMapa();
  const width = 60;
  const height = 40;
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">` +
    `<rect x="2" y="4" width="${width - 4}" height="32" rx="16" fill="${paleta.attributionBg}" stroke="${paleta.borderStrong}" stroke-width="2"/>` +
    `<circle cx="17" cy="20" r="4.5" fill="${corDoEstadoPaleta(paleta, piorEstado)}"/>` +
    `<text x="38" y="25" text-anchor="middle" font-family="system-ui,-apple-system,sans-serif" font-size="14" font-weight="700" fill="${paleta.text}">${quantidade}</text>` +
    `</svg>`;
  return {
    url: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`,
    width,
    height,
    anchorX: width / 2,
    anchorY: height / 2,
  };
}

export function svgOrigem(): { url: string; width: number; height: number; anchorX: number; anchorY: number } {
  const paleta = lerTokensDoMapa();
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40" viewBox="0 0 40 40">` +
    `<rect x="3" y="3" width="34" height="34" rx="10" fill="${paleta.route}" stroke="${paleta.pinRing}" stroke-width="2.5"/>` +
    `<path d="M11 31V16l9-5 9 5v15M16 31v-8h8v8M16 26h8" fill="none" stroke="${paleta.pinRing}" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>` +
    `</svg>`;
  return { url: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`, width: 40, height: 40, anchorX: 20, anchorY: 20 };
}

export function svgMotorista(): { url: string; width: number; height: number; anchorX: number; anchorY: number } {
  const paleta = lerTokensDoMapa();
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40" viewBox="0 0 40 40">` +
    `<circle cx="20" cy="20" r="16" fill="${paleta.surface}" stroke="${paleta.stateNext}" stroke-width="3"/>` +
    `<path d="M20 9l7 18-7-4-7 4z" fill="${paleta.stateNext}"/>` +
    `</svg>`;
  return { url: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`, width: 40, height: 40, anchorX: 20, anchorY: 20 };
}

/** Estilos injetados uma vez para foco visível dos marcadores DOM. */
export function instalarEstilosDosMarcadores(): void {
  if (document.getElementById("poc-marcadores-estilo")) return;
  const el = document.createElement("style");
  el.id = "poc-marcadores-estilo";
  el.textContent = `
    .poc-marcador:focus-visible { outline: 3px solid var(--map-state-next, #2563eb); outline-offset: 2px; border-radius: 9999px; }
  `;
  document.head.appendChild(el);
}
