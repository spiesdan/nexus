/**
 * RENDERIZADOR GOOGLE MAPS — caminho principal quando há chave de navegador
 * (`EXPEDICAO_F1_GOOGLE_MAPS_BROWSER_KEY`), com estilos limpos da casa derivados dos
 * tokens `--map-*` (sem hex solto). Sem chave, `escolherProvedor` degrada
 * automaticamente para OpenFreeMap/OSM; nenhum seletor é exposto ao operador.
 *
 * ATENÇÃO: sem a chave restrita no ambiente de preview este caminho não é
 * executado em browser; G2/F1.8 e F1.QA1 seguem NÃO MEDIDOS (contrato G2).
 */
import { agruparPinosLiveOps } from "@/lib/mapas/agrupar-live-ops";
import {
  instalarEstilosDosMarcadores,
  svgCluster,
  svgMotorista,
  svgPino,
} from "@/lib/mapas/marcadores";
import type {
  DadosDoMapa,
  MapaRenderizado,
  OpcoesDoRenderizador,
  PaddingDoMapa,
  VisibilidadeDoMapa,
} from "@/lib/mapas/renderizador-tipos";
import { lerPaletaDoMapa, type PaletaDoMapa } from "@/lib/mapas/tokens-mapa";
import { PINOS } from "@/lib/rotas/pinos";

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

function carregarSdkGoogleMaps(
  chave: string,
  urlDoSdk: (chave: string, callback: string) => string,
): Promise<GoogleMapsSdk> {
  if (typeof window === "undefined") return Promise.reject(new Error("google_sem_window"));
  if (window.google?.maps?.Map) return Promise.resolve(window.google);
  if (promessaGoogle) return promessaGoogle;

  promessaGoogle = new Promise<GoogleMapsSdk>((resolve, reject) => {
    instalarListenerAuthFailure();
    const callback = "__f1GoogleMapsPronta";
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
    script.dataset.f1GoogleMaps = "1";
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

const LIMIAR_ZOOM_ROTA = 12;

function estilosGoogle(paleta: PaletaDoMapa): Array<Record<string, unknown>> {
  return [
    { featureType: "poi", stylers: [{ visibility: "off" }] },
    { featureType: "transit", stylers: [{ visibility: "off" }] },
    { featureType: "landscape", elementType: "geometry", stylers: [{ color: paleta.bg }] },
    { featureType: "landscape.manipulation", elementType: "geometry", stylers: [{ color: paleta.block }] },
    { featureType: "poi.park", elementType: "geometry", stylers: [{ color: paleta.park }] },
    { featureType: "road", elementType: "geometry", stylers: [{ color: paleta.road }] },
    { featureType: "road.arterial", elementType: "geometry", stylers: [{ color: paleta.roadMajor }] },
    { featureType: "road.highway", elementType: "geometry", stylers: [{ color: paleta.roadMajor }] },
    { featureType: "road", elementType: "labels.text.fill", stylers: [{ color: paleta.label }] },
    { featureType: "water", elementType: "geometry", stylers: [{ color: paleta.water }] },
    { featureType: "administrative", elementType: "labels.text.fill", stylers: [{ color: paleta.label }] },
  ];
}

function limitesDe(pontos: GoogleLatLng[], sdk: GoogleMapsSdk): GoogleLatLngBounds {
  const bounds = new sdk.maps.LatLngBounds();
  for (const p of pontos) bounds.extend(p);
  return bounds;
}

function paddingPadrao(): PaddingDoMapa {
  if (typeof window !== "undefined" && window.innerWidth < 1024) {
    return { top: 128, bottom: 80, left: 56, right: 96 };
  }
  return { top: 120, bottom: 72, left: 72, right: 104 };
}

function centrosDosDados(dados: DadosDoMapa): GoogleLatLng[] {
  return [
    ...dados.paradas.map((p) => ({ lat: p.lat, lng: p.lng })),
    ...dados.motoristas.map((m) => ({ lat: m.lat, lng: m.lng })),
  ];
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

  const paleta = lerPaletaDoMapa(opcoes.tema);
  const chave = (opcoes.chaveGoogle ?? "").trim();
  if (!chave) throw new Error("google_sem_chave");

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
    if (!visibilidade.mostrarRotas || mapa.getZoom() < LIMIAR_ZOOM_ROTA) return;
    for (const r of dados.rotas) {
      if (r.geometria.length < 2) continue;
      const path = r.geometria.map(([lng, lat]) => ({ lat: lat as number, lng: lng as number }));
      if (r.selecionada) {
        linhas.push(
          new sdk.maps.Polyline({
            path,
            map: mapa,
            strokeColor: paleta.routeHalo,
            strokeOpacity: 0.95,
            strokeWeight: 9,
            zIndex: 2,
          }),
        );
        linhas.push(
          new sdk.maps.Polyline({
            path,
            map: mapa,
            strokeColor: paleta.route,
            strokeOpacity: 0.96,
            strokeWeight: 5,
            zIndex: 3,
          }),
        );
      } else {
        linhas.push(
          new sdk.maps.Polyline({
            path,
            map: mapa,
            strokeColor: paleta.routeSecondary,
            strokeOpacity: 0.9,
            strokeWeight: 2.5,
            zIndex: 1,
          }),
        );
      }
    }
  }

  function atualizarMarcadores() {
    if (!mapa || !sdk) return;
    limparMarcadores();
    if (!visibilidade.mostrarParadas) return;

    const zoom = mapa.getZoom();
    const { soltas, grupos } = agruparPinosLiveOps(
      dados.paradas,
      zoom,
      visibilidade.estadosOcultos,
      dados.cargaSelecionadaId,
    );

    for (const g of grupos) {
      const icone = svgCluster(g.quantidade, g.piorEstado, paleta);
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
      const titulo = `Parada ${p.ordem} · ${p.cliente} · ${PINOS[p.estado].rotulo}${p.id === dados.selecionadaId ? " · selecionada" : ""}`;
      const icone = svgPino(
        {
          paradaId: p.id,
          cargaId: p.cargaId,
          ordem: p.ordem,
          estado: p.estado,
          titulo,
          selecionado: p.id === dados.selecionadaId,
        },
        paleta,
      );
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
      marcador.addListener("click", () => opcoes.aoSelecionarParada(p.id, p.cargaId));
      marcadores.push(marcador);
    }

    for (const m of dados.motoristas) {
      const icone = svgMotorista(paleta, m.semSinal);
      const marcador = new sdk.maps.Marker({
        map: mapa,
        position: { lat: m.lat, lng: m.lng },
        title: m.titulo,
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

  function pontosDaCarga(cargaId: string): { lat: number; lng: number }[] {
    const rota = dados.rotas.find((r) => r.cargaId === cargaId);
    const pontos: { lat: number; lng: number }[] = [];
    for (const [lng, lat] of rota?.geometria ?? []) {
      if (Number.isFinite(lng) && Number.isFinite(lat)) pontos.push({ lat: lat as number, lng: lng as number });
    }
    for (const p of dados.paradas.filter((x) => x.cargaId === cargaId)) pontos.push({ lat: p.lat, lng: p.lng });
    return pontos;
  }

  carregarSdkGoogleMaps(chave, (k, cb) => opcoes.provedor.urlDoSdk!(k, cb))
    .then((googleSdk) => {
      if (destruido) return;
      sdk = googleSdk;
      const todos = centrosDosDados(dados);
      const centro = todos[0] ?? { lat: -26.17, lng: -50.39 };
      mapa = new sdk.maps.Map(opcoes.container, {
        center: centro,
        zoom: 11,
        disableDefaultUI: true,
        clickableIcons: false,
        gestureHandling: "greedy",
        styles: estilosGoogle(paleta),
      });
      opcoes.container.dataset.provedorMapa = "google";
      mapa.addListener("zoom_changed", () => {
        atualizarLinhas();
        atualizarMarcadores();
      });
      mapa.addListener("dragstart", () => opcoes.aoArrastarMapa?.());
      mapa.addListener("idle", () => {
        atualizarMarcadores();
        if (!pronto) {
          pronto = true;
          opcoes.aoPronto?.();
        }
      });
      atualizarLinhas();
      atualizarMarcadores();
      if (todos.length > 0) {
        mapa.fitBounds(limitesDe(todos, sdk), paddingPadrao());
      }
    })
    .catch((erro) => {
      if (!destruido) opcoes.aoErro?.(erro instanceof Error ? erro : new Error("google_falhou"));
    });

  return {
    provedorId: "google",
    focarParada(id, padding) {
      const p = dados.paradas.find((x) => x.id === id);
      if (!p || !mapa) return;
      mapa.setZoom(Math.max(mapa.getZoom(), 14));
      mapa.panTo({ lat: p.lat, lng: p.lng });
      void padding;
    },
    enquadrarCarga(cargaId, padding) {
      if (!mapa || !sdk) return;
      const pontos = pontosDaCarga(cargaId);
      if (pontos.length === 0) return;
      mapa.fitBounds(limitesDe(pontos, sdk), padding ?? paddingPadrao());
    },
    enquadrarTudo(padding) {
      if (!mapa || !sdk) return;
      const pontos = centrosDosDados(dados);
      if (pontos.length === 0) return;
      mapa.fitBounds(limitesDe(pontos, sdk), padding ?? paddingPadrao());
    },
    visaoGeral(padding) {
      if (!mapa || !sdk) return;
      const pontos = centrosDosDados(dados);
      if (pontos.length === 0) return;
      mapa.fitBounds(limitesDe(pontos, sdk), padding ?? paddingPadrao());
      if (mapa.getZoom() > 9) mapa.setZoom(9);
    },
    seguirCarga(cargaId, padding) {
      const m = dados.motoristas.find((x) => x.cargaId === cargaId);
      if (!m || !mapa) return;
      mapa.setZoom(Math.max(mapa.getZoom(), 13));
      mapa.panTo({ lat: m.lat, lng: m.lng });
      void padding;
    },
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
