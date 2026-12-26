/**
 * RENDERIZADOR MAPLIBRE — o caminho de degradação da POC.
 *
 * Recebe o estilo pronto pelo adaptador: OpenFreeMap vetorial (claro/escuro)
 * quando o Google Maps não está disponível, ou o raster OSM atual como último
 * recurso. A tela não conhece `maplibregl` nem URL de tile.
 */
import * as maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";

import { agruparParadas, PINOS } from "@/lib/rotas/pinos";
import {
  instalarEstilosDosMarcadores,
  criarElementoCluster,
  criarElementoMotorista,
  criarElementoOrigem,
  criarElementoPino,
} from "./marcadores";
import { lerTokensDoMapa } from "./tokens-mapa";
import type {
  DadosDoMapa,
  MapaRenderizado,
  OpcoesDoRenderizador,
  VisibilidadeDoMapa,
} from "./mapa-renderizador";

const FONTE_ROTA = "poc-rota";
const CAMADA_ROTA_CASCA = "poc-rota-casca";
const CAMADA_ROTA_LINHA = "poc-rota-linha";

function padraoDePadding(container: HTMLElement) {
  const largura = container.clientWidth;
  // No desktop (grid) o mapa não tem painel sobreposto; no mobile o bottom
  // sheet recolhido ocupa a faixa inferior.
  if (largura >= 700 || window.innerWidth >= 1024) {
    return { top: 24, bottom: 24, left: 24, right: 24 };
  }
  return { top: 56, bottom: 220, left: 20, right: 20 };
}

function limitesDosPontos(pontos: { lat: number; lng: number }[]) {
  let minLat = Infinity;
  let maxLat = -Infinity;
  let minLng = Infinity;
  let maxLng = -Infinity;
  for (const p of pontos) {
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

export function criarMapaMaplibre(opcoes: OpcoesDoRenderizador): MapaRenderizado {
  instalarEstilosDosMarcadores();
  // Na bancada a POC é servida em subpasta (`/poc/`); o worker fica ao lado do
  // bundle. Em produção o caminho é o asset estático `/maplibre-gl-worker.mjs`.
  maplibregl.setWorkerUrl(new URL("./maplibre-gl-worker.mjs", window.location.href).href);

  const estilo = opcoes.provedor.estiloParaMaplibre?.(opcoes.tema);
  if (!estilo) {
    throw new Error(`provedor sem estilo MapLibre: ${opcoes.provedor.id}`);
  }

  let dados: DadosDoMapa = opcoes.dados;
  let visibilidade: VisibilidadeDoMapa = opcoes.visibilidade;
  let pronto = false;
  let destruido = false;
  let estiloCarregado = false;
  let usuarioMexeu = false;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const paleta = lerTokensDoMapa(opcoes.tema);
  opcoes.container.dataset.provedorMapa = opcoes.provedor.id;
  const map = new maplibregl.Map({
    container: opcoes.container,
    style: estilo,
    center: [dados.origem.lng, dados.origem.lat],
    zoom: 12,
    attributionControl: false,
    fadeDuration: 0,
    // O canvas é a superfície principal; o foco de teclado fica nos controles
    // e na lista de paradas (os pinos DOM também são botões focáveis).
    dragRotate: false,
    pitchWithRotate: false,
  });

  let marcadores: maplibregl.Marker[] = [];

  function limparMarcadores() {
    for (const m of marcadores) m.remove();
    marcadores = [];
  }

  function atualizarRotaNoEstilo() {
    if (!estiloCarregado) return;
    const src = map.getSource(FONTE_ROTA) as maplibregl.GeoJSONSource | undefined;
    const geojson = {
      type: "Feature" as const,
      properties: {},
      geometry: dados.rota
        ? { type: "LineString" as const, coordinates: dados.rota.geometria }
        : { type: "LineString" as const, coordinates: [] },
    };
    if (src) {
      src.setData(geojson);
    } else {
      map.addSource(FONTE_ROTA, { type: "geojson", data: geojson });
      map.addLayer({
        id: CAMADA_ROTA_CASCA,
        type: "line",
        source: FONTE_ROTA,
        layout: { "line-join": "round", "line-cap": "round" },
        paint: {
          "line-color": paleta.routeHalo,
          "line-width": 9,
          "line-opacity": 0.95,
        },
      });
      map.addLayer({
        id: CAMADA_ROTA_LINHA,
        type: "line",
        source: FONTE_ROTA,
        layout: { "line-join": "round", "line-cap": "round" },
        paint: { "line-color": paleta.route, "line-width": 5, "line-opacity": 0.96 },
      });
    }
    const visivel = Boolean(dados.rota) && visibilidade.mostrarRota;
    for (const camada of [CAMADA_ROTA_CASCA, CAMADA_ROTA_LINHA]) {
      if (map.getLayer(camada)) {
        map.setLayoutProperty(camada, "visibility", visivel ? "visible" : "none");
      }
    }
  }

  function renderizarMarcadores() {
    if (!estiloCarregado || destruido) return;
    limparMarcadores();
    if (!visibilidade.mostrarParadas) return;

    const zoom = map.getZoom();
    const paradas = dados.paradas.map((p) => ({ ...p, chave: p.id }));
    const { soltas, grupos } = agruparParadas(paradas, zoom, visibilidade.estadosOcultos, dados.selecionadaId);

    // Origem/depósito
    const origemEl = criarElementoOrigem(dados.origem.titulo);
    const origem = new maplibregl.Marker({ element: origemEl, anchor: "center" })
      .setLngLat([dados.origem.lng, dados.origem.lat])
      .addTo(map);
    marcadores.push(origem);

    for (const g of grupos) {
      const titulo = `${g.quantidade} paradas agrupadas — ${PINOS[g.piorEstado].rotulo}`;
      const el = criarElementoCluster(g.quantidade, g.piorEstado, titulo);
      el.addEventListener("click", (ev) => {
        ev.stopPropagation();
        map.easeTo({ center: [g.lng, g.lat], zoom: Math.min(map.getZoom() + 2, 14), duration: 450 });
        opcoes.aoSelecionarCluster?.(g.lat, g.lng);
      });
      const marcador = new maplibregl.Marker({ element: el, anchor: "center" })
        .setLngLat([g.lng, g.lat])
        .addTo(map);
      marcadores.push(marcador);
    }

    for (const p of soltas) {
      const titulo = `Parada ${p.ordem} · ${p.cliente} · ${PINOS[p.estado].rotulo}`;
      const el = criarElementoPino({
        chave: p.id,
        ordem: p.ordem,
        estado: p.estado,
        titulo,
        selecionado: p.id === dados.selecionadaId,
      });
      el.addEventListener("click", (ev) => {
        ev.stopPropagation();
        opcoes.aoSelecionarParada(p.id);
      });
      const marcador = new maplibregl.Marker({ element: el, anchor: "bottom" })
        .setLngLat([p.lng, p.lat])
        .addTo(map);
      marcadores.push(marcador);
    }

    if (dados.motorista) {
      const el = criarElementoMotorista(dados.motorista.titulo);
      const marcador = new maplibregl.Marker({ element: el, anchor: "center" })
        .setLngLat([dados.motorista.lng, dados.motorista.lat])
        .addTo(map);
      marcadores.push(marcador);
    }
  }

  function pontosDaCargaSelecionada() {
    return dados.paradas.filter((p) => p.cargaId === dados.cargaSelecionadaId);
  }

  function enquadrarRotaInterno(padding?: { top: number; bottom: number; left: number; right: number }) {
    const bounds = dados.rota
      ? limitesDosPontos(dados.rota.geometria.map(([lng, lat]) => ({ lng: lng!, lat: lat! })))
      : limitesDosPontos(pontosDaCargaSelecionada());
    if (!bounds) return;
    const pad = padding ?? padraoDePadding(opcoes.container);
    opcoes.container.dataset.ultimoPadding = JSON.stringify({
      pad,
      largura: opcoes.container.clientWidth,
      altura: opcoes.container.clientHeight,
    });
    map.fitBounds(bounds, {
      padding: pad,
      duration: 0,
      maxZoom: 15,
    });
  }

  function enquadrarTudoInterno(padding?: { top: number; bottom: number; left: number; right: number }) {
    const bounds = limitesDosPontos(dados.paradas);
    if (!bounds) return;
    map.fitBounds(bounds, {
      padding: padding ?? padraoDePadding(opcoes.container),
      duration: 0,
      // A visão geral existe para mostrar agrupamento: abaixo do limiar de
      // cluster (<=9) para os pinos vizinhos se agruparem de verdade.
      maxZoom: 8,
    });
  }

  map.on("load", () => {
    if (destruido) return;
    estiloCarregado = true;
    atualizarRotaNoEstilo();
    renderizarMarcadores();
    enquadrarRotaInterno();
  });

  map.once("idle", () => {
    if (destruido || pronto) return;
    pronto = true;
    if (timer) clearTimeout(timer);
    opcoes.aoPronto?.();
  });

  map.on("zoomend", () => {
    opcoes.container.dataset.zoom = map.getZoom().toFixed(2);
    renderizarMarcadores();
  });
  map.on("load", () => {
    opcoes.container.dataset.zoom = map.getZoom().toFixed(2);
  });

  map.on("dragstart", () => {
    usuarioMexeu = true;
  });

  // O container pode ganhar a altura final depois do `load` (flex/grid no
  // mobile). Sem isto o primeiro fitBounds enquadra uma área errada e o mapa
  // fica em zoom de região; o observador corrige até o operador mexer.
  const observador = new ResizeObserver(() => {
    if (destruido) return;
    map.resize();
    if (estiloCarregado && !usuarioMexeu) enquadrarRotaInterno();
  });
  observador.observe(opcoes.container);

  timer = setTimeout(() => {
    if (!pronto && !destruido) {
      opcoes.aoErro?.(new Error("maplibre_tempo_esgotado"));
    }
  }, 30_000);

  return {
    provedorId: opcoes.provedor.id,
    focarParada(id, padding) {
      const p = dados.paradas.find((x) => x.id === id);
      if (!p) return;
      usuarioMexeu = true;
      map.easeTo({
        center: [p.lng, p.lat],
        zoom: Math.max(map.getZoom(), 14),
        padding: padding ?? { top: 0, bottom: 0, left: 0, right: 0 },
        duration: 450,
      });
    },
    enquadrarRota(padding) {
      usuarioMexeu = false;
      enquadrarRotaInterno(padding);
    },
    enquadrarTudo(padding) {
      usuarioMexeu = true;
      enquadrarTudoInterno(padding);
    },
    zoomIn() {
      usuarioMexeu = true;
      map.zoomIn({ duration: 250 });
    },
    zoomOut() {
      usuarioMexeu = true;
      map.zoomOut({ duration: 250 });
    },
    definirDados(novos) {
      dados = novos;
      if (!estiloCarregado) return;
      atualizarRotaNoEstilo();
      renderizarMarcadores();
    },
    definirVisibilidade(nova) {
      visibilidade = nova;
      atualizarRotaNoEstilo();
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
