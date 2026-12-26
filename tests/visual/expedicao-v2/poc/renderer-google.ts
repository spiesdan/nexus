/**
 * RENDERIZADOR GOOGLE MAPS — o caminho principal da Expedição v2.
 *
 * Usa Maps JavaScript API carregada dinamicamente com a chave pública de
 * navegador vinda de `NEXT_PUBLIC_GOOGLE_MAPS_API_KEY` (nunca hardcode).
 * O componente não conhece `google.maps` fora deste arquivo; a tela fala só
 * com `MapaRenderizado`.
 *
 * Sem chave no ambiente de F0 este caminho não foi executado em browser; a
 * execução real fica condicionada ao dono/CTO fornecer a chave ou demo. O
 * carregamento e a falha (inclui `gm_authFailure`) chamam `aoErro`, que faz a
 * degradação automática para OpenFreeMap/OSM — sem seletor manual.
 */
import { agruparParadas, PINOS } from "@/lib/rotas/pinos";
import {
  instalarEstilosDosMarcadores,
  svgCluster,
  svgMotorista,
  svgOrigem,
  svgPino,
} from "./marcadores";
import { ESTILO_GOOGLE_CLARO, ESTILO_GOOGLE_ESCURO } from "./google-estilos";
import { lerTokensDoMapa } from "./tokens-mapa";
import type {
  DadosDoMapa,
  MapaRenderizado,
  OpcoesDoRenderizador,
  VisibilidadeDoMapa,
} from "./mapa-renderizador";

interface GoogleLatLng {
  lat: number;
  lng: number;
}

interface GoogleMapInstance {
  fitBounds(
    bounds: GoogleLatLngBounds,
    padding?: number | { top: number; bottom: number; left: number; right: number },
  ): void;
  panTo(pos: GoogleLatLng): void;
  setCenter(pos: GoogleLatLng): void;
  setZoom(zoom: number): void;
  getZoom(): number;
  addListener(evento: string, ouvido: () => void): { remove(): void };
}

interface GoogleLatLngBounds {
  extend(pos: GoogleLatLng): void;
}

interface GoogleMarkerInstance {
  setMap(mapa: GoogleMapInstance | null): void;
  addListener(evento: string, ouvido: () => void): { remove(): void };
}

interface GooglePolylineInstance {
  setMap(mapa: GoogleMapInstance | null): void;
}

interface GoogleMapsSdk {
  maps: {
    Map: new (elemento: HTMLElement, opcoes: Record<string, unknown>) => GoogleMapInstance;
    Marker: new (opcoes: Record<string, unknown>) => GoogleMarkerInstance;
    Polyline: new (opcoes: Record<string, unknown>) => GooglePolylineInstance;
    LatLngBounds: new () => GoogleLatLngBounds;
    Size: new (largura: number, altura: number) => unknown;
    Point: new (x: number, y: number) => unknown;
    event?: { trigger?(instancia: unknown, evento: string): void };
  };
}

declare global {
  interface Window {
    google?: GoogleMapsSdk;
    gm_authFailure?: () => void;
  }
}

let promessaGoogle: Promise<GoogleMapsSdk> | null = null;
const ouvintesAuthFailure = new Set<() => void>();

function instalarListenerAuthFailure() {
  if (typeof window === "undefined") return;
  window.gm_authFailure = () => {
    promessaGoogle = null;
    for (const ouvinte of ouvintesAuthFailure) ouvinte();
  };
}

function carregarSdkGoogleMaps(chave: string, urlDoSdk: (chave: string, callback: string) => string): Promise<GoogleMapsSdk> {
  if (typeof window === "undefined") return Promise.reject(new Error("google_sem_window"));
  if (window.google?.maps?.Map) return Promise.resolve(window.google);
  if (promessaGoogle) return promessaGoogle;

  promessaGoogle = new Promise<GoogleMapsSdk>((resolve, reject) => {
    instalarListenerAuthFailure();
    const callback = "__pocGoogleMapsPronta";
    const anterior = window.gm_authFailure;
    const limite = window.setTimeout(() => {
      promessaGoogle = null;
      reject(new Error("google_timeout"));
    }, 15_000);

    const janela = window as unknown as Record<string, unknown>;
    janela[callback] = () => {
      window.clearTimeout(limite);
      const sdk = window.google;
      if (!sdk?.maps?.Map) {
        promessaGoogle = null;
        reject(new Error("google_sdk_invalido"));
        return;
      }
      resolve(sdk);
    };

    const script = document.createElement("script");
    script.src = urlDoSdk(chave, callback);
    script.async = true;
    script.defer = true;
    script.dataset.pocGoogleMaps = "1";
    script.onerror = () => {
      window.clearTimeout(limite);
      promessaGoogle = null;
      script.remove();
      if (anterior) window.gm_authFailure = anterior;
      reject(new Error("google_script_falhou"));
    };
    document.head.appendChild(script);
  });

  return promessaGoogle;
}

function limitesDe(pontos: GoogleLatLng[], sdk: GoogleMapsSdk): GoogleLatLngBounds {
  const bounds = new sdk.maps.LatLngBounds();
  for (const p of pontos) bounds.extend(p);
  return bounds;
}

export function criarMapaGoogle(opcoes: OpcoesDoRenderizador): MapaRenderizado {
  instalarEstilosDosMarcadores();
  let dados: DadosDoMapa = opcoes.dados;
  let visibilidade: VisibilidadeDoMapa = opcoes.visibilidade;
  let mapa: GoogleMapInstance | null = null;
  let sdk: GoogleMapsSdk | null = null;
  let pronto = false;
  let destruido = false;
  let marcadores: GoogleMarkerInstance[] = [];
  let linhas: GooglePolylineInstance[] = [];
  const aoFalhar = () => {
    if (!destruido) opcoes.aoErro?.(new Error("google_auth_failure"));
  };
  ouvintesAuthFailure.add(aoFalhar);

  const paleta = lerTokensDoMapa(opcoes.tema);
  const chave = (opcoes.chaveGoogle ?? "").trim();
  if (!chave) {
    throw new Error("google_sem_chave");
  }

  function limparMarcadores() {
    for (const m of marcadores) m.setMap(null);
    marcadores = [];
  }

  function limparLinhas() {
    for (const l of linhas) l.setMap(null);
    linhas = [];
  }

  function atualizarLinhas() {
    if (!mapa || !sdk) return;
    limparLinhas();
    if (!dados.rota || !visibilidade.mostrarRota) return;
    const path = dados.rota.geometria.map(([lng, lat]) => ({ lat: lat!, lng: lng! }));
    linhas.push(
      new sdk.maps.Polyline({
        path,
        map: mapa,
        strokeColor: paleta.routeHalo,
        strokeOpacity: 0.95,
        strokeWeight: 9,
        zIndex: 1,
      }),
    );
    linhas.push(
      new sdk.maps.Polyline({
        path,
        map: mapa,
        strokeColor: paleta.route,
        strokeOpacity: 0.96,
        strokeWeight: 5,
        zIndex: 2,
      }),
    );
  }

  function atualizarMarcadores() {
    if (!mapa || !sdk) return;
    limparMarcadores();
    if (!visibilidade.mostrarParadas) return;

    const zoom = mapa.getZoom();
    const paradas = dados.paradas.map((p) => ({ ...p, chave: p.id }));
    const { soltas, grupos } = agruparParadas(paradas, zoom, visibilidade.estadosOcultos, dados.selecionadaId);

    if (dados.origem) {
      const icone = svgOrigem();
      const origem = new sdk.maps.Marker({
        map: mapa,
        position: { lat: dados.origem.lat, lng: dados.origem.lng },
        title: dados.origem.titulo,
        zIndex: 110,
        icon: {
          url: icone.url,
          scaledSize: new sdk.maps.Size(icone.width, icone.height),
          anchor: new sdk.maps.Point(icone.anchorX, icone.anchorY),
        },
      });
      marcadores.push(origem);
    }

    for (const g of grupos) {
      const icone = svgCluster(g.quantidade, g.piorEstado);
      const titulo = `${g.quantidade} paradas agrupadas — ${PINOS[g.piorEstado].rotulo}`;
      const marcador = new sdk.maps.Marker({
        map: mapa,
        position: { lat: g.lat, lng: g.lng },
        title: titulo,
        zIndex: 60,
        icon: {
          url: icone.url,
          scaledSize: new sdk.maps.Size(icone.width, icone.height),
          anchor: new sdk.maps.Point(icone.anchorX, icone.anchorY),
        },
      });
      marcador.addListener("click", () => {
        if (!mapa) return;
        mapa.setZoom(Math.min(mapa.getZoom() + 2, 14));
        mapa.panTo({ lat: g.lat, lng: g.lng });
        opcoes.aoSelecionarCluster?.(g.lat, g.lng);
      });
      marcadores.push(marcador);
    }

    for (const p of soltas) {
      const titulo = `Parada ${p.ordem} · ${p.cliente} · ${PINOS[p.estado].rotulo}`;
      const icone = svgPino({
        chave: p.id,
        ordem: p.ordem,
        estado: p.estado,
        titulo,
        selecionado: p.id === dados.selecionadaId,
      });
      const marcador = new sdk.maps.Marker({
        map: mapa,
        position: { lat: p.lat, lng: p.lng },
        title: titulo,
        zIndex: p.id === dados.selecionadaId ? 100 : PINOS[p.estado].prioridade,
        icon: {
          url: icone.url,
          scaledSize: new sdk.maps.Size(icone.width, icone.height),
          anchor: new sdk.maps.Point(icone.anchorX, icone.anchorY),
        },
      });
      marcador.addListener("click", () => opcoes.aoSelecionarParada(p.id));
      marcadores.push(marcador);
    }

    if (dados.motorista) {
      const icone = svgMotorista();
      const marcador = new sdk.maps.Marker({
        map: mapa,
        position: { lat: dados.motorista.lat, lng: dados.motorista.lng },
        title: dados.motorista.titulo,
        zIndex: 120,
        icon: {
          url: icone.url,
          scaledSize: new sdk.maps.Size(icone.width, icone.height),
          anchor: new sdk.maps.Point(icone.anchorX, icone.anchorY),
        },
      });
      marcadores.push(marcador);
    }
  }

  function enquadrarRota(padding?: { top: number; bottom: number; left: number; right: number }) {
    if (!mapa || !sdk) return;
    const pontos = dados.rota
      ? dados.rota.geometria.map(([lng, lat]) => ({ lat: lat!, lng: lng! }))
      : dados.paradas.filter((p) => p.cargaId === dados.cargaSelecionadaId);
    if (pontos.length === 0) return;
    const padrao =
      opcoes.container.clientWidth >= 700 || window.innerWidth >= 1024
        ? { top: 24, bottom: 24, left: 24, right: 24 }
        : { top: 56, bottom: 220, left: 20, right: 20 };
    mapa.fitBounds(limitesDe(pontos, sdk), padding ?? padrao);
  }

  function enquadrarTudo(padding?: { top: number; bottom: number; left: number; right: number }) {
    if (!mapa || !sdk || dados.paradas.length === 0) return;
    const padrao =
      opcoes.container.clientWidth >= 700 || window.innerWidth >= 1024
        ? { top: 24, bottom: 24, left: 24, right: 24 }
        : { top: 56, bottom: 220, left: 20, right: 20 };
    mapa.fitBounds(limitesDe(dados.paradas, sdk), padding ?? padrao);
    if (mapa.getZoom() > 8) mapa.setZoom(8);
  }

  carregarSdkGoogleMaps(chave, (k, cb) => opcoes.provedor.urlDoSdk!(k, cb))
    .then((googleSdk) => {
      if (destruido) return;
      sdk = googleSdk;
      mapa = new sdk.maps.Map(opcoes.container, {
        center: { lat: dados.origem.lat, lng: dados.origem.lng },
        zoom: 12,
        disableDefaultUI: true,
        clickableIcons: false,
        gestureHandling: "greedy",
        styles: opcoes.tema === "escuro" ? ESTILO_GOOGLE_ESCURO : ESTILO_GOOGLE_CLARO,
      });
      opcoes.container.dataset.provedorMapa = "google";
      mapa.addListener("zoom_changed", () => atualizarMarcadores());
      mapa.addListener("idle", () => {
        atualizarMarcadores();
        if (!pronto) {
          pronto = true;
          opcoes.aoPronto?.();
        }
      });
      atualizarLinhas();
      atualizarMarcadores();
      enquadrarRota();
    })
    .catch((erro) => {
      if (!destruido) opcoes.aoErro?.(erro instanceof Error ? erro : new Error("google_falhou"));
    });

  return {
    provedorId: "google",
    focarParada(id) {
      const p = dados.paradas.find((x) => x.id === id);
      if (!p || !mapa) return;
      mapa.setZoom(Math.max(mapa.getZoom(), 14));
      mapa.panTo({ lat: p.lat, lng: p.lng });
    },
    enquadrarRota,
    enquadrarTudo,
    zoomIn() {
      if (mapa) mapa.setZoom(mapa.getZoom() + 1);
    },
    zoomOut() {
      if (mapa) mapa.setZoom(mapa.getZoom() - 1);
    },
    definirDados(novos) {
      dados = novos;
      atualizarLinhas();
      atualizarMarcadores();
    },
    definirVisibilidade(nova) {
      visibilidade = nova;
      atualizarLinhas();
      atualizarMarcadores();
    },
    redimensionar() {
      if (mapa && sdk?.maps.event?.trigger) sdk.maps.event.trigger(mapa, "resize");
    },
    destruir() {
      destruido = true;
      ouvintesAuthFailure.delete(aoFalhar);
      limparMarcadores();
      limparLinhas();
      mapa = null;
      opcoes.container.replaceChildren();
    },
  };
}
