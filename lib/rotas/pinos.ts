/**
 * PINOS DO MAPA DE ROTA — os tokens da v2, em UM lugar só.
 *
 * A especificação vem do desenho do dono (`Shared/nexus-rotas/pinos-v2.md`) e
 * foi lida nas convenções de Onfleet, Samsara, Tookan e do padrão de mapa
 * logístico do Mapbox. O que este arquivo congela:
 *
 *   - a COR de cada estado e o TEXTO que vai dentro dela (o par que precisa
 *     passar em 4,5:1 — o teste calcula luminância, não olha o print);
 *   - o SÍMBOLO que distingue o estado sem depender de cor (✓, !, ?);
 *   - o TAMANHO do pino e a ORDEM de empilhamento (a próxima nunca é coberta);
 *   - o ALVO DE TOQUE de 44×44, medido no DOM, não no desenho;
 *   - a forma da GOTA (a ponta é o endereço), do motorista (círculo branco com
 *     seta de rumo) e do depósito (quadrado, nunca gota).
 *
 * Funções puras de propósito: o componente (`_mapa-rota.tsx`) só posiciona o
 * nó; o desenho e os números que o gate vigia vivem aqui, sem React e sem DOM.
 */

export type EstadoDoPino = "pendente" | "proxima" | "atendimento" | "entregue" | "problema";

export interface TokenDoEstado {
  /** Cor de fundo do pino. O texto por cima é sempre `CORES.textoDoPino`. */
  cor: string;
  /** Símbolo que repete o estado sem depender da cor. `null` = só o número. */
  simbolo: string | null;
  /** O número não cabe no pino: vai no selo branco (entregue/problema). */
  numeroEmSelo: boolean;
  /** Diâmetro do círculo, em px. A próxima é a maior. */
  tamanho: number;
  /** Pulso (só a próxima). */
  pulso: boolean;
  /** Anel duplo branco + cor (só em atendimento). */
  anelDuplo: boolean;
  /** Ordem de empilhamento: maior fica na frente. */
  prioridade: number;
  /** Rótulo curto da legenda. */
  rotulo: string;
}

/**
 * Os cinco estados da parada. As cores e os contrastes são os da spec:
 *
 *   fila #475569 7,58 · próxima #2563eb 5,17 · atendimento #b45309 5,02
 *   entregue #15803d 5,02 · problema #dc2626 4,83
 *
 * O teste de `pinos.test.ts` recalcula esses números — se alguém mexer num hex,
 * ele reprova.
 */
export const PINOS: Record<EstadoDoPino, TokenDoEstado> = {
  pendente: {
    cor: "#475569",
    simbolo: null,
    numeroEmSelo: false,
    tamanho: 32,
    pulso: false,
    anelDuplo: false,
    prioridade: 20,
    rotulo: "Na fila",
  },
  proxima: {
    cor: "#2563eb",
    simbolo: null,
    numeroEmSelo: false,
    tamanho: 40,
    pulso: true,
    anelDuplo: false,
    prioridade: 50,
    rotulo: "Próxima",
  },
  atendimento: {
    cor: "#b45309",
    simbolo: null,
    numeroEmSelo: false,
    tamanho: 32,
    pulso: false,
    anelDuplo: true,
    prioridade: 40,
    rotulo: "Em atendimento",
  },
  entregue: {
    cor: "#15803d",
    simbolo: "✓",
    numeroEmSelo: true,
    tamanho: 32,
    pulso: false,
    anelDuplo: false,
    prioridade: 10,
    rotulo: "Entregue",
  },
  problema: {
    cor: "#dc2626",
    simbolo: "!",
    numeroEmSelo: true,
    tamanho: 32,
    pulso: false,
    anelDuplo: false,
    prioridade: 30,
    rotulo: "Problema",
  },
};

/** A ordem em que a legenda apresenta os estados (do maior para o menor). */
export const ORDEM_DA_LEGENDA: EstadoDoPino[] = [
  "proxima",
  "atendimento",
  "pendente",
  "entregue",
  "problema",
];

/**
 * Cores que não são de estado — moldura, selo, texto, motorista, depósito,
 * rota. Todas aqui para o render não ter hex solto.
 */
export const CORES = {
  textoDoPino: "#ffffff",
  branco: "#ffffff",
  seloFundo: "#ffffff",
  seloTexto: "#0b1220",
  /** "Sem coordenada": vazado, tracejado, texto escuro no fundo claro. */
  semCoordenadaFundo: "#f8fafc",
  semCoordenadaBorda: "#475569",
  semCoordenadaTexto: "#334155",
  /** Selo "~": incerteza da posição, não ausência de ponto. */
  aproximadoFundo: "#f8fafc",
  aproximadoBorda: "#94a3b8",
  aproximadoTexto: "#0b1220",
  /** Motorista: círculo branco com seta de rumo. */
  motoristaFundo: "#ffffff",
  motoristaBorda: "#1d4ed8",
  motoristaSeta: "#1d4ed8",
  /** Depósito/origem: quadrado escuro com ícone de armazém. */
  origemFundo: "#1e293b",
  origemBorda: "#94a3b8",
  /** Alfinete do "marcar no mapa" (ainda não salvo). */
  pinoPendente: "#ea580c",
  /** Agrupamento por cidade/proximidade, só em zoom baixo. */
  grupoFundo: "#111c2e",
  grupoBordaPadrao: "#475569",
  /** Linhas do mapa. */
  rotaLegado: "#7c3aed",
  rastroPercorrido: "#15803d",
  navegacao: "#2563eb",
  precisao: "#2563eb",
  /** Botões do balão da parada. */
  botaoCheguei: "#b45309",
  botaoEntregue: "#15803d",
  sombra: "rgba(0,0,0,0.35)",
} as const;

/** Alvo de toque mínimo, medido no DOM (390 e 1440). */
export const ALVO_TOQUE_PX = 44;

/** Acima deste zoom as paradas aparecem soltas, com o número da ordem. */
export const ZOOM_MAXIMO_AGRUPAMENTO = 10;

/**
 * O CSS do pulso e do selo. Injetado uma vez pelo componente (e exportado para
 * o teste conferir `prefers-reduced-motion`). A animação é do MARCADOR HTML,
 * não de camada do MapLibre: 28 nós animados são baratos, e assim o pulso
 * respeita a preferência do sistema no mesmo lugar em que é desenhado.
 */
export const CSS_PINOS = `
@keyframes pino-pulso {
  0% { transform: translate(-50%, -50%) scale(0.65); opacity: 0.55; }
  70% { transform: translate(-50%, -50%) scale(1.35); opacity: 0; }
  100% { transform: translate(-50%, -50%) scale(1.35); opacity: 0; }
}
.pino-pulso {
  animation: pino-pulso 1.9s ease-out infinite;
}
@media (prefers-reduced-motion: reduce) {
  .pino-pulso { animation: none !important; opacity: 0.18; }
}
`.trim();

/** Instala o CSS do pino uma vez; não faz nada no servidor. */
export function instalarEstiloDosPinos(): void {
  if (typeof document === "undefined") return;
  if (document.getElementById("pinos-v2-estilo")) return;
  const estilo = document.createElement("style");
  estilo.id = "pinos-v2-estilo";
  estilo.textContent = CSS_PINOS;
  document.head.appendChild(estilo);
}

function esc(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** Canais de 0–1 de um #rgb ou #rrggbb. */
function canais(hex: string): [number, number, number] {
  const valor = hex.replace("#", "").trim();
  const cheio =
    valor.length === 3
      ? valor
          .split("")
          .map((c) => c + c)
          .join("")
      : valor;
  return [
    parseInt(cheio.slice(0, 2), 16) / 255,
    parseInt(cheio.slice(2, 4), 16) / 255,
    parseInt(cheio.slice(4, 6), 16) / 255,
  ];
}

/** Luminância relativa WCAG 2.x. */
export function luminanciaRelativa(hex: string): number {
  const [r, g, b] = canais(hex);
  const linear = (c: number) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
}

/** Contraste entre duas cores (1–21). O teste exige ≥ 4,5 no texto do pino. */
export function contraste(corA: string, corB: string): number {
  const a = luminanciaRelativa(corA);
  const b = luminanciaRelativa(corB);
  const [claro, escuro] = a > b ? [a, b] : [b, a];
  return (claro + 0.05) / (escuro + 0.05);
}

/** Rumo (graus, 0 = norte) entre dois pontos; `null` quando não houve deslocamento. */
export function rumoEntre(
  anterior: { lat: number; lng: number },
  atual: { lat: number; lng: number },
): number | null {
  const dLat = atual.lat - anterior.lat;
  const dLng = (atual.lng - anterior.lng) * Math.cos((atual.lat * Math.PI) / 180);
  if (Math.abs(dLat) < 1e-7 && Math.abs(dLng) < 1e-7) return null;
  const graus = (Math.atan2(dLng, dLat) * 180) / Math.PI;
  return (graus + 360) % 360;
}

export interface OpcoesDoPino {
  estado: EstadoDoPino;
  /** Número da parada (ordem da rota). */
  numero: number | string;
  /** Texto do `title`/`aria-label`. */
  titulo: string;
  chave?: string;
  /** A próxima: fica à frente dos demais estados (mas atrás do selecionado). */
  destaque?: boolean;
  /** Selecionado no mapa/lista: vem à frente de todos, inclusive da próxima. */
  selecionado?: boolean;
  /** "aproximada" ganha o selo "~"; o contorno continua sólido. */
  precisao?: "confirmada" | "aproximada" | undefined;
  /** Texto opcional depois do "~" (ex.: "800 m"), quando o dado existir. */
  aproximadoTexto?: string | null;
  /** Sem coordenada: vazado, tracejado, "?" e o município preso ao pino. */
  semCoordenada?: { municipio: string | null } | null;
  /** Conteúdo no lugar do número (alfinete do "marcar no mapa"). */
  conteudo?: string;
  /** Sobrescreve a cor (alfinete laranja). */
  cor?: string;
}

function alturaDoVisual(tamanho: number, semCauda: boolean): number {
  return semCauda ? tamanho : tamanho + (tamanho >= 40 ? 11 : 9);
}

/**
 * O PINO — gota com a ponta no endereço.
 *
 * O invólucro tem 44 px de largura (alvo de toque) e a gota fica centrada com a
 * PONTA no rodapé, que é onde o MapLibre ancora (`anchor: "bottom"`). O visual
 * pode passar de 44 px de altura (a próxima tem 51 px) — o alvo cresce junto,
 * nunca encolhe.
 */
export function htmlDoPino(o: OpcoesDoPino): string {
  const token = PINOS[o.estado];
  const sem = o.semCoordenada != null;
  const cor = o.cor ?? token.cor;
  const tamanho = token.tamanho;
  const alturaVisual = alturaDoVisual(tamanho, sem);
  const anelExtra = token.anelDuplo ? 6 : 0;
  const altura = Math.max(ALVO_TOQUE_PX, alturaVisual + anelExtra);

  const fundo = sem ? CORES.semCoordenadaFundo : cor;
  const borda = sem ? `3px dashed ${CORES.semCoordenadaBorda}` : `3px solid ${CORES.branco}`;
  const texto = sem ? CORES.semCoordenadaTexto : CORES.textoDoPino;

  const numero = String(o.numero);
  const conteudo = o.conteudo ?? (sem ? "?" : (token.simbolo ?? numero));

  const fonte = sem
    ? 16
    : token.simbolo && !o.conteudo
      ? tamanho >= 40
        ? 18
        : 16
      : numero.length > 2
        ? 11
        : tamanho >= 40
          ? 15
          : 13;

  const sombraAnel = token.anelDuplo
    ? `box-shadow:0 0 0 3px rgba(255,255,255,0.35), 0 0 0 6px ${cor};`
    : "";

  const selo = token.numeroEmSelo
    ? `<span style="position:absolute;right:-9px;top:-7px;min-width:17px;height:17px;padding:0 3px;` +
      `border-radius:9px;background:${CORES.seloFundo};color:${CORES.seloTexto};font:800 10px/16px system-ui,sans-serif;` +
      `text-align:center;border:1.5px solid ${cor};pointer-events:none">${esc(numero)}</span>`
    : "";

  const aproximado =
    o.precisao === "aproximada"
      ? `<span style="position:absolute;left:50%;top:-16px;transform:translateX(-50%);font:700 10px/1 system-ui,sans-serif;` +
        `color:${CORES.aproximadoTexto};background:${CORES.aproximadoFundo};border:1px solid ${CORES.aproximadoBorda};` +
        `border-radius:6px;padding:2px 4px;white-space:nowrap;pointer-events:none">~${
          o.aproximadoTexto ? ` ${esc(o.aproximadoTexto)}` : ""
        }</span>`
      : "";

  const legendaSemCoord =
    sem && o.semCoordenada?.municipio
      ? `<span style="position:absolute;left:50%;top:-16px;transform:translateX(-50%);font:700 10px/1 system-ui,sans-serif;` +
        `color:${CORES.semCoordenadaTexto};background:${CORES.semCoordenadaFundo};border:1px solid ${CORES.semCoordenadaBorda};` +
        `border-radius:6px;padding:2px 4px;white-space:nowrap;pointer-events:none">${esc(
          o.semCoordenada.municipio,
        )}</span>`
      : "";

  const pulso =
    token.pulso && !sem
      ? `<span class="pino-pulso" aria-hidden="true" style="position:absolute;left:50%;top:${tamanho / 2}px;` +
        `transform:translate(-50%,-50%);width:${tamanho + 18}px;height:${tamanho + 18}px;border-radius:9999px;` +
        `border:2px solid ${cor};pointer-events:none"></span>`
      : "";

  const cauda = sem
    ? ""
    : `<span style="position:absolute;left:50%;bottom:0;transform:translateX(-50%);width:0;height:0;` +
      `border-left:6px solid transparent;border-right:6px solid transparent;border-top:${
        tamanho >= 40 ? 11 : 9
      }px solid ${fundo}"></span>`;

  const raio = "50%";
  const z = o.selecionado ? 100 : o.destaque ? 90 : token.prioridade;

  return (
    `<div data-pino="${esc(o.estado)}"${o.chave ? ` data-chave="${esc(o.chave)}"` : ""}` +
    ` data-alvo="${ALVO_TOQUE_PX}" role="img" aria-label="${esc(o.titulo)}" title="${esc(o.titulo)}"` +
    ` style="position:relative;width:${ALVO_TOQUE_PX}px;height:${altura}px;z-index:${z};` +
    `filter:drop-shadow(0 3px 4px ${CORES.sombra})">` +
    `<span style="position:absolute;left:50%;bottom:0;transform:translateX(-50%);width:${tamanho}px;height:${alturaVisual}px">` +
    pulso +
    `<span style="position:absolute;left:0;top:0;width:${tamanho}px;height:${tamanho}px;border-radius:${raio};` +
    `background:${fundo};border:${borda};display:flex;align-items:center;justify-content:center;` +
    `color:${texto};font:700 ${fonte}px/1 system-ui,sans-serif;${sombraAnel}">${conteudo}</span>` +
    cauda +
    selo +
    aproximado +
    legendaSemCoord +
    `</span></div>`
  );
}

/** Depósito/origem: quadrado escuro, nunca gota. Ancorado no CENTRO. */
export function htmlDaOrigem(titulo: string): string {
  // Armazém (telhado + porta de carga), não uma casa: o depósito não é um
  // endereço residencial e a forma já diz isso.
  const icone =
    '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="' +
    CORES.branco +
    '" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M3 21V8l9-5 9 5v13"/><path d="M7 21v-8h10v8"/><path d="M7 17h10"/></svg>';
  return (
    `<div data-marcador="origem" role="img" aria-label="${esc(titulo)}" title="${esc(titulo)}"` +
    ` style="position:relative;width:${ALVO_TOQUE_PX}px;height:${ALVO_TOQUE_PX}px;z-index:5">` +
    `<span style="position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);width:32px;height:32px;` +
    `border-radius:10px;background:${CORES.origemFundo};border:3px solid ${CORES.origemBorda};` +
    `display:flex;align-items:center;justify-content:center;filter:drop-shadow(0 2px 3px ${CORES.sombra})">${icone}</span></div>`
  );
}

/**
 * Motorista: círculo BRANCO com seta de rumo (não é mais um pino da rota).
 * `rumoGraus` 0 = norte; a seta é rotacionada, e sem rumo conhecido aponta
 * para cima — nunca inventa direção.
 */
export function htmlDoMotorista(titulo: string, rumoGraus: number): string {
  return (
    `<div data-marcador="motorista" role="img" aria-label="${esc(titulo)}" title="${esc(titulo)}"` +
    ` style="position:relative;width:${ALVO_TOQUE_PX}px;height:${ALVO_TOQUE_PX}px;z-index:60">` +
    `<span style="position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);width:34px;height:34px;` +
    `border-radius:9999px;background:${CORES.motoristaFundo};border:3px solid ${CORES.motoristaBorda};` +
    `display:flex;align-items:center;justify-content:center;box-shadow:0 1px 4px ${CORES.sombra}">` +
    `<span style="width:0;height:0;border-left:6px solid transparent;border-right:6px solid transparent;` +
    `border-bottom:12px solid ${CORES.motoristaSeta};transform:rotate(${Math.round(rumoGraus)}deg)"></span>` +
    `</span></div>`
  );
}

/**
 * Agrupamento: pílula com a contagem, borda na cor do PIOR estado do grupo.
 * Só existe em zoom ≤ `ZOOM_MAXIMO_AGRUPAMENTO` e nunca leva a próxima.
 */
export function htmlDoAgrupamento(quantidade: number, corDaBorda: string, titulo: string): string {
  return (
    `<div data-marcador="grupo" role="img" aria-label="${esc(titulo)}" title="${esc(titulo)}"` +
    // 45: acima dos pinos de rotina (atendimento = 40) e abaixo da próxima
    // (50) e do selecionado (100) — o grupo não some atrás de um pino solto.
    ` data-alvo="${ALVO_TOQUE_PX}" style="position:relative;width:${ALVO_TOQUE_PX}px;height:${ALVO_TOQUE_PX}px;z-index:45">` +
    `<span style="position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);min-width:44px;height:30px;` +
    `padding:0 9px;border-radius:15px;background:${CORES.grupoFundo};border:2px solid ${corDaBorda};` +
    `display:flex;align-items:center;justify-content:center;color:${CORES.textoDoPino};` +
    `font:700 12px/1 system-ui,sans-serif;box-shadow:0 3px 6px ${CORES.sombra}">${quantidade}</span></div>`
  );
}

export interface ParadaAgrupavel {
  chave: string;
  lat: number | null;
  lng: number | null;
  estado: EstadoDoPino;
}

export interface GrupoDePinos {
  chave: string;
  lat: number;
  lng: number;
  quantidade: number;
  piorEstado: EstadoDoPino;
}

/**
 * A célula do agrupamento, em graus. Quanto menor o zoom, maior a célula — é o
 * mesmo comportamento de "agrupar longe, separar perto" de qualquer mapa.
 */
export function celulaDoAgrupamento(zoom: number): number {
  if (zoom <= 6) return 0.5;
  if (zoom <= 7) return 0.2;
  if (zoom <= 8) return 0.1;
  if (zoom <= 9) return 0.05;
  return 0.02;
}

/**
 * Decide o que é pino solto e o que é grupo — função pura, testável sem mapa.
 *
 * Regras da spec que o código tem de provar:
 *   - acima de `ZOOM_MAXIMO_AGRUPAMENTO` (≥ 11) NADA é agrupado: a ordem
 *     aparece em cada pino;
 *   - a próxima NUNCA entra num grupo — ela é o que o olho procura primeiro;
 *   - a parada selecionada também não some dentro de um grupo;
 *   - estado filtrado na legenda não entra no desenho nem na contagem;
 *   - parada sem coordenada não vira grupo: ela não tem ponto.
 */
export function agruparParadas<T extends ParadaAgrupavel>(
  paradas: T[],
  zoom: number,
  ocultos: ReadonlySet<EstadoDoPino> = new Set(),
  selecionada?: string | null,
): { soltas: T[]; grupos: GrupoDePinos[] } {
  const soltas: T[] = [];
  const grupos = new Map<string, T[]>();
  const agrupar = zoom <= ZOOM_MAXIMO_AGRUPAMENTO;
  const grau = celulaDoAgrupamento(zoom);

  for (const p of paradas) {
    if (p.lat == null || p.lng == null) continue;
    if (ocultos.has(p.estado)) continue;
    if (!agrupar || p.estado === "proxima" || p.chave === selecionada) {
      soltas.push(p);
      continue;
    }
    const cx = Math.floor((p.lat as number) / grau);
    const cy = Math.floor((p.lng as number) / grau);
    const chave = `${cx}:${cy}`;
    const lista = grupos.get(chave);
    if (lista) lista.push(p);
    else grupos.set(chave, [p]);
  }

  const resultado: GrupoDePinos[] = [];
  for (const [chave, lista] of grupos) {
    if (lista.length < 2) {
      soltas.push(lista[0]!);
      continue;
    }
    const lat = lista.reduce((s, p) => s + (p.lat as number), 0) / lista.length;
    const lng = lista.reduce((s, p) => s + (p.lng as number), 0) / lista.length;
    const piorEstado = lista.reduce<EstadoDoPino>(
      (pior, p) => (PINOS[p.estado].prioridade > PINOS[pior].prioridade ? p.estado : pior),
      lista[0]!.estado,
    );
    resultado.push({ chave, lat, lng, quantidade: lista.length, piorEstado });
  }
  return { soltas, grupos: resultado };
}
