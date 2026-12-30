/**
 * MARCADORES DO MAPA — DOM (MapLibre) e SVG data URL (Google Maps).
 *
 * Regras da direção de design F0/F1:
 *  - pino com estado em símbolo + número + cor + rótulo (nunca só cor);
 *  - anel `--map-pin-ring` SEMPRE presente, inclusive no escuro (é o que
 *    separa o fill das ruas escuras);
 *  - alvo de toque 44×44 (o desenho pode ser 32/40);
 *  - nenhum hex solto: DOM usa `var(--map-*)`; SVG do Google recebe a paleta
 *    já resolvida dos tokens computados.
 */
import type { PaletaDoMapa } from "@/lib/mapas/tokens-mapa";
import { corDoEstadoCss, corDoEstadoPaleta, SIMBOLO_DO_ESTADO } from "@/lib/mapas/tokens-mapa";
import { ALVO_TOQUE_PX, PINOS, type EstadoDoPino } from "@/lib/rotas/pinos";

export interface DadosMarcadorPino {
  paradaId: string;
  cargaId: string;
  ordem: number;
  estado: EstadoDoPino;
  titulo: string;
  selecionado?: boolean;
}

/**
 * Coerção defensiva para texto de marcador (O-3): a API real pode entregar
 * `sequencia`/contagem como string; nunca interpolar valor cru em `innerHTML`.
 * Número finito vira inteiro decimal; qualquer outra coisa vira string vazia.
 */
export function inteiroSeguroParaMarcador(valor: unknown): string {
  const numero = Number(valor);
  if (!Number.isFinite(numero)) return "";
  return String(Math.trunc(numero));
}

function textoDoPino(dados: DadosMarcadorPino): string {
  const token = PINOS[dados.estado];
  return token.simbolo ?? inteiroSeguroParaMarcador(dados.ordem);
}

export function instalarEstilosDosMarcadores(): void {
  if (typeof document === "undefined") return;
  if (document.getElementById("f1-marcadores-estilo")) return;
  const el = document.createElement("style");
  el.id = "f1-marcadores-estilo";
  // Sem hex: os papéis vêm de app/globals.css (`--map-*` e superfícies).
  el.textContent = `
    /* NÃO fixar position: relative aqui: o .maplibregl-marker posiciona o
       pino com position:absolute + transform (coordenadas do mapa). Com
       position:relative o botão entra no fluxo do contêiner e o deslocamento
       vertical passa a depender da largura/quebra dos marcadores anteriores. */
    .f1-marcador { width: 44px; height: 52px; padding: 0; border: 0;
      background: transparent; cursor: pointer; display: flex; align-items: flex-start;
      justify-content: center; border-radius: 9999px; }
    .f1-marcador:focus-visible { outline: 2px solid var(--map-state-next); outline-offset: 2px; }
    .f1-marcador-cluster { height: 44px; align-items: center; }
    .f1-pino-proxima::after { content: ""; position: absolute; left: 50%; top: 20px; width: 40px;
      height: 40px; margin-left: -20px; margin-top: -20px; border-radius: 9999px;
      box-shadow: 0 0 0 6px var(--map-state-next); opacity: 0.28;
      animation: f1-pulso 2.4s ease-out infinite; pointer-events: none; }
    @keyframes f1-pulso { 0% { transform: scale(0.95); opacity: 0.32; }
      70% { transform: scale(1.45); opacity: 0; } 100% { transform: scale(1.45); opacity: 0; } }
    @media (prefers-reduced-motion: reduce) { .f1-pino-proxima::after { animation: none; opacity: 0.22; } }
    .f1-motorista { width: 44px; height: 44px; display: flex; align-items: center;
      justify-content: center; z-index: 1; }
    .f1-marcador { z-index: 5; }
    .f1-marcador[data-selecionado="true"] { z-index: 9; }
    .f1-motorista-sem-sinal > span { border-style: dashed; opacity: 0.72; }
  `;
  document.head.appendChild(el);
}

export function criarElementoPino(dados: DadosMarcadorPino): HTMLButtonElement {
  const token = PINOS[dados.estado];
  const cor = corDoEstadoCss(dados.estado);
  const botao = document.createElement("button");
  botao.type = "button";
  botao.className = `f1-marcador${dados.estado === "proxima" ? " f1-pino-proxima" : ""}`;
  botao.setAttribute("data-pino", dados.estado);
  botao.setAttribute("data-parada-id", dados.paradaId);
  botao.setAttribute("data-carga-id", dados.cargaId);
  botao.setAttribute("data-alvo", String(ALVO_TOQUE_PX));
  botao.setAttribute("aria-label", dados.titulo);
  if (dados.selecionado) botao.setAttribute("data-selecionado", "true");
  botao.title = dados.titulo;
  const tamanho = token.tamanho;
  const anelBase =
    dados.estado === "atendimento"
      ? `0 0 0 2px var(--map-pin-ring), 0 0 0 4px ${cor}, 0 0 0 6px var(--map-pin-ring)`
      : "0 0 0 2.5px var(--map-pin-ring)";
  const anel = dados.selecionado
    ? `0 0 0 3px var(--map-pin-ring), 0 0 0 6px var(--map-state-next)`
    : anelBase;
  const numeroSeguro = inteiroSeguroParaMarcador(dados.ordem);
  const selo = token.numeroEmSelo
    ? `<span aria-hidden="true" style="position:absolute;right:2px;top:0;min-width:20px;height:20px;padding:0 4px;border-radius:10px;background:var(--map-pin-ring);color:var(--map-bg);font:800 12px/19px system-ui,-apple-system,sans-serif;text-align:center;border:1.5px solid ${cor};pointer-events:none">${numeroSeguro}</span>`
    : "";
  botao.innerHTML =
    `<span aria-hidden="true" style="position:relative;display:flex;align-items:center;justify-content:center;` +
    `width:${tamanho}px;height:${tamanho}px;border-radius:9999px;background:${cor};` +
    `color:var(--map-pin-text);font:700 ${tamanho >= 40 ? "16px" : "13px"}/1 system-ui,-apple-system,sans-serif;` +
    `box-shadow:${anel}">${textoDoPino(dados)}</span>` +
    `<span aria-hidden="true" style="position:absolute;left:50%;bottom:2px;transform:translateX(-50%);width:0;height:0;` +
    `border-left:6px solid transparent;border-right:6px solid transparent;border-top:10px solid ${cor}"></span>` +
    selo;
  return botao;
}

export function criarElementoCluster(
  quantidade: number,
  piorEstado: EstadoDoPino,
  titulo: string,
): HTMLButtonElement {
  const quantidadeSegura = inteiroSeguroParaMarcador(quantidade);
  const botao = document.createElement("button");
  botao.type = "button";
  botao.className = "f1-marcador f1-marcador-cluster";
  botao.setAttribute("data-marcador", "grupo");
  botao.setAttribute("data-alvo", String(ALVO_TOQUE_PX));
  botao.setAttribute("aria-label", titulo);
  botao.title = titulo;
  const cor = corDoEstadoCss(piorEstado);
  const simbolo = SIMBOLO_DO_ESTADO[piorEstado];
  botao.innerHTML =
    `<span aria-hidden="true" style="min-width:44px;height:32px;padding:0 10px 0 6px;border-radius:16px;` +
    `background:var(--map-attribution-bg);border:1.5px solid var(--color-border-strong);` +
    `display:inline-flex;align-items:center;justify-content:center;gap:5px;color:var(--color-text);` +
    `font:700 13px/1 system-ui,-apple-system,sans-serif;box-shadow:0 2px 5px rgba(0,0,0,.25)">` +
    `<span style="display:inline-flex;width:18px;height:18px;border-radius:9999px;background:${cor};` +
    `color:var(--map-pin-text);align-items:center;justify-content:center;font-size:11px;line-height:1">${simbolo}</span>${quantidadeSegura}</span>`;
  return botao;
}

export function criarElementoMotorista(titulo: string, semSinal: boolean): HTMLDivElement {
  const div = document.createElement("div");
  div.className = `f1-motorista${semSinal ? " f1-motorista-sem-sinal" : ""}`;
  div.setAttribute("data-marcador", "motorista");
  div.setAttribute("role", "img");
  div.setAttribute("aria-label", titulo);
  div.title = titulo;
  div.innerHTML =
    `<span aria-hidden="true" style="width:36px;height:36px;border-radius:9999px;` +
    `background:var(--color-surface);border:3px solid var(--map-state-next);` +
    `display:flex;align-items:center;justify-content:center;box-shadow:0 2px 5px rgba(0,0,0,.3)">` +
    `<svg width="17" height="17" viewBox="0 0 24 24" fill="var(--map-state-next)"><path d="M12 3l7 18-7-4-7 4z"/></svg></span>`;
  return div;
}

function svgDataUrl(svg: string): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

export function svgPino(
  dados: DadosMarcadorPino,
  paleta: PaletaDoMapa,
): { url: string; width: number; height: number; anchorX: number; anchorY: number } {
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
  const anelDuplo = token.anelDuplo
    ? `<circle cx="${cx}" cy="${cy}" r="${r + 3}" fill="none" stroke="${cor}" stroke-width="2"/>`
    : "";
  const selo = token.numeroEmSelo
    ? `<circle cx="${cx + 15}" cy="${cy - 15}" r="10" fill="${paleta.pinRing}" stroke="${cor}" stroke-width="2"/>` +
      `<text x="${cx + 15}" y="${cy - 10.5}" text-anchor="middle" font-family="system-ui,-apple-system,sans-serif" font-size="12" font-weight="800" fill="${paleta.bg}">${inteiroSeguroParaMarcador(dados.ordem)}</text>`
    : "";
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">` +
    `<path d="M${cx} ${height - 2} L${cx - 8} ${cy + r - 4} L${cx + 8} ${cy + r - 4} Z" fill="${cor}" stroke="${paleta.pinRing}" stroke-width="2.5"/>` +
    `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${cor}" stroke="${paleta.pinRing}" stroke-width="2.5"/>` +
    anelDuplo +
    anel +
    `<text x="${cx}" y="${cy + (token.simbolo ? 6 : 5)}" text-anchor="middle" font-family="system-ui,-apple-system,sans-serif" font-size="${token.tamanho >= 40 ? 17 : 14}" font-weight="700" fill="${paleta.pinText}">${textoDoPino(dados)}</text>` +
    selo +
    `</svg>`;
  return { url: svgDataUrl(svg), width, height, anchorX: cx, anchorY: height };
}

export function svgCluster(
  quantidade: number,
  piorEstado: EstadoDoPino,
  paleta: PaletaDoMapa,
): { url: string; width: number; height: number; anchorX: number; anchorY: number } {
  const width = 60;
  const height = 40;
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">` +
    `<rect x="2" y="4" width="${width - 4}" height="32" rx="16" fill="${paleta.surface}" stroke="${paleta.borderStrong}" stroke-width="2"/>` +
    `<circle cx="17" cy="20" r="9" fill="${corDoEstadoPaleta(paleta, piorEstado)}"/>` +
    `<text x="17" y="24" text-anchor="middle" font-family="system-ui,-apple-system,sans-serif" font-size="11" font-weight="800" fill="${paleta.pinText}">${SIMBOLO_DO_ESTADO[piorEstado]}</text>` +
    `<text x="40" y="25" text-anchor="middle" font-family="system-ui,-apple-system,sans-serif" font-size="14" font-weight="700" fill="${paleta.text}">${inteiroSeguroParaMarcador(quantidade)}</text>` +
    `</svg>`;
  return { url: svgDataUrl(svg), width, height, anchorX: width / 2, anchorY: height / 2 };
}

export function svgMotorista(
  paleta: PaletaDoMapa,
  semSinal: boolean,
): { url: string; width: number; height: number; anchorX: number; anchorY: number } {
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40" viewBox="0 0 40 40">` +
    `<circle cx="20" cy="20" r="16" fill="${paleta.surface}" stroke="${paleta.stateNext}" stroke-width="3" ${semSinal ? 'stroke-dasharray="5 4" opacity="0.72"' : ""}/>` +
    `<path d="M20 9l7 18-7-4-7 4z" fill="${paleta.stateNext}"/>` +
    `</svg>`;
  return { url: svgDataUrl(svg), width: 40, height: 40, anchorX: 20, anchorY: 20 };
}
