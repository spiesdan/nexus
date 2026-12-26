/**
 * RENDERIZADOR MAPLIBRE — degradação aprovada do console Expedição:
 * OpenFreeMap vetorial (claro/escuro) e OSM raster como piso, com os mesmos
 * tokens `--map-*` e overlays do Google Maps. A tela não conhece `maplibre-gl`.
 */
import * as maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";

import { agruparPinosLiveOps } from "@/lib/mapas/agrupar-live-ops";
import {
  criarElementoCluster,
  criarElementoMotorista,
  criarElementoPino,
  instalarEstilosDosMarcadores,
} from "@/lib/mapas/marcadores";
import type {
  DadosDoMapa,
  MapaRenderizado,
  OpcoesDoRenderizador,
  PaddingDoMapa,
  VisibilidadeDoMapa,
} from "@/lib/mapas/renderizador-tipos";
import { lerPaletaDoMapa } from "@/lib/mapas/tokens-mapa";
import { PINOS } from "@/lib/rotas/pinos";

const LIMIAR_ZOOM_ROTA = 12;
const FONTE_ROTAS = "f1-rotas";
const FONTE_SELECIONADA = "f1-rota-selecionada";
const CAMADA_SECUNDARIA = "f1-rota-secundaria";
const CAMADA_HALO = "f1-rota-halo";
const CAMADA_LINHA = "f1-rota-linha";

function paddingPadrao(): PaddingDoMapa {
  if (typeof window !== "undefined" && window.innerWidth < 1024) {
    return { top: 128, bottom: 80, left: 56, right: 96 };
  }
  return { top: 120, bottom: 72, left: 72, right: 104 };
}

function limitesDosPontos(pontos: { lat: number; lng: number }[]) {
  let minLat = Infinity;
  let maxLat = -Infinity;
  let minLng = Infinity;
  let maxLng = -Infinity;
  for (const p of pontos) {
    if (!Number.isFinite(p.lat) || !Number.isFinite(p.lng)) continue;
    if (p.lat < minLat) minLat = p.lat;
    if (p.lat > maxLat) maxLat = p.lat;
    if (p.lng < minLng) minLng = p.lng;
    if (p.lng > maxLng) maxLng = p.lng;
  }
  if (!Number.isFinite(minLat)) return null;
  return [
    [minLng, minLat],
    [maxLng, maxLat],
  ] as [[number, number], [number, number]];
}

/**
 * Paradas/clusters parcialmente cobertos por controles, legenda ou atribuição
 * (todos interativos) não podem ficar atrás deles: além de não clicáveis,
 * quebram o alvo de 24 px (axe target-size) e escondem o stop. A referência
 * continua na fila lateral; aqui o marcador colidente é ocultado até que o
 * mapa se mova e ele saia de baixo do overlay.
 */
function ocultarMarcadoresSobOverlays(container: HTMLElement) {
  const area = container.closest<HTMLElement>('[data-f1-mapa-area="true"]');
  if (!area) return;
  const overlays = [
    ...area.querySelectorAll<HTMLElement>(
      '[role="group"][aria-label="Controles do mapa"], [data-f1-atribuicao="true"], #f1-legenda, button[aria-label="Camadas e legenda"]',
    ),
  ];
  const rects = overlays
    .map((el) => el.getBoundingClientRect())
    .filter((r) => r.width > 0 && r.height > 0);
  for (const marcador of container.querySelectorAll<HTMLElement>(".maplibregl-marker")) {
    const r = marcador.getBoundingClientRect();
    const colide = rects.some(
      (ov) => !(r.right <= ov.left || r.left >= ov.right || r.bottom <= ov.top || r.top >= ov.bottom),
    );
    if (colide) {
      marcador.style.visibility = "hidden";
      marcador.setAttribute("aria-hidden", "true");
      marcador.tabIndex = -1;
    }
  }
}

export function criarMapaMaplibre(opcoes: OpcoesDoRenderizador): MapaRenderizado {
  instalarEstilosDosMarcadores();
  maplibregl.setWorkerUrl("/maplibre-gl-worker.mjs");

  const estilo = opcoes.provedor.estiloParaMaplibre?.(opcoes.tema);
  if (!estilo) throw new Error(`provedor sem estilo MapLibre: ${opcoes.provedor.id}`);

  let dados: DadosDoMapa = opcoes.dados;
  let visibilidade: VisibilidadeDoMapa = opcoes.visibilidade;
  let pronto = false;
  let destruido = false;
  let estiloCarregado = false;
  let erroEmitido = false;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const paleta = lerPaletaDoMapa(opcoes.tema);
  opcoes.container.dataset.provedorMapa = opcoes.provedor.id;
  const map = new maplibregl.Map({
    container: opcoes.container,
    style: estilo,
    center: [-50.39, -26.17],
    zoom: 11,
    attributionControl: false,
    fadeDuration: 0,
    dragRotate: false,
    pitchWithRotate: false,
  });

  let marcadores: maplibregl.Marker[] = [];

  function limparMarcadores() {
    for (const m of marcadores) m.remove();
    marcadores = [];
  }

  function atualizarRotasNoEstilo() {
    if (!estiloCarregado) return;
    const secundarias = {
      type: "FeatureCollection" as const,
      features: dados.rotas
        .filter((r) => !r.selecionada && r.geometria.length >= 2)
        .map((r) => ({
          type: "Feature" as const,
          properties: { cargaId: r.cargaId },
          geometry: { type: "LineString" as const, coordinates: r.geometria },
        })),
    };
    const selecionada = dados.rotas.find((r) => r.selecionada && r.geometria.length >= 2);
    const selecionadaGeojson = {
      type: "Feature" as const,
      properties: {},
      geometry: {
        type: "LineString" as const,
        coordinates: selecionada ? selecionada.geometria : [],
      },
    };
    const fonteSec = map.getSource(FONTE_ROTAS) as maplibregl.GeoJSONSource | undefined;
    const fonteSel = map.getSource(FONTE_SELECIONADA) as maplibregl.GeoJSONSource | undefined;
    if (!fonteSec) {
      map.addSource(FONTE_ROTAS, { type: "geojson", data: secundarias });
    } else {
      fonteSec.setData(secundarias);
    }
    if (!fonteSel) {
      map.addSource(FONTE_SELECIONADA, { type: "geojson", data: selecionadaGeojson });
    } else {
      fonteSel.setData(selecionadaGeojson);
    }
    if (!map.getLayer(CAMADA_SECUNDARIA)) {
      map.addLayer({
        id: CAMADA_SECUNDARIA,
        type: "line",
        source: FONTE_ROTAS,
        layout: { "line-join": "round", "line-cap": "round" },
        paint: {
          "line-color": paleta.routeSecondary,
          "line-width": 2.5,
          "line-opacity": 0.9,
          "line-dasharray": [2, 2],
        },
      });
    }
    if (!map.getLayer(CAMADA_HALO)) {
      map.addLayer({
        id: CAMADA_HALO,
        type: "line",
        source: FONTE_SELECIONADA,
        layout: { "line-join": "round", "line-cap": "round" },
        paint: { "line-color": paleta.routeHalo, "line-width": 9, "line-opacity": 0.95 },
      });
    }
    if (!map.getLayer(CAMADA_LINHA)) {
      map.addLayer({
        id: CAMADA_LINHA,
        type: "line",
        source: FONTE_SELECIONADA,
        layout: { "line-join": "round", "line-cap": "round" },
        paint: { "line-color": paleta.route, "line-width": 5, "line-opacity": 0.96 },
      });
    }
    const rotasVisiveis = visibilidade.mostrarRotas && map.getZoom() >= LIMIAR_ZOOM_ROTA;
    opcoes.container.dataset.rotaVisivel = rotasVisiveis ? "true" : "false";
    for (const camada of [CAMADA_SECUNDARIA, CAMADA_HALO, CAMADA_LINHA]) {
      if (map.getLayer(camada)) {
        map.setLayoutProperty(camada, "visibility", rotasVisiveis ? "visible" : "none");
      }
    }
  }

  function renderizarMarcadores() {
    if (!estiloCarregado || destruido) return;
    limparMarcadores();
    if (!visibilidade.mostrarParadas) return;

    const zoom = map.getZoom();
    const { soltas, grupos } = agruparPinosLiveOps(
      dados.paradas,
      zoom,
      visibilidade.estadosOcultos,
      dados.cargaSelecionadaId,
      (p) => {
        const ponto = map.project([p.lng, p.lat]);
        return { x: ponto.x, y: ponto.y };
      },
    );

    for (const g of grupos) {
      const titulo = `${g.quantidade} paradas agrupadas — ${PINOS[g.piorEstado].rotulo}`;
      const el = criarElementoCluster(g.quantidade, g.piorEstado, titulo);
      el.addEventListener("click", (ev) => {
        ev.stopPropagation();
        map.easeTo({ center: [g.lng, g.lat], zoom: Math.min(map.getZoom() + 2, 14), duration: 350 });
        opcoes.aoSelecionarCluster?.(g.lat, g.lng);
      });
      marcadores.push(new maplibregl.Marker({ element: el, anchor: "center" }).setLngLat([g.lng, g.lat]).addTo(map));
    }

    for (const p of soltas) {
      const titulo = `Parada ${p.ordem} · ${p.cliente} · ${PINOS[p.estado].rotulo}${p.id === dados.selecionadaId ? " · selecionada" : ""}`;
      const el = criarElementoPino({
        paradaId: p.id,
        cargaId: p.cargaId,
        ordem: p.ordem,
        estado: p.estado,
        titulo,
        selecionado: p.id === dados.selecionadaId,
      });
      el.addEventListener("click", (ev) => {
        ev.stopPropagation();
        opcoes.aoSelecionarParada(p.id, p.cargaId);
      });
      marcadores.push(new maplibregl.Marker({ element: el, anchor: "bottom" }).setLngLat([p.lng, p.lat]).addTo(map));
    }

    for (const m of dados.motoristas) {
      const el = criarElementoMotorista(m.titulo, m.semSinal);
      el.setAttribute("data-motorista-carga-id", m.cargaId);
      el.setAttribute("data-posicao-em", m.em);
      el.setAttribute("data-sem-sinal", m.semSinal ? "true" : "false");
      marcadores.push(new maplibregl.Marker({ element: el, anchor: "center" }).setLngLat([m.lng, m.lat]).addTo(map));
    }
    ocultarMarcadoresSobOverlays(opcoes.container);
  }

  function enquadrarCargaInterno(cargaId: string, padding?: PaddingDoMapa) {
    // Enquadra as PARADAS da carga (não a geometria inteira da rota, que
    // pode ter dezenas de km): no zoom resultante cada pino da carga fica
    // solto e fora do agrupamento. Sem paradas, cai para a rota.
    const paradas = dados.paradas
      .filter((x) => x.cargaId === cargaId)
      .map((p) => ({ lat: p.lat, lng: p.lng }));
    const pontos: { lat: number; lng: number }[] = paradas.length > 0 ? paradas : [];
    if (pontos.length === 0) {
      const rota = dados.rotas.find((r) => r.cargaId === cargaId);
      if (rota) {
        for (const [lng, lat] of rota.geometria) {
          if (Number.isFinite(lng) && Number.isFinite(lat)) pontos.push({ lat: lat as number, lng: lng as number });
        }
      }
    }
    const bounds = limitesDosPontos(pontos);
    if (!bounds) return;
    map.fitBounds(bounds, {
      padding: padding ?? paddingPadrao(),
      duration: 0,
      maxZoom: 14,
    });
  }

  function enquadrarTudoInterno(padding?: PaddingDoMapa, maxZoom = 12) {
    const pontos = [
      ...dados.paradas.map((p) => ({ lat: p.lat, lng: p.lng })),
      ...dados.motoristas.map((m) => ({ lat: m.lat, lng: m.lng })),
    ];
    const bounds = limitesDosPontos(pontos);
    if (!bounds) return;
    map.fitBounds(bounds, { padding: padding ?? paddingPadrao(), duration: 0, maxZoom });
  }

  map.on("load", () => {
    if (destruido) return;
    estiloCarregado = true;
    atualizarRotasNoEstilo();
    renderizarMarcadores();
    enquadrarTudoInterno(undefined, 12);
  });

  map.on("error", () => {
    if (destruido || estiloCarregado || erroEmitido) return;
    erroEmitido = true;
    opcoes.aoErro?.(new Error("mapa_falhou_ao_carregar"));
  });

  map.once("idle", () => {
    if (destruido || pronto) return;
    pronto = true;
    if (timer) clearTimeout(timer);
    opcoes.aoPronto?.();
  });

  map.on("zoomend", () => {
    opcoes.container.dataset.zoom = map.getZoom().toFixed(2);
    // Em zoom regional a rota vira um nó sobre a cidade; só aparece a partir
    // do zoom de rua (≥12), quando tem leitura útil.
    atualizarRotasNoEstilo();
    renderizarMarcadores();
  });

  map.on("moveend", () => {
    if (!estiloCarregado || destruido) return;
    renderizarMarcadores();
  });

  map.on("dragstart", () => {
    opcoes.aoArrastarMapa?.();
  });

  const observador = new ResizeObserver(() => {
    if (destruido) return;
    map.resize();
    if (estiloCarregado) renderizarMarcadores();
  });
  observador.observe(opcoes.container);

  timer = setTimeout(() => {
    if (!pronto && !destruido) {
      opcoes.aoErro?.(new Error("maplibre_tempo_esgotado"));
    }
  }, 25_000);

  return {
    provedorId: opcoes.provedor.id,
    focarParada(id, _padding) {
      const p = dados.paradas.find((x) => x.id === id);
      if (!p) return;
      // Sem `padding` no easeTo: no MapLibre 6 o padding persistente do
      // easeTo desloca o alvo para a borda inferior (o pino chegava a sair do
      // mapa). O alvo centralizado fica longe de atribuição/controles e do
      // sheet; quem precisa enquadrar com margens usa fitBounds.
      map.easeTo({
        center: [p.lng, p.lat],
        zoom: Math.max(map.getZoom(), 14),
        duration: 350,
      });
    },
    enquadrarCarga(cargaId, padding) {
      enquadrarCargaInterno(cargaId, padding);
    },
    enquadrarTudo(padding) {
      enquadrarTudoInterno(padding, 12);
    },
    visaoGeral(padding) {
      enquadrarTudoInterno(padding, 9);
    },
    seguirCarga(cargaId, _padding) {
      const m = dados.motoristas.find((x) => x.cargaId === cargaId);
      if (!m) return;
      map.easeTo({
        center: [m.lng, m.lat],
        zoom: Math.max(map.getZoom(), 13),
        duration: 260,
      });
    },
    zoomIn() {
      map.zoomIn({ duration: 250 });
    },
    zoomOut() {
      map.zoomOut({ duration: 250 });
    },
    definirDados(novos) {
      dados = novos;
      if (!estiloCarregado) return;
      atualizarRotasNoEstilo();
      renderizarMarcadores();
    },
    definirVisibilidade(nova) {
      visibilidade = nova;
      atualizarRotasNoEstilo();
      renderizarMarcadores();
    },
    redimensionar() {
      map.resize();
    },
    destruir() {
      destruido = true;
      if (timer) clearTimeout(timer);
      observador.disconnect();
      limparMarcadores();
      map.remove();
    },
  };
}
