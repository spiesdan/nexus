/**
 * AD-P4.1-05 — Google Maps Platform SOMENTE no servidor/BFF, com fallback
 * OSM/OpenFreeMap sem chave (Opção A: mapa servido same-origin pelo BFF).
 *
 * Regras de segurança (régua `regua-seguranca-google-apis-chave-dono-20261231`):
 *  - a chave do dono vive só em `EXPEDICAO_GOOGLE_MAPS_SERVER_KEY` (env/Vault);
 *    não é reutilizada de `GOOGLE_MAPS_API_KEY` nem de chave de navegador;
 *  - a chave nunca vai para o bundle, DOM, localStorage, cookie, resposta ao
 *    browser ou log — esta é a única camada que a lê, e só monta a URL do
 *    fetch server-side;
 *  - hosts fixos HTTPS (`maps.googleapis.com`), sem redirect e com timeout;
 *  - sem chave/falha/timeout/quota → fallback OSM renderizado em SVG pelo
 *    próprio BFF (mapa nunca fica branco) com atribuição visível;
 *  - o resultado é leitura: NÃO existe gate/checagem Google na publicação.
 */
import { env } from "@/lib/env";

import type { MapaP4_1, PrecisaoEndereco, ProvedorMapaP4_1 } from "./contrato-p4-1";

const HOST_GOOGLE = "maps.googleapis.com" as const;
const TIMEOUT_MS = 4000;

/** TTLs curtos para conter custo/quota da chave Google do dono (SEG-02). */
export const TTL_MAPA_MS = 60_000;
export const TTL_MAPA_FALHA_MS = 30_000;
export const TTL_GEOCODE_OK_MS = 24 * 60 * 60 * 1000;
export const TTL_GEOCODE_FALHA_MS = 5 * 60 * 1000;
const MAX_CACHE_MAPA = 64;
const MAX_CACHE_GEOCODE = 500;

interface CacheMapa {
  resultado: MapaServidoP4;
  expiraEm: number;
}

const cacheMapa = new Map<string, CacheMapa>();
const cacheGeocode = new Map<
  string,
  { valor: ResultadoGeocodificacaoGoogleP4 | null; expiraEm: number }
>();

/** Limpa os caches em memória (testes e troca de configuração). */
export function limparCachesP4(): void {
  cacheMapa.clear();
  cacheGeocode.clear();
}

function normalizarChaveGeocode(endereco: string): string {
  return endereco.trim().toLowerCase().replace(/\s+/g, " ").slice(0, 300);
}

function guardarCache<T>(mapa: Map<string, T>, chave: string, valor: T, limite: number): void {
  if (mapa.size >= limite) {
    const primeira = mapa.keys().next().value;
    if (primeira !== undefined) mapa.delete(primeira);
  }
  mapa.set(chave, valor);
}

export const ATRIBUICAO_OSM = "© OpenStreetMap contributors";
export const ATRIBUICAO_GOOGLE = "© Google";
export const ATRIBUICAO_OPENFREEMAP =
  "© OpenFreeMap © OpenMapTiles · dados © OpenStreetMap contributors";

export const MOTIVO_SEM_CHAVE = "Chave Google ausente";
export const MOTIVO_PROVEDOR_INDISPONIVEL = "Provedor de mapa indisponível";
export const MOTIVO_FALHA_GOOGLE = "Falha na API Google; usando mapa alternativo";

/** Lê a chave exclusiva do servidor. Vazia/espaço = ausente (fallback). */
export function chaveGoogleServidor(): string | null {
  const bruta = (env.EXPEDICAO_GOOGLE_MAPS_SERVER_KEY ?? "").trim();
  return bruta.length > 0 ? bruta : null;
}

export function chaveGoogleServidorPresente(): boolean {
  return chaveGoogleServidor() !== null;
}

function urlGoogle(path: string, params: Record<string, string>, chave: string): string {
  const url = new URL(path, `https://${HOST_GOOGLE}`);
  if (url.hostname !== HOST_GOOGLE || url.protocol !== "https:") {
    throw new Error("host_google_invalido");
  }
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  url.searchParams.set("key", chave);
  return url.toString();
}

export interface PontoMapaP4 {
  latitude: number;
  longitude: number;
  /** Índice 1..N da parada na lista da carga (preserva lacunas de paradas sem coordenada). */
  rotulo?: string;
}

/** Ponto da rota salva no formato GeoJSON: `[lng, lat]`. */
export type CoordenadaRotaP4 = readonly [number, number];

function pontoValido(p: PontoMapaP4): boolean {
  return (
    Number.isFinite(p.latitude) &&
    Number.isFinite(p.longitude) &&
    p.latitude >= -90 &&
    p.latitude <= 90 &&
    p.longitude >= -180 &&
    p.longitude <= 180
  );
}

function coordenadaRotaValida(valor: unknown): valor is [number, number] {
  if (!Array.isArray(valor) || valor.length < 2) return false;
  const lng = valor[0];
  const lat = valor[1];
  return (
    typeof lng === "number" &&
    typeof lat === "number" &&
    Number.isFinite(lng) &&
    Number.isFinite(lat) &&
    Math.abs(lng) <= 180 &&
    Math.abs(lat) <= 90
  );
}

/**
 * Normaliza `shipments.rota_geojson` (`{ geometria: [[lng, lat], ...] }`, ou o
 * próprio array/JSON string) para a polilinha da rota salva. Menos de dois
 * pontos válidos não é linha → `[]` (mapa sai sem polyline, nunca quebra).
 */
export function normalizarGeometriaRotaP4(valor: unknown): [number, number][] {
  let bruto = valor;
  if (typeof bruto === "string") {
    try {
      bruto = JSON.parse(bruto);
    } catch {
      return [];
    }
  }
  const lista = Array.isArray(bruto)
    ? bruto
    : bruto && typeof bruto === "object" && Array.isArray((bruto as { geometria?: unknown }).geometria)
      ? (bruto as { geometria: unknown[] }).geometria
      : [];
  const pontos = lista
    .filter(coordenadaRotaValida)
    .map((c) => [c[0], c[1]] as [number, number]);
  return pontos.length >= 2 ? pontos : [];
}

/** Amostra uniforme para caber no limite de URL do Static Maps (mantém pontas). */
function amostrarRota(rota: readonly (readonly [number, number])[], maxPontos: number): Array<readonly [number, number]> {
  if (rota.length <= maxPontos) return [...rota];
  const saida: Array<readonly [number, number]> = [];
  for (let i = 0; i < maxPontos; i += 1) {
    saida.push(rota[Math.round((i * (rota.length - 1)) / (maxPontos - 1))]!);
  }
  return saida;
}

/** Assinatura curta da geometria para o cache do mapa (invalida quando a rota muda). */
function assinaturaRota(rota: readonly (readonly [number, number])[]): string {
  if (rota.length === 0) return "sem-rota";
  let hash = 2166136261;
  const passo = Math.max(1, Math.floor(rota.length / 64));
  for (let i = 0; i < rota.length; i += passo) {
    const ponto = rota[i]!;
    for (const ch of `${ponto[0].toFixed(4)},${ponto[1].toFixed(4)};`) {
      hash ^= ch.charCodeAt(0);
      hash = Math.imul(hash, 16777619);
    }
  }
  return `${rota.length}:${(hash >>> 0).toString(16)}`;
}

export function escaparXml(valor: string): string {
  return valor
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

/**
 * Mapa estático de fallback (SVG inline, zero requisição externa): desenha o
 * enquadramento dos pontos, os pinos numerados e a atribuição OSM visível.
 * Sem pontos ainda devolve um mapa honesto ("Sem posições recebidas").
 */
export function renderizarMapaFallbackSvg(
  pontos: readonly PontoMapaP4[],
  opcoes: {
    provedor: "osm" | "openfreemap";
    atribuicao: string;
    motivo: string | null;
    /** Polilinha da rota salva (`[lng, lat]`); vazia/curta = sem traço. */
    rota?: readonly (readonly [number, number])[];
  } = {
    provedor: "osm",
    atribuicao: ATRIBUICAO_OSM,
    motivo: MOTIVO_SEM_CHAVE,
  },
): string {
  const W = 640;
  const H = 360;
  const pad = 36;
  const validos = pontos.filter(pontoValido);
  const rotaValida = (opcoes.rota ?? []).filter(coordenadaRotaValida);
  const temRota = rotaValida.length >= 2;
  const partes: string[] = [];
  const attribution = opcoes.atribuicao;
  partes.push(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="Mapa da carga">`,
    `<title>Mapa da carga</title>`,
    `<rect width="${W}" height="${H}" fill="#eef2f5"/>`,
  );
  // Grade discreta (sem tiles externos; nunca depende de rede).
  for (let x = 0; x <= W; x += 64) {
    partes.push(`<line x1="${x}" y1="0" x2="${x}" y2="${H}" stroke="#d7dee5" stroke-width="1"/>`);
  }
  for (let y = 0; y <= H; y += 60) {
    partes.push(`<line x1="0" y1="${y}" x2="${W}" y2="${y}" stroke="#d7dee5" stroke-width="1"/>`);
  }
  if (validos.length === 0 && !temRota) {
    partes.push(
      `<text x="${W / 2}" y="${H / 2}" text-anchor="middle" font-family="system-ui,sans-serif" font-size="16" fill="#475569">Sem posições recebidas</text>`,
    );
  } else {
    // O enquadramento inclui a rota salva: o traço não pode sair cortado.
    const lats = [
      ...validos.map((p) => p.latitude),
      ...(temRota ? rotaValida.map((c) => c[1]) : []),
    ];
    const lngs = [
      ...validos.map((p) => p.longitude),
      ...(temRota ? rotaValida.map((c) => c[0]) : []),
    ];
    const minLat = Math.min(...lats);
    const maxLat = Math.max(...lats);
    const minLng = Math.min(...lngs);
    const maxLng = Math.max(...lngs);
    const latSpan = Math.max(maxLat - minLat, 0.01);
    const lngSpan = Math.max(maxLng - minLng, 0.01);
    const usableW = W - pad * 2;
    const usableH = H - pad * 2;
    const projetar = (lng: number, lat: number): [number, number] => [
      pad + ((lng - minLng) / lngSpan) * usableW,
      H - pad - ((lat - minLat) / latSpan) * usableH,
    ];
    if (temRota) {
      const d = rotaValida
        .map(([lng, lat], i) => {
          const [x, y] = projetar(lng, lat);
          return `${i === 0 ? "M" : "L"}${x.toFixed(1)},${y.toFixed(1)}`;
        })
        .join(" ");
      // Halo branco + traço azul: a rota salva fica visível sob os pinos.
      partes.push(
        `<path data-rota="halo" d="${d}" fill="none" stroke="#ffffff" stroke-width="7" stroke-linecap="round" stroke-linejoin="round"/>`,
        `<path data-rota="1" d="${d}" fill="none" stroke="#1d4ed8" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/>`,
      );
    }
    validos.forEach((p, i) => {
      const [x, y] = projetar(p.longitude, p.latitude);
      const rotulo = (p.rotulo ?? "").trim() || String(i + 1);
      partes.push(
        `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="11" fill="#b91c1c" stroke="#ffffff" stroke-width="2"/>`,
        `<text x="${x.toFixed(1)}" y="${(y + 4).toFixed(1)}" text-anchor="middle" font-family="system-ui,sans-serif" font-size="12" font-weight="700" fill="#ffffff">${escaparXml(rotulo.slice(0, 2))}</text>`,
      );
    });
  }
  const nota = opcoes.motivo ? ` · ${opcoes.motivo}` : "";
  partes.push(
    `<rect x="0" y="${H - 24}" width="${W}" height="24" fill="#ffffff" fill-opacity="0.86"/>`,
    `<text x="12" y="${H - 8}" font-family="system-ui,sans-serif" font-size="11" fill="#334155">${escaparXml(`${attribution}${nota}`)}</text>`,
    `</svg>`,
  );
  return partes.join("");
}

/** URL same-origin (Opção A) do mapa servido pelo BFF; nunca externa. */
export function urlMapaSameOrigin(cargaId: string): string {
  return `/api/v1/expedicao-bff/cargas/${encodeURIComponent(cargaId)}/mapa`;
}

export function montarMapaP4_1(input: {
  cargaId: string;
  provedor: "google" | "osm" | "openfreemap";
  degradado: boolean;
  motivoDegradacao: string | null;
}): MapaP4_1 {
  const atribuicao =
    input.provedor === "google"
      ? ATRIBUICAO_GOOGLE
      : input.provedor === "openfreemap"
        ? ATRIBUICAO_OPENFREEMAP
        : ATRIBUICAO_OSM;
  return {
    provedor: input.provedor,
    degradado: input.degradado,
    motivo_degradacao: input.degradado ? (input.motivoDegradacao ?? MOTIVO_SEM_CHAVE) : null,
    atribuicao,
    mapa_url: urlMapaSameOrigin(input.cargaId),
  };
}

export interface MapaServidoP4 {
  bytes: Uint8Array;
  contentType: string;
  provedor: ProvedorMapaP4_1;
  degradado: boolean;
  motivoDegradacao: string | null;
  atribuicao: string;
}

const MAX_PONTOS_ROTA_STATIC = 80;

async function baixarMapaEstaticoGoogle(
  pontos: readonly PontoMapaP4[],
  chave: string,
  rota: readonly (readonly [number, number])[] = [],
): Promise<{ bytes: Uint8Array; contentType: string } | null> {
  const rotaValida = rota.filter(coordenadaRotaValida);
  if (pontos.length === 0 && rotaValida.length < 2) return null;
  // Limite de marcadores por URL do Static Maps; acima disso cai no fallback.
  const usados = pontos.slice(0, 20);
  const params: Record<string, string> = {
    size: "640x360",
    maptype: "roadmap",
    scale: "1",
  };
  const marcadores = usados
    .map(
      (p) =>
        `color:red|label:${encodeURIComponent((p.rotulo ?? "•").slice(0, 2))}|${p.latitude.toFixed(6)},${p.longitude.toFixed(6)}`,
    )
    .join("&markers=");
  let url: string;
  try {
    url = urlGoogle("/maps/api/staticmap", params, chave);
  } catch {
    return null;
  }
  if (marcadores) url += `&markers=${marcadores}`;
  if (rotaValida.length >= 2) {
    // `path=` do Static Maps usa `lat,lng`; a rota do banco é `[lng, lat]`.
    const caminho = amostrarRota(rotaValida, MAX_PONTOS_ROTA_STATIC)
      .map(([lng, lat]) => `${lat.toFixed(6)},${lng.toFixed(6)}`)
      .join("|");
    url += `&path=color:0x1d4ed8ff|weight:4|${caminho}`;
  }
  try {
    const resp = await fetch(url, {
      method: "GET",
      redirect: "error",
      signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: { accept: "image/png,image/*" },
    });
    if (!resp.ok) return null;
    const tipo = (resp.headers.get("content-type") ?? "").split(";")[0]?.trim().toLowerCase() ?? "";
    if (!["image/png", "image/jpeg", "image/webp"].includes(tipo)) return null;
    const bytes = new Uint8Array(await resp.arrayBuffer());
    if (bytes.byteLength === 0) return null;
    return { bytes, contentType: tipo };
  } catch {
    // Sem log de URL/chave: qualquer falha apenas degrada para o fallback.
    return null;
  }
}

/**
 * Gera o mapa servido pelo BFF: tenta o Static Maps com a chave do dono
 * (server-side) e, sem chave ou em qualquer falha, devolve o SVG OSM local.
 */
export async function gerarMapaDaCargaP4(input: {
  pontos: readonly PontoMapaP4[];
  /** Polilinha da rota salva (`[lng, lat]`); vazia/curta = mapa sem traço. */
  rota?: readonly (readonly [number, number])[] | null;
  chave?: string | null;
  cargaId?: string;
}): Promise<MapaServidoP4> {
  const chave = input.chave === undefined ? chaveGoogleServidor() : input.chave;
  const rota = normalizarGeometriaRotaP4(input.rota ?? null);
  const agora = Date.now();
  const chaveCache = input.cargaId
    ? `${input.cargaId}|${chave ? "google" : "sem-chave"}|rota=${assinaturaRota(rota)}|${input.pontos
        .map((p) => `${p.rotulo ?? ""}:${p.latitude.toFixed(4)},${p.longitude.toFixed(4)}`)
        .join(";")}`
    : null;
  if (chaveCache) {
    const guardado = cacheMapa.get(chaveCache);
    if (guardado && guardado.expiraEm > agora) return guardado.resultado;
    if (guardado) cacheMapa.delete(chaveCache);
  }

  let resultado: MapaServidoP4;
  if (chave) {
    const google = await baixarMapaEstaticoGoogle(input.pontos, chave, rota);
    if (google) {
      resultado = {
        bytes: google.bytes,
        contentType: google.contentType,
        provedor: "google",
        degradado: false,
        motivoDegradacao: null,
        atribuicao: ATRIBUICAO_GOOGLE,
      };
    } else {
      const svg = renderizarMapaFallbackSvg(input.pontos, {
        provedor: "osm",
        atribuicao: ATRIBUICAO_OSM,
        motivo: MOTIVO_FALHA_GOOGLE,
        rota,
      });
      resultado = {
        bytes: new TextEncoder().encode(svg),
        contentType: "image/svg+xml; charset=utf-8",
        provedor: "osm",
        degradado: true,
        motivoDegradacao: MOTIVO_FALHA_GOOGLE,
        atribuicao: ATRIBUICAO_OSM,
      };
    }
  } else {
    const svg = renderizarMapaFallbackSvg(input.pontos, {
      provedor: "osm",
      atribuicao: ATRIBUICAO_OSM,
      motivo: MOTIVO_SEM_CHAVE,
      rota,
    });
    resultado = {
      bytes: new TextEncoder().encode(svg),
      contentType: "image/svg+xml; charset=utf-8",
      provedor: "osm",
      degradado: true,
      motivoDegradacao: MOTIVO_SEM_CHAVE,
      atribuicao: ATRIBUICAO_OSM,
    };
  }
  if (chaveCache) {
    guardarCache(
      cacheMapa,
      chaveCache,
      {
        resultado,
        expiraEm:
          Date.now() + (resultado.degradado ? TTL_MAPA_FALHA_MS : TTL_MAPA_MS),
      },
      MAX_CACHE_MAPA,
    );
  }
  return resultado;
}

export interface ResultadoGeocodificacaoGoogleP4 {
  latitude: number;
  longitude: number;
  precisao: PrecisaoEndereco;
}

/**
 * Geocoding server-side com a chave exclusiva do BFF. Devolve `null` sem
 * chave/falha/timeout — quem chama mantém o pino existente e cai no fallback.
 */
export async function geocodificarEnderecoGoogleP4(input: {
  endereco: string;
  chave?: string | null;
}): Promise<ResultadoGeocodificacaoGoogleP4 | null> {
  const endereco = input.endereco.trim();
  if (!endereco) return null;
  const chave = input.chave === undefined ? chaveGoogleServidor() : input.chave;
  if (!chave) return null;
  const chaveCache = normalizarChaveGeocode(endereco);
  const agora = Date.now();
  const guardado = cacheGeocode.get(chaveCache);
  if (guardado && guardado.expiraEm > agora) return guardado.valor;
  if (guardado) cacheGeocode.delete(chaveCache);

  let valor: ResultadoGeocodificacaoGoogleP4 | null = null;
  let url: string;
  try {
    url = urlGoogle(
      "/maps/api/geocode/json",
      { address: endereco.slice(0, 300), region: "br", language: "pt-BR" },
      chave,
    );
  } catch {
    url = "";
  }
  if (url) {
    try {
      const resp = await fetch(url, {
        method: "GET",
        redirect: "error",
        signal: AbortSignal.timeout(TIMEOUT_MS),
        headers: { accept: "application/json" },
      });
      if (resp.ok) {
        const corpo = (await resp.json()) as {
          status?: string;
          results?: Array<{
            geometry?: {
              location?: { lat?: number; lng?: number };
              location_type?: string;
            };
            types?: string[];
          }>;
        };
        if (corpo?.status === "OK") {
          const primeiro = corpo.results?.[0];
          const lat = primeiro?.geometry?.location?.lat;
          const lng = primeiro?.geometry?.location?.lng;
          if (
            typeof lat === "number" &&
            typeof lng === "number" &&
            Number.isFinite(lat) &&
            Number.isFinite(lng)
          ) {
            const tipo = primeiro?.geometry?.location_type ?? "";
            const types = primeiro?.types ?? [];
            let precisao: PrecisaoEndereco = "pino_aproximado";
            if (tipo === "ROOFTOP" || types.includes("premise") || types.includes("street_address")) {
              precisao = "porta";
            } else if (tipo === "RANGE_INTERPOLATED" || types.includes("route")) {
              precisao = "pino_rua";
            } else if (tipo === "APPROXIMATE") {
              precisao = "pino_cidade";
            }
            valor = { latitude: lat, longitude: lng, precisao };
          }
        }
      }
    } catch {
      valor = null;
    }
  }
  guardarCache(
    cacheGeocode,
    chaveCache,
    {
      valor,
      expiraEm: Date.now() + (valor ? TTL_GEOCODE_OK_MS : TTL_GEOCODE_FALHA_MS),
    },
    MAX_CACHE_GEOCODE,
  );
  return valor;
}
