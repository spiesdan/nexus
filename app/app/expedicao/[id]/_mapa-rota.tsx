"use client";

import * as React from "react";
import type { Map as MapaMaplibre, Marker as MarcadorMaplibre } from "maplibre-gl";

import "maplibre-gl/dist/maplibre-gl.css";

import { useT } from "@/hooks/i18n/useT";
import { comoMoeda } from "@/lib/format/moeda";
import { limitesDe, linhaDeRota, poligonoDePrecisao } from "@/lib/mapas/geometria";
import { CENTRO_PADRAO, estiloOsm } from "@/lib/mapas/estilo";
import { estadoDoMapaVazio } from "@/lib/expedicao/estado-do-mapa";
import type { SituacaoDoNumero } from "@/lib/rotas/entradas";
import {
  agruparParadas,
  CORES,
  type EstadoDoPino,
  htmlDaOrigem,
  htmlDoAgrupamento,
  htmlDoMotorista,
  htmlDoPino,
  instalarEstiloDosPinos,
  ORDEM_DA_LEGENDA,
  PINOS,
  rumoEntre,
  ZOOM_MAXIMO_AGRUPAMENTO,
} from "@/lib/rotas/pinos";

export interface PontoParadaMapa {
  chave: string;
  cliente: string;
  contact_id: string | null;
  endereco: string | null;
  fone: string | null;
  lat: number | null;
  lng: number | null;
  /** Posição 1-based na ordem atual. */
  ordem: number;
  estado: EstadoDoPino;
  /**
   * A entrada marcada (0311). Presente = o pino é a porta, e a `referencia`
   * ("portão azul") é o que leva até ela depois da esquina.
   */
  entrada?: { referencia: string | null; confirmacoes: number } | null;
  /**
   * Endereço sem número no cadastro. O balão diz isso para ninguém procurar
   * uma porta que o mapa não tem como achar.
   */
  semNumero?: boolean;
  /** Situação do número (casa, km ou sem número), já resolvida pelo chamador. */
  situacaoNumero?: SituacaoDoNumero;
  /** Veículo responsável (distribuição por veículo) — aparece no balão. */
  veiculoRotulo?: string | null;
  /** Precisão do PINO: confirmada (borda sólida) × aproximada (borda tracejada). */
  precisao?: "confirmada" | "aproximada";
  /** Fonte e desvio do pino — o balão diz "Porta · 6 m" no CNEFE. */
  geo_fonte?: string | null;
  geo_precisao_m?: number | null;
  pedidos: { order_id: string; numero: number; total_cents: number; status: string }[];
}

/** Uma rota POR VEÍCULO, cada uma com a sua cor (prompt §6.1). */
export interface RotaDeVeiculoMapa {
  veiculo_id: string;
  cor: string;
  /** GeoJSON [lng,lat]. */
  geometria: number[][];
}

export interface PontoMotorista {
  lat: number;
  lng: number;
}

function esc(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/**
 * O PINO DO MAPA — gota clássica com a ponta no endereço.
 *
 * A v2 (spec `Shared/nexus-rotas/pinos-v2.md`) tirou o roxo da fila, deu à
 * próxima o maior tamanho e o pulso, e pôs o estado também em SÍMBOLO (✓ ! ?)
 * e em selo — cor sozinha não diz nada a quem é daltônico e some no sol. O
 * desenho e os tokens vivem em `lib/rotas/pinos.ts`, a fonte única que o teste
 * de contraste importa; aqui só se posiciona o nó.
 *
 * O marcador continua HTML nosso (`element` do `Marker`): o MapLibre decide
 * ONDE o nó fica, não como ele é. A gota foi mantida de propósito — em zoom de
 * rua, círculo não aponta para o lugar.
 */

/** O que é redesenhado a cada mudança de dado — uma fonte/camada por entrada. */
interface CamadasDoMapa {
  marcadores: MarcadorMaplibre[];
  fontes: string[];
  camadas: string[];
}

/**
 * MAPA DA ROTA — MapLibre GL JS: geometria pelas ruas (OSRM), marcadores
 * numerados com estado (número + símbolo + cor + tooltip, nunca só cor),
 * origem, motorista ao vivo, rastro realizado e modo "marcar no mapa".
 *
 * ═══ POR QUE MAPLIBRE, E O QUE ISSO CUSTOU ═══════════════════════════════
 *
 * A primeira versão deste mapa usava Leaflet, e o ADR-0002 registrou aquela
 * escolha. O dono do produto decidiu trocar por MapLibre — a mesma família de
 * licença (BSD), o mesmo tile do OSM, sem chave e sem custo — e o ADR-0003
 * substitui o 0002 com o motivo e o inventário do que foi reescrito.
 *
 * O que NÃO mudou, porque foi pago com defeito medido em operação:
 *
 *   - enquadramento que não briga com o dedo do motorista (`refArrastou`);
 *   - `ResizeObserver` que corrige o mapa nascido com altura 0;
 *   - popup com as ações de entrega;
 *   - pino arrastável do modo "marcar no mapa";
 *   - "você está aqui" como ponto azul com anel, não caminhãozinho.
 *
 * O que mudou é a FORMA de desenhar: linha virou fonte GeoJSON + camada (o
 * `line-dasharray` do MapLibre é medido em MÚLTIPLOS DA ESPESSURA, não em
 * pixels — 3px de espessura com `[2,2]` desenha traço de 6px), e o círculo de
 * precisão do GPS, que o Leaflet desenhava por projeção, virou polígono em
 * metros calculado em `lib/mapas/geometria.ts` e testado sem browser.
 *
 * Na CABINE (0292) ele é o aplicativo: ocupa a tela toda, não tem botão de
 * zoom (o gesto é pinça, como em qualquer app de mapa) e a posição do
 * motorista é o ponto azul de sempre — anel branco, sem caminhãozinho.
 */
export function MapaRota({
  paradas,
  geometria,
  rotas,
  origem,
  motorista,
  rastro,
  navegacao,
  altura,
  modoMarcar,
  pinoPendente,
  aoClicarMapa,
  aoAcaoParada,
  aoSelecionar,
  selecionada,
  sobreposicao,
  imersivo = false,
  seguir = false,
  aoArrastar,
  foco,
  esticar = false,
  paddingDoEnquadramento,
  recentralizarNonce = 0,
  focoDeRua = null,
  maxZoomDoEnquadramento = 14,
  semLegenda = false,
}: {
  paradas: PontoParadaMapa[];
  /** GeoJSON [lng,lat] da rota planejada (caminho único/legado). */
  geometria: number[][];
  /**
   * Distribuição por veículo: quando presente, cada rota é desenhada com a
   * cor do seu veículo e `geometria` não é usada — duas linhas para a mesma
   * rua confundiriam qual motorista passa ali.
   */
  rotas?: RotaDeVeiculoMapa[];
  origem: { lat: number; lng: number; endereco: string | null } | null;
  motorista: PontoMotorista | null;
  /** Rastro realizado [[lat,lng]...]. */
  rastro: [number, number][];
  /** Traçado da navegação até a próxima parada (GeoJSON [lng,lat]), se houver. */
  navegacao?: number[][];
  altura?: string;
  /** No painel: estica até a altura da lista (piso 50vh, teto 720px). */
  esticar?: boolean;
  modoMarcar: boolean;
  /** Pino pendente (aguardando confirmação — ainda NÃO salvo). */
  pinoPendente: { lat: number; lng: number } | null;
  aoClicarMapa: (lat: number, lng: number) => void;
  aoAcaoParada: (chave: string, acao: "cheguei" | "entregue") => void;
  aoSelecionar?: (chave: string) => void;
  selecionada?: string | null;
  // Conteúdo flutuante sobre o mapa (distância, tempo, legenda). Fica DENTRO
  // do contêiner do mapa para não escorregar para cima da legenda abaixo dele;
  // `pointer-events-none` no invólucro garante que o mapa continue clicável.
  // Em `//` e não em JSDoc de propósito: o leitor de stacking context
  // (tests/unit/mapas-em-contexto-de-stack.test.ts) remove comentários por
  // regex e um bloco `/** ... */` aqui fazia a remoção engolir o
  // `ref={refCaixa}` mais abaixo, reprovando o teste sem defeito nenhum.
  sobreposicao?: React.ReactNode;
  /**
   * Tela cheia (0292 — cabine do entregador): sem canto arredondado nem borda,
   * porque o mapa é o fundo da tela e não um cartão dentro dela.
   */
  imersivo?: boolean;
  /**
   * Modo "seguindo você": a cada posição nova do GPS o mapa centraliza no
   * motorista, no zoom de rua. É o comportamento de app de navegação — e é
   * DESLIGADO quando o dedo arrasta o mapa, senão o mapa briga com quem olha
   * outra parte da rota.
   */
  seguir?: boolean;
  /** O dedo arrastou o mapa: quem chamou desliga o modo "seguindo você". */
  aoArrastar?: () => void;
  /**
   * Pedido explícito de foco na parada, com um nonce. O clique da lista usa
   * isto para centralizar MESMO quando a parada já era a selecionada (a carga
   * abre com a primeira parada selecionada; sem o nonce, clicar nela não move).
   */
  foco?: { chave: string; nonce: number } | null;
  /** Padding do enquadramento da rota (cabine: reserva topo e o cartão). */
  paddingDoEnquadramento?: { top: number; bottom: number; left: number; right: number };
  /** Muda para pedir "Ver rota inteira": limpa o arrasto e reenquadra os alvos. */
  recentralizarNonce?: number;
  /** "Ver ruas": foco de câmera em um ponto, em zoom de rua (≥16), sem OSRM. */
  focoDeRua?: { nonce: number; lat: number; lng: number } | null;
  /** Teto de zoom no fitBounds (cabine: 14 para mostrar a rota inteira). */
  maxZoomDoEnquadramento?: number;
  /** Cabine: sem legenda interna < 12px (o roteiro/lista é a fonte textual). */
  semLegenda?: boolean;
}) {
  const t = useT();
  const refCaixa = React.useRef<HTMLDivElement>(null);
  const refMapa = React.useRef<MapaMaplibre | null>(null);
  /** O módulo já importado — o desenho é síncrono depois da primeira carga. */
  const refLib = React.useRef<typeof import("maplibre-gl") | null>(null);
  const refCamadas = React.useRef<CamadasDoMapa>({ marcadores: [], fontes: [], camadas: [] });
  /**
   * O balão aberto sobrevive ao redesenho. A seleção (e qualquer polling)
   * recria os marcadores; sem isto o `Marker.remove()` fecha o popup ~600 ms
   * depois do clique — regressão de UX medida no QA do #1130. Guardamos a
   * chave e reabrimos o popup do marcador novo com o conteúdo atualizado.
   */
  const refPopupAberto = React.useRef<string | null>(null);
  const refPopupAtual = React.useRef<InstanceType<typeof import("maplibre-gl").Popup> | null>(null);
  const refRedesenhando = React.useRef(false);
  /** Marcadores por chave — o clique da lista precisa achar o pino do pedido. */
  const refMarcadores = React.useRef(new Map<string, MarcadorMaplibre>());
  /** Só uma TROCA de seleção voa; o primeiro render (seleção de carga) não. */
  const refSelecaoVista = React.useRef<string | null | undefined>(undefined);
  /**
   * O mapa nasceu escondido (celular na aba Lista)? No primeiro crescimento
   * ele precisa centralizar na parada já escolhida — o `flyTo` feito com
   * largura 0 não tem para onde projetar, e ao trocar para Mapa o pino
   * aparecia fora do centro.
   */
  const refNasceuOculto = React.useRef(false);
  const refObservador = React.useRef<ResizeObserver | null>(null);
  // O desenho mora depois dos efeitos (regra do lint): os efeitos iniciais
  // despacham pelo ref, que a atribuição abaixo liga na função real.
  const refRedesenhar = React.useRef<(m: MapaMaplibre) => void>(() => undefined);
  /**
   * Estados escondidos pela legenda. Set novo a cada clique para o efeito de
   * redesenho disparar; o desenho lê a cópia fresca pelo `refProps`.
   */
  const [ocultos, setOcultos] = React.useState<ReadonlySet<EstadoDoPino>>(new Set());
  const refProps = React.useRef({
    paradas,
    geometria,
    rotas,
    origem,
    motorista,
    rastro,
    navegacao,
    modoMarcar,
    pinoPendente,
    aoClicarMapa,
    aoAcaoParada,
    aoSelecionar,
    selecionada,
    imersivo,
    seguir,
    aoArrastar,
    ocultos,
    paddingDoEnquadramento,
    maxZoomDoEnquadramento,
  });
  // Quem já arrastou o mapa não quer ser reenquadrado a cada dado novo. Vive em
  // ref porque o MapLibre (fora do React) escreve aqui.
  const refArrastou = React.useRef(false);
  /**
   * Geração do foco. Cada pedido de centralização invalida os passos
   * atrasados do anterior (o `jumpTo` de 450 ms e a reabertura de 1200 ms).
   * Sem isto, clicar na parada 27 logo depois da 13 deixava o timer da 13
   * saltar o mapa de volta para ela ~1,2 s depois — o pino "centralizado"
   * aparecia longe do centro 150 ms depois, como medido no critical da main.
   */
  const refGeracaoDoFoco = React.useRef(0);
  /**
   * O estilo terminou de carregar?
   *
   * `addSource`/`addLayer` antes disso LANÇAM ("Style is not done loading"), e
   * o `isStyleLoaded()` do MapLibre pode ficar `false` por um turno mesmo com
   * o estilo embutido. Em vez de adivinhar, o componente espera o evento
   * `load` uma vez e guarda a resposta — desenho pedido antes disso fica
   * pendente e sai no `load`.
   */
  const refEstiloPronto = React.useRef(false);
  const refDesenhoPendente = React.useRef(false);
  /**
   * Rumo do motorista. A prop só traz lat/lng: o rumo é o deslocamento entre a
   * posição anterior e a atual, guardado aqui para a seta não piscar para cima
   * a cada redesenho sem GPS novo. Sem deslocamento, mantém o último rumo.
   */
  const refRumoDoMotorista = React.useRef(0);
  const refMotoristaAnterior = React.useRef<PontoMotorista | null>(null);
  /**
   * Assinatura do que manda no enquadramento. Um clique na lista muda a
   * seleção e redesenha (para o pino vir à frente), mas NÃO pode reenquadrar o
   * mapa — a pessoa estava olhando um trecho. Sem isso, selecionar uma parada
   * puxava o mapa de volta para a rota inteira.
   */
  const refAssinaturaDoEnquadramento = React.useRef("");
  /** Estava agrupando no último desenho? Só redesenha ao cruzar o limiar. */
  const refAgrupando = React.useRef<boolean | null>(null);
  /** Foco pedido antes de o mapa existir (lista clicada no primeiro paint). */
  const refFocoPendente = React.useRef<string | null>(null);
  /** "Ver ruas" pedido antes de o mapa existir: aplica no `load`. */
  const refFocoDeRuaPendente = React.useRef<{ lat: number; lng: number } | null>(null);

  // O CSS do pulso é do marcador HTML: entra uma vez, no cliente.
  React.useEffect(() => {
    instalarEstiloDosPinos();
  }, []);

  // Props frescas para os callbacks do mapa (ele vive fora do React).
  // Em efeito, não no render: escrever ref no render quebra a atualização.
  React.useEffect(() => {
    refProps.current = {
      paradas,
      geometria,
      rotas,
      origem,
      motorista,
      rastro,
      navegacao,
      modoMarcar,
      pinoPendente,
      aoClicarMapa,
      aoAcaoParada,
      aoSelecionar,
      selecionada,
      imersivo,
      seguir,
      aoArrastar,
      ocultos,
      paddingDoEnquadramento,
      maxZoomDoEnquadramento,
    };
  });

  /**
   * Centro e zoom no DOM, para o gate medir sem tocar em API interna da lib.
   * É leitura de estado do mapa, não um controle: o atributo é reescrito no
   * `move` (durante o voo e no salto) e serve ao e2e e à depuração.
   */
  function publicarCamera(m: MapaMaplibre) {
    const caixa = refCaixa.current;
    if (!caixa) return;
    const centro = m.getCenter();
    caixa.dataset.centro = `${centro.lng.toFixed(6)},${centro.lat.toFixed(6)}`;
    caixa.dataset.zoom = m.getZoom().toFixed(3);
  }

  /**
   * Leva a câmera ao pino da parada, abre o balão e devolve o centro depois
   * do ajuste automático do popup. Sem coordenada não há pino: não mexe.
   */
  function focarNaParada(chave: string) {
    const p = refProps.current.paradas.find((parada) => parada.chave === chave);
    if (!p) return;
    // Qualquer pedido de foco cancela os passos atrasados do anterior — até
    // quando a parada escolhida não tem pino e o mapa não deve mexer.
    const geracao = ++refGeracaoDoFoco.current;
    if (p.lat == null || p.lng == null) return;
    const m = refMapa.current;
    if (!m) {
      // A lista já está na tela antes de o MapLibre terminar de nascer; o
      // clique não pode ser perdido. O `load` aplica o foco pendente.
      refFocoPendente.current = chave;
      return;
    }

    // O clique é intenção do usuário: a partir daqui um resize/primeiro
    // tamanho não pode refazer `fitBounds` por cima do voo. Sem isto, o
    // primeiro crescimento do contêiner reenquadrava a carga inteira depois
    // do clique e deixava o pino a ~100 px do centro.
    refArrastou.current = true;

    const reduzirMovimento =
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches === true;
    const centro: [number, number] = [p.lng, p.lat];
    const zoom = Math.max(m.getZoom(), 15);

    const abrirPopup = () => {
      if (refMapa.current !== m || refGeracaoDoFoco.current !== geracao) return;
      const marcador = refMarcadores.current.get(chave);
      const popup = marcador?.getPopup();
      if (popup && !popup.isOpen()) marcador?.togglePopup();
      window.setTimeout(() => {
        if (refMapa.current !== m || refGeracaoDoFoco.current !== geracao) return;
        m.jumpTo({ center: centro, zoom });
        publicarCamera(m);
      }, 450);
    };

    if (reduzirMovimento) {
      if (refCaixa.current) refCaixa.current.dataset.movimento = "salto";
      m.jumpTo({ center: centro, zoom });
      publicarCamera(m);
      window.setTimeout(abrirPopup, 600);
      return;
    }
    if (refCaixa.current) refCaixa.current.dataset.movimento = "voo";
    m.flyTo({ center: centro, zoom, duration: 700, essential: true });
    m.once("moveend", abrirPopup);
    window.setTimeout(abrirPopup, 1200);
  }

  function limparCamadas(m: MapaMaplibre) {
    const { marcadores, fontes, camadas } = refCamadas.current;
    refRedesenhando.current = true;
    for (const marcador of marcadores) marcador.remove();
    refRedesenhando.current = false;
    // Camada antes de fonte: o MapLibre recusa remover fonte em uso.
    for (const id of camadas) if (m.getLayer(id)) m.removeLayer(id);
    for (const id of fontes) if (m.getSource(id)) m.removeSource(id);
    refCamadas.current = { marcadores: [], fontes: [], camadas: [] };
    refMarcadores.current.clear();
  }

  function redesenharCamadas(m: MapaMaplibre) {
    if (!refEstiloPronto.current) {
      refDesenhoPendente.current = true;
      return;
    }
    const lib = refLib.current;
    if (!lib) return;
    const {
      paradas: ps,
      geometria: geo,
      rotas: rotasVeiculo,
      origem: ori,
      motorista: mot,
      rastro: ras,
      navegacao: nav,
      pinoPendente: pino,
      aoSelecionar: aoSel,
      selecionada: sel,
      seguir: seguindo,
      ocultos: escondidos,
      paddingDoEnquadramento: padding,
      maxZoomDoEnquadramento: maxZoomFit,
    } = refProps.current;
    // A chave do balão aberto precisa ser lida ANTES da limpeza: o remove()
    // dispara `close` em cada popup.
    const popupAberto = refPopupAberto.current;
    limparCamadas(m);
    // O `close` da remoção não pode apagar a intenção de manter o balão; se
    // ele disparar depois da limpeza (ordem do MapLibre), restaura a chave.
    if (popupAberto) refPopupAberto.current = popupAberto;
    // Acumuladores locais: o ref é um só, e cada camada nova precisa entrar
    // nele para o próximo desenho conseguir limpar.
    const fonte = (id: string) => {
      refCamadas.current.fontes.push(id);
      return id;
    };
    const camada = (id: string) => {
      refCamadas.current.camadas.push(id);
      return id;
    };
    const comCoord = ps.filter((p) => p.lat != null && p.lng != null);

    /**
     * A linha da rota: contorno branco embaixo, cor em cima.
     *
     * Duas camadas, não uma: é o desenho de app de navegação (o contorno separa
     * a linha do mapa em rua clara, onde uma linha fina colorida some). A
     * ordem de inserção é a ordem de pintura no MapLibre — branco primeiro.
     */
    const desenharLinha = (
      id: string,
      coords: number[][],
      opcoes: { cor: string; halo: number; espessura: number; tracejado?: boolean },
    ) => {
      const feature = linhaDeRota(coords);
      if (!feature) return; // menos de dois pontos: nada a desenhar
      m.addSource(fonte(id), { type: "geojson", data: feature });
      m.addLayer({
        id: camada(`${id}-halo`),
        type: "line",
        source: id,
        layout: { "line-cap": "round", "line-join": "round" },
        paint: { "line-color": CORES.branco, "line-width": opcoes.halo, "line-opacity": 0.95 },
      });
      m.addLayer({
        id: camada(`${id}-cor`),
        type: "line",
        source: `${id}`,
        layout: { "line-cap": "round", "line-join": "round" },
        paint: {
          "line-color": opcoes.cor,
          "line-width": opcoes.espessura,
          "line-opacity": 0.95,
          // No MapLibre o tracejado é medido em múltiplos da espessura da
          // linha. 3px de espessura com [2,2] = traço de 6px, que é o mesmo
          // desenho que o Leaflet fazia com dashArray "6 6".
          ...(opcoes.tracejado ? { "line-dasharray": [2, 2] } : {}),
        },
      });
    };

    // ─── A ROTA COM CONTORNO BRANCO ────────────────────────────────────────
    const tracados =
      rotasVeiculo && rotasVeiculo.length > 0
        ? rotasVeiculo.map((r) => ({ cor: r.cor, geometria: r.geometria }))
        : [{ cor: CORES.rotaLegado, geometria: geo }];
    tracados.forEach((tracado, i) => {
      desenharLinha(`rota-${i}`, tracado.geometria, {
        cor: tracado.cor,
        halo: 9,
        espessura: 5,
      });
    });
    // Rastro realizado: o trecho JÁ PERCORRIDO em verde (spec v2). Vem DEPOIS
    // da rota planejada para pintar por cima dela — é o que aconteceu, não o
    // que foi planejado. O contorno branco é removido para o verde não clarear.
    if (ras.length > 1) {
      desenharLinha(
        "rastro",
        ras.map(([lat, lng]) => [lng, lat]),
        {
          cor: CORES.rastroPercorrido,
          halo: 0,
          espessura: 4,
        },
      );
      const haloRastro = m.getLayer("rastro-halo");
      if (haloRastro) m.removeLayer("rastro-halo");
    }
    // ─── A ROTA DA NAVEGAÇÃO (até a próxima parada) ──────────────────────
    //
    // Azul, por cima da rota planejada: é a linha que o motorista está
    // seguindo AGORA. O mesmo contorno branco da rota, para não sumir no mapa.
    if (nav && nav.length > 1) {
      desenharLinha("navegacao", nav, { cor: CORES.navegacao, halo: 10, espessura: 6 });
    }

    /** Cria um marcador HTML nosso ancorado pela PONTA do pino. */
    const criarMarcador = (
      lng: number,
      lat: number,
      html: string,
      opcoes?: { arrastavel?: boolean; centro?: boolean; semEventos?: boolean },
    ): MarcadorMaplibre => {
      const elemento = document.createElement("div");
      elemento.innerHTML = html;
      // A ORDEM DE EMPILHAMENTO VIVE NO MARCADOR, NÃO NO DESENHO.
      //
      // O MapLibre põe `transform` no elemento do marcador, e transform cria
      // stacking context: um `z-index` no nosso div interno vale só dentro
      // dele — não sobe a próxima acima das outras. O z do desenho é copiado
      // para o marcador, que é o irmão que disputa a pilha do mapa.
      const desenho = elemento.firstElementChild as HTMLElement | null;
      if (desenho?.style.zIndex) elemento.style.zIndex = desenho.style.zIndex;
      // O pino é DOM: sem isto o clique atravessa o desenho e cai no canvas.
      elemento.style.cursor = opcoes?.semEventos ? "default" : "pointer";
      if (opcoes?.semEventos) elemento.style.pointerEvents = "none";
      const marcador = new lib.Marker({
        element: elemento,
        anchor: opcoes?.centro ? "center" : "bottom",
        draggable: opcoes?.arrastavel ?? false,
      })
        .setLngLat([lng, lat])
        .addTo(m);
      refCamadas.current.marcadores.push(marcador);
      return marcador;
    };

    /**
     * O balão do marcador.
     *
     * `offset` negativo em Y sobe o balão acima do pino (o pino tem 44px de
     * altura). O `maxWidth` é o que impede o balão de virar uma faixa de 600px
     * com o endereço inteiro numa linha só.
     */
    const novoBaliao = (html: string, deslocamento: number) =>
      new lib.Popup({
        offset: [0, -deslocamento],
        maxWidth: "280px",
        closeButton: true,
        // O clique/teclado na lista não pode perder o foco para o balão: quem
        // navega por teclado continua no item e pode seguir para o próximo.
        focusAfterOpen: false,
      }).setHTML(html);

    if (ori) {
      const marcador = criarMarcador(ori.lng, ori.lat, htmlDaOrigem(t("Origem")), {
        centro: true,
      });
      marcador.setPopup(
        novoBaliao(
          `<b>${esc(t("Origem"))}</b>${ori.endereco ? `<br>${esc(ori.endereco)}` : ""}`,
          26,
        ),
      );
    }

    // ─── AGRUPAMENTO: SÓ LONGE, NUNCA A PRÓXIMA ───────────────────────────
    //
    // Em zoom de rua (≥ 11) cada parada mostra a sua ordem. Longe, duas ou
    // mais paradas na mesma célula viram uma pílula com a contagem; a próxima e
    // a selecionada ficam sempre soltas, porque são o que o olho procura.
    // A conta é pura (`agruparParadas`) e testada sem mapa.
    const zoomAtual = m.getZoom();
    const agrupando = zoomAtual <= ZOOM_MAXIMO_AGRUPAMENTO;
    refAgrupando.current = agrupando;
    const { soltas, grupos } = agruparParadas(ps, zoomAtual, escondidos, sel);
    for (const grupo of grupos) {
      const cor = PINOS[grupo.piorEstado].cor;
      const titulo = `${grupo.quantidade} ${t("paradas nesta área")}`;
      const marcador = criarMarcador(
        grupo.lng,
        grupo.lat,
        htmlDoAgrupamento(grupo.quantidade, cor, titulo),
        { centro: true },
      );
      // Tocar no grupo aproxima: é o gesto que todo mapa de entrega usa.
      marcador.getElement()?.addEventListener("click", (evento) => {
        evento.stopPropagation();
        m.easeTo({ center: [grupo.lng, grupo.lat], zoom: Math.min(zoomAtual + 2, 12) });
      });
    }

    for (const p of soltas) {
      const destaque = p.estado === "proxima";
      const selecionado = p.chave === sel;
      const valor = p.pedidos.reduce((s, x) => s + x.total_cents, 0);
      const pedidosHtml = p.pedidos
        .map((x) => `#${x.numero} · ${esc(comoMoeda(x.total_cents, "BRL"))}`)
        .join("<br>");
      const botoes =
        p.estado === "entregue" || p.estado === "problema"
          ? ""
          : `<div style="margin-top:6px;display:flex;gap:6px">` +
            `<button data-chave="${esc(p.chave)}" data-acao="cheguei" style="background:${PINOS.atendimento.cor};color:${CORES.branco};border:0;border-radius:4px;padding:4px 8px;font-size:12px">${esc(t("Cheguei"))}</button>` +
            `<button data-chave="${esc(p.chave)}" data-acao="entregue" style="background:${PINOS.entregue.cor};color:${CORES.branco};border:0;border-radius:4px;padding:4px 8px;font-size:12px">${esc(t("Entregue"))}</button>` +
            `</div>`;
      const marcador = criarMarcador(
        p.lng as number,
        p.lat as number,
        htmlDoPino({
          estado: p.estado,
          numero: p.ordem,
          titulo: `#${p.ordem} ${p.cliente}`,
          chave: p.chave,
          destaque,
          selecionado,
          precisao: p.precisao,
        }),
      );
      refMarcadores.current.set(p.chave, marcador);
      marcador.getElement()?.addEventListener("click", () => aoSel?.(p.chave));
      const popup = novoBaliao(
        `<b>#${p.ordem} ${esc(p.cliente)}</b>` +
          (p.endereco ? `<br>${esc(p.endereco)}` : "") +
          (p.geo_fonte === "cnefe"
            ? `<br><span style="color:${PINOS.entregue.cor}">${esc(t("Porta"))}${
                p.geo_precisao_m != null ? ` · ${Math.round(p.geo_precisao_m)} m` : ""
              }</span>`
            : "") +
          (p.entrada
            ? `<br><span style="color:${PINOS.entregue.cor}">${esc(t("Entrada marcada"))}${
                p.entrada.referencia ? ` · ${esc(p.entrada.referencia)}` : ""
              }</span>`
            : p.situacaoNumero === "km"
              ? `<br><span style="color:${PINOS.atendimento.cor}">${esc(t("Marco de km"))}</span>`
              : p.semNumero
                ? `<br><span style="color:${PINOS.atendimento.cor}">${esc(t("Sem número no cadastro"))}</span>`
                : "") +
          (p.veiculoRotulo ? `<br><b>${esc(p.veiculoRotulo)}</b>` : "") +
          (p.fone ? `<br>${esc(p.fone)}` : "") +
          `<br>${pedidosHtml}` +
          `<br><b>${esc(comoMoeda(valor, "BRL"))}</b>` +
          botoes,
        destaque || selecionado ? 58 : 50,
      );
      // O balão do MapLibre é criado no clique e destruído no fechar; o botão
      // é DOM novo a cada abertura, então o ouvinte é ligado no `open` (uma
      // vez por abertura). Delegar no contêiner do mapa não serviria: o balão
      // vive em outro nó da árvore.
      popup.on("open", () => {
        refPopupAberto.current = p.chave;
        refPopupAtual.current = popup;
        const el = popup.getElement();
        const btn = el?.querySelector<HTMLButtonElement>("button[data-chave][data-acao]");
        if (btn && !btn.dataset.ligado) {
          btn.dataset.ligado = "1";
          btn.addEventListener("click", () => {
            refProps.current.aoAcaoParada(
              btn.dataset.chave ?? "",
              (btn.dataset.acao ?? "cheguei") as "cheguei" | "entregue",
            );
          });
        }
      });
      popup.on("close", () => {
        // Só o popup ATUAL fecha a intenção; o close do popup antigo durante
        // um redesenho não pode apagar o balão que acabou de reabrir.
        if (!refRedesenhando.current && refPopupAtual.current === popup) {
          refPopupAtual.current = null;
          refPopupAberto.current = null;
        }
      });
      marcador.setPopup(popup);
      // Reabre o balão que estava aberto antes do redesenho. `limparCamadas`
      // marcou `refRedesenhando`, então o `close` da remoção não apagou a
      // chave; aqui o marcador novo recebe o conteúdo atualizado.
      if (popupAberto === p.chave) marcador.togglePopup();
    }
    if (mot) {
      // ─── O MOTORISTA É OUTRO OBJETO ──────────────────────────────────────
      //
      // Não é um pino da rota: é um círculo branco com seta de rumo, a
      // convenção de mapa logístico (Mapbox/Onfleet). O rumo vem do
      // deslocamento entre a posição anterior e esta; sem deslocamento, a seta
      // mantém o último rumo em vez de piscar para cima.
      const rumo = refMotoristaAnterior.current
        ? rumoEntre(refMotoristaAnterior.current, mot)
        : null;
      if (rumo != null) refRumoDoMotorista.current = rumo;
      refMotoristaAnterior.current = { lat: mot.lat, lng: mot.lng };

      const precisao = poligonoDePrecisao(mot.lat, mot.lng, 60);
      if (precisao) {
        m.addSource(fonte("precisao"), { type: "geojson", data: precisao });
        m.addLayer({
          id: camada("precisao-fill"),
          type: "fill",
          source: "precisao",
          paint: { "fill-color": CORES.precisao, "fill-opacity": 0.12 },
        });
        m.addLayer({
          id: camada("precisao-borda"),
          type: "line",
          source: "precisao",
          paint: { "line-color": CORES.precisao, "line-width": 1, "line-opacity": 0.45 },
        });
      }
      criarMarcador(
        mot.lng,
        mot.lat,
        htmlDoMotorista(t("Você está aqui"), refRumoDoMotorista.current),
        { centro: true, semEventos: true },
      );
    }
    // Pino pendente: o clique virou alfinete laranja (arrastável) — a
    // posição só vale depois do Confirmar. Sem isso, "marcar no mapa"
    // parecia não fazer nada.
    if (pino) {
      const marcador = criarMarcador(
        pino.lng,
        pino.lat,
        htmlDoPino({
          estado: "pendente",
          numero: "",
          titulo: t("Posição marcada — arraste para ajustar"),
          cor: CORES.pinoPendente,
          conteudo: `<span style="width:8px;height:8px;border-radius:50%;background:${CORES.branco};display:block"></span>`,
        }),
        { arrastavel: true },
      );
      marcador.on("dragend", () => {
        const { lat, lng } = marcador.getLngLat();
        refProps.current.aoClicarMapa(lat, lng);
      });
    }
    // Alvos do enquadramento: paradas com coordenada + origem. O motorista e
    // a linha de navegação NÃO entram — um ping de GPS não pode reenquadrar o
    // mapa (AC-05); seguir o motorista é só em navegação ativa/"Centralizar".
    const todos: [number, number][] = [
      ...comCoord.map((p) => [p.lng as number, p.lat as number] as [number, number]),
      ...(ori ? [[ori.lng, ori.lat] as [number, number]] : []),
    ];
    const pad = padding ?? { top: 30, bottom: 30, left: 30, right: 30 };
    // ─── QUEM MANDA NO ENQUADRAMENTO ───────────────────────────────────────
    //
    // 1. "seguindo você" ligado → centraliza no motorista, zoom de rua. É o
    //    modo de navegação: a cada ping o mapa acompanha.
    // 2. ninguém arrastou ainda → enquadra a rota inteira (o primeiro olhar
    //    precisa mostrar o dia, não só a esquina).
    // 3. arrastou → NÃO mexe. Antes cada atualização de GPS reenquadrava a
    //    rota e o mapa puxava o dedo de volta; quem quisesse conferir um
    //    trecho não conseguia.
    const assinatura =
      todos.map(([lng, lat]) => `${lng.toFixed(6)},${lat.toFixed(6)}`).join("|") +
      `|p:${pad.top},${pad.bottom},${pad.left},${pad.right}|z:${maxZoomFit}`;
    const mudouOAlvo = assinatura !== refAssinaturaDoEnquadramento.current;
    refAssinaturaDoEnquadramento.current = assinatura;
    const reduzirMovimento =
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches === true;
    if (seguindo && mot) {
      m.easeTo({
        center: [mot.lng, mot.lat],
        zoom: Math.max(m.getZoom(), 16),
        ...(reduzirMovimento ? { duration: 0 } : {}),
      });
    } else if (!refArrastou.current && mudouOAlvo) {
      // Só reenquadra quando o ALVO mudou. Selecionar uma parada ou filtrar a
      // legenda redesenha (para o pino vir à frente) e não pode puxar o mapa
      // de volta para a rota inteira.
      const caixa = limitesDe(todos);
      if (caixa) {
        m.fitBounds(caixa, {
          padding: pad,
          maxZoom: maxZoomFit,
          ...(reduzirMovimento ? { duration: 0 } : {}),
        });
      }
    }
  }

  // ─── O DESPACHO VEM ANTES DA CRIAÇÃO DO MAPA, E ISSO É DE PROPÓSITO ───────
  //
  // Efeitos rodam na ordem em que aparecem. Este TEM de vir antes do efeito que
  // cria o mapa: quando ele era declarado depois, o mapa nascia chamando o
  // `refRedesenhar` ainda VAZIO (uma função no-op) e só desenhava porque o
  // `await import(...)` cede o turno e deixava os efeitos seguintes rodarem
  // antes. Correção acidental: bastava um dia o import vir do cache de módulo
  // para o mapa abrir sem pino, sem rota e sem "você está aqui".
  React.useEffect(() => {
    refRedesenhar.current = (m: MapaMaplibre) => redesenharCamadas(m);
  });

  // Mapa nasce uma vez; camadas são redesenhadas a cada mudança.
  React.useEffect(() => {
    let cancelado = false;
    (async () => {
      const modulo = await import("maplibre-gl");
      const lib =
        (modulo as unknown as { default?: typeof import("maplibre-gl") }).default ?? modulo;
      if (cancelado || !refCaixa.current || refMapa.current) return;
      refLib.current = lib;
      // ─── WORKER DO MAPLIBRE: EM NEXT.JS, O CAMINHO É O DO PUBLIC ───────────
      //
      // O MapLibre resolve o worker a partir de `import.meta.url` do bundle,
      // que num build Next/Turbopack aponta para um chunk sem o worker ao lado.
      // Sem isto, o console enche de "Worker failed to load" e as rotas (GeoJSON)
      // não pintam — o worker é quem indexa os tiles e desenha as camadas.
      // Copiar `maplibre-gl-worker.mjs` para `public/` e apontar `setWorkerUrl`
      // resolve: o Next serve `/maplibre-gl-worker.mjs` com MIME correto.
      lib.setWorkerUrl("/maplibre-gl-worker.mjs");
      const mapa = new lib.Map({
        container: refCaixa.current,
        // O estilo é inline (raster do OSM): sem `style.json` remoto, sem
        // chave, sem requisição extra no boot do mapa.
        style: estiloOsm(),
        center: [CENTRO_PADRAO.lng, CENTRO_PADRAO.lat],
        zoom: CENTRO_PADRAO.zoom,
        minZoom: 3,
        maxZoom: 19,
        // `compact` recolhe a atribuição num "ⓘ" no celular, onde ela cobria
        // a faixa de distância/tempo. Na cabine (imersivo) o controle some:
        // o crédito único fica no rodapé do cartão, acima da folha (AC-23).
        attributionControl: imersivo ? false : { compact: true },
      });
      // Gesto de rotação não existe em mapa de entrega e só atrapalha: o dedo
      // apoiado no celular gira o mapa sem querer e a rota sai de prumo.
      mapa.dragRotate.disable();
      mapa.touchZoomRotate.disableRotation();
      if (!refProps.current.imersivo) {
        // Na cabine o zoom é PINÇA — é o gesto de todo app de mapa no celular,
        // e um par de botões flutuando sobre a rota só tapa o desenho. No
        // painel, onde se usa mouse, o controle continua onde sempre esteve.
        mapa.addControl(new lib.NavigationControl({ showCompass: false }), "top-left");
      }
      mapa.on("click", (e) => {
        if (refProps.current.modoMarcar) refProps.current.aoClicarMapa(e.lngLat.lat, e.lngLat.lng);
      });
      // Arrastar o dedo é o pedido de "para de me seguir": sem isto, o próximo
      // ping do GPS puxaria o mapa de volta e o motorista não conseguiria olhar
      // um trecho da rota.
      mapa.on("dragstart", () => {
        // Arrastar também invalida o `jumpTo` atrasado de um foco anterior.
        refGeracaoDoFoco.current += 1;
        refArrastou.current = true;
        refProps.current.aoArrastar?.();
      });
      // O estilo inline ainda passa pelo pipeline do MapLibre (parse + criação
      // das fontes internas). Só a partir daqui é legal adicionar fonte.
      mapa.on("move", () => publicarCamera(mapa));
      mapa.on("load", () => {
        refEstiloPronto.current = true;
        refRedesenhar.current(mapa);
        publicarCamera(mapa);
        const pendente = refFocoPendente.current;
        if (pendente) {
          refFocoPendente.current = null;
          focarNaParada(pendente);
        }
        const ruaPendente = refFocoDeRuaPendente.current;
        if (ruaPendente) {
          refFocoDeRuaPendente.current = null;
          refArrastou.current = true;
          mapa.jumpTo({
            center: [ruaPendente.lng, ruaPendente.lat],
            zoom: Math.max(mapa.getZoom(), 16),
          });
          publicarCamera(mapa);
        }
      });
      // Agrupamento muda com o zoom: abaixo de 11 as células são recalculadas,
      // e ao cruzar o limiar o desenho troca entre pílula e pino numerado.
      // Redesenhar NÃO reenquadra (a assinatura do alvo não mudou), então o
      // gesto de pinça do motorista não é desfeito.
      mapa.on("zoomend", () => {
        const agrupandoAgora = mapa.getZoom() <= ZOOM_MAXIMO_AGRUPAMENTO;
        if (agrupandoAgora || refAgrupando.current) refRedesenhar.current(mapa);
      });
      refMapa.current = mapa;
      refNasceuOculto.current =
        !refCaixa.current ||
        refCaixa.current.clientWidth === 0 ||
        refCaixa.current.clientHeight === 0;
      if (refDesenhoPendente.current) refRedesenhar.current(mapa);
      /*
       * O celular MUDA de tamanho com a tela em uso: a barra do navegador
       * recolhe ao rolar, o teclado abre, o aparelho gira. Sem avisar o mapa,
       * ele segue desenhando no tamanho de quando nasceu e sobra faixa cinza.
       * O `ResizeObserver` avisa nos dois desenhos (painel e cabine em tela
       * cheia); é barato e não mexe em camada nenhuma.
       *
       * E, quando a caixa SAI DO ZERO, as camadas são redesenhadas. Sem isso
       * o `fitBounds` calculado com altura 0 escolhe um zoom absurdamente
       * próximo (a caixa cabia "nada"), e o mapa abre num quarteirão só mesmo
       * depois de ganhar 795px. Só o primeiro crescimento dispara: reaproveitar
       * todo resize refaria o enquadramento quando o teclado abre e apagaria o
       * zoom que a pessoa escolheu.
       */
      let jaTinhaTamanho = false;
      const caixa = refCaixa.current;
      const observador =
        typeof ResizeObserver === "undefined"
          ? null
          : new ResizeObserver(() => {
              const m = refMapa.current;
              if (!m) return;
              // Era `invalidateSize()` no Leaflet: recalcula o canvas com o
              // tamanho atual da caixa.
              m.resize();
              const tem = caixa ? caixa.clientWidth > 0 && caixa.clientHeight > 0 : false;
              if (!jaTinhaTamanho && tem) {
                jaTinhaTamanho = true;
                // O primeiro desenho pode ter enquadrado uma caixa de 0px. Aqui
                // a caixa já tem tamanho, então a assinatura é zerada para o
                // enquadramento acontecer de novo — a guarda de "não reenquadrar
                // ao selecionar/filtrar" não pode congelar o zoom errado.
                refAssinaturaDoEnquadramento.current = "";
                refRedesenhar.current(m);
                // Nasceu escondido (aba Lista no celular): o primeiro tamanho
                // real centraliza na parada já escolhida e abre o balão.
                if (refNasceuOculto.current) {
                  const sel = refProps.current.selecionada;
                  const p = refProps.current.paradas.find((parada) => parada.chave === sel);
                  if (sel && p?.lat != null && p.lng != null) {
                    m.jumpTo({ center: [p.lng, p.lat], zoom: Math.max(m.getZoom(), 15) });
                    publicarCamera(m);
                    const marcador = refMarcadores.current.get(sel);
                    const popup = marcador?.getPopup();
                    if (popup && !popup.isOpen()) marcador?.togglePopup();
                    window.requestAnimationFrame(() => {
                      if (refMapa.current !== m) return;
                      m.jumpTo({
                        center: [p.lng as number, p.lat as number],
                        zoom: Math.max(m.getZoom(), 15),
                      });
                      publicarCamera(m);
                    });
                  }
                }
              }
            });
      if (caixa && observador) observador.observe(caixa);
      refObservador.current = observador;
    })();
    return () => {
      // StrictMode monta/desmonta em dev: sem remover, a segunda montagem
      // herda o contêiner inicializado e o mapa nasce morto — clique nenhum
      // funciona. O `remove()` do MapLibre também solta o canvas WebGL, que é
      // recurso escasso no celular.
      cancelado = true;
      refObservador.current?.disconnect();
      refObservador.current = null;
      refCamadas.current = { marcadores: [], fontes: [], camadas: [] };
      refEstiloPronto.current = false;
      refDesenhoPendente.current = false;
      refMapa.current?.remove();
      refMapa.current = null;
      refLib.current = null;
    };
  }, []);

  // Redesenha quando os dados mudam (mapa já existe) — o pino pendente
  // incluso: sem ele, o clique não desenharia o alfinete.
  React.useEffect(() => {
    const m = refMapa.current;
    if (m) refRedesenhar.current(m);
  }, [
    paradas,
    geometria,
    rotas,
    origem,
    motorista,
    rastro,
    navegacao,
    pinoPendente,
    // A seleção muda a ORDEM DE EMPILHAMENTO (o clicado vem à frente); o
    // filtro da legenda decide o que existe no mapa. Nenhum dos dois reenquadra
    // — quem garante isso é a assinatura do alvo, acima.
    selecionada,
    ocultos,
    seguir,
    paddingDoEnquadramento?.top,
    paddingDoEnquadramento?.bottom,
    paddingDoEnquadramento?.left,
    paddingDoEnquadramento?.right,
    maxZoomDoEnquadramento,
  ]);

  // "Ver rota inteira" / "Centralizar em mim": reenquadra os alvos com o
  // padding reservado (topo + cartão). Não depende de mudança de dados.
  React.useEffect(() => {
    if (!recentralizarNonce) return;
    refArrastou.current = false;
    refAssinaturaDoEnquadramento.current = "";
    const m = refMapa.current;
    if (m) refRedesenhar.current(m);
  }, [recentralizarNonce]);

  // "Ver ruas": foco de câmera no ponto pedido em zoom de rua ≥16. Não
  // recria o mapa, não altera camadas, não chama o OSRM. Marca arrasto manual
  // para o próximo redesenho não puxar a câmera para a rota inteira.
  React.useEffect(() => {
    if (!focoDeRua) return;
    const m = refMapa.current;
    if (!m) {
      refFocoDeRuaPendente.current = { lat: focoDeRua.lat, lng: focoDeRua.lng };
      return;
    }
    refArrastou.current = true;
    const centro: [number, number] = [focoDeRua.lng, focoDeRua.lat];
    const zoom = Math.max(m.getZoom(), 16);
    const reduzirMovimento =
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches === true;
    if (reduzirMovimento) {
      m.jumpTo({ center: centro, zoom });
    } else {
      m.easeTo({ center: centro, zoom, duration: 450 });
    }
    publicarCamera(m);
  }, [focoDeRua]);

  /**
   * CLICAR NA LISTA LEVA O MAPA AO PINO.
   *
   * Só uma TROCA de seleção dispara o voo: o primeiro render (a parada já
   * escolhida ao abrir a carga) não move o mapa, e re-render/polling de dados
   * não mexe na câmera — a regra é o gesto, não o estado. Pedido sem
   * coordenada não tem pino: quem trata é a lista (bloco "Fora do mapa").
   *
   * `prefers-reduced-motion` troca o voo por um salto; o popup do pino abre
   * ao fim do movimento, com o mesmo conteúdo de hoje.
   */
  React.useEffect(() => {
    const anterior = refSelecaoVista.current;
    refSelecaoVista.current = selecionada ?? null;
    if (anterior === undefined || !selecionada || selecionada === anterior) return;
    focarNaParada(selecionada);
  }, [selecionada]);

  // O clique/teclado na lista manda um foco explícito, mesmo quando a parada
  // já era a selecionada (a primeira da carga já vem selecionada).
  React.useEffect(() => {
    if (foco) focarNaParada(foco.chave);
  }, [foco?.nonce]);

  /**
   * O VAZIO DO MAPA NÃO É O VAZIO DA CARGA.
   *
   * A frase e a contagem vêm de `lib/expedicao/estado-do-mapa.ts` (função pura,
   * testada): "0 de 3 no mapa" separa falta de coordenada de falta de parada.
   * Origem, motorista ou alfinete pendente já dão o que desenhar — aí o vazio
   * não aparece.
   */
  const semCoordenadaNoMapa = paradas.filter((p) => p.lat == null || p.lng == null).length;
  const textoVazioDoMapa =
    !origem && !motorista && !pinoPendente
      ? estadoDoMapaVazio({ total: paradas.length, semCoordenada: semCoordenadaNoMapa })
      : null;

  // ─── A LEGENDA É O FILTRO ──────────────────────────────────────────────
  //
  // Padrão Samsara: a contagem por estado fica à vista e clicar nela esconde
  // aquele estado (clicar de novo traz de volta). É `button` de verdade —
  // chega por Tab, ativa por Enter/Espaço, e `aria-pressed` diz o estado.
  const contagemPorEstado: Record<EstadoDoPino, number> = {
    pendente: 0,
    proxima: 0,
    atendimento: 0,
    entregue: 0,
    problema: 0,
  };
  // Conta o que está NO MAPA: parada sem coordenada não vira pino, e somá-la
  // aqui faria a legenda prometer um pino que não existe ("1 próxima" com a
  // próxima fora do mapa). Ela tem contador próprio, ao lado.
  for (const p of paradas) {
    if (p.lat != null && p.lng != null) contagemPorEstado[p.estado] += 1;
  }
  const alternarEstado = (estado: EstadoDoPino) => {
    setOcultos((atual) => {
      const novo = new Set(atual);
      if (novo.has(estado)) novo.delete(estado);
      else novo.add(estado);
      return novo;
    });
  };

  return (
    // ─── A ALTURA DA CABINE: A CAUSA DO MAPA INVISÍVEL ─────────────────────
    //
    // Este invólucro era `space-y-2` nos DOIS desenhos. Em tela cheia ele fica
    // dentro de um `absolute inset-0` (altura definida), mas `space-y-2` não
    // tem altura própria: o filho é `h-full`, e 100% de `auto` é zero. O mapa
    // nascia com 795px de pai e 0px de caixa, baixava três tiles, abortava o
    // resto e desenhava tudo fora da vista.
    //
    // Medido em 04/11/2026 no Pixel 7 contra produção:
    //   `.leaflet-container` → { largura: 412, altura: 0 }
    //   tiles no DOM: 3 · carregados: 3 · abortados: 3
    // No painel nunca apareceu porque lá a altura é explícita (`40dvh`).
    //
    // Em tela cheia o mapa herda a altura por `absolute inset-0` — o caminho
    // que não depende de `height: 100%` resolver contra `auto`.
    <div
      className={
        imersivo
          ? "relative h-full w-full"
          : esticar
            ? "flex min-h-0 flex-1 flex-col gap-2"
            : "space-y-2"
      }
    >
      {/* STACKING CONTEXT PRÓPRIO PARA O MAPA.

          O MapLibre posiciona canvas, controles e marcadores DENTRO do
          contêiner, mas a regra que vale aqui é a mesma que valia para o
          Leaflet: um mapa não pode disputar z-index com a página.

          Sem contexto de pilha próprio, os dois lados do sintoma "elemento por
          cima do mapa ou por trás" aparecem:

          - o cabeçalho `sticky -top-6 z-10` desta página (linha 249 de
            `_client.tsx`) fica ABAIXO de popup e marcadores — o mapa invade o
            cabeçalho ao rolar;
          - `Dialog` e `Sheet`, que usam `z-50`, ficam ATRÁS do mapa.

          Aqui não havia NENHUMA das duas classes. O mapa de prospecção
          (`app/app/prospeccao/_mapa.tsx`) já tinha `isolate` desde um conserto
          anterior — mesmo sintoma, outra tela, mesma causa, e o conserto feito
          pela metade. `mapas-em-contexto-de-stack.test.ts` agora trava os três
          juntos, e vale para qualquer mapa novo.

          Por que as DUAS classes, `isolate` e `z-0`, se uma resolve:

          - `isolate` → o Tailwind 4.3.3 gera `isolation: isolate` para o
            utilitário (verificado no CSS compilado). Repare no NOME DA
            PROPRIEDADE: `isolation`, o apelido antigo. Escrever `isolate` (o
            nome novo da padronização) à mão em CSS é outra coisa — o browser de
            verificação não reconhece a propriedade nova e DESCARTA a declaração
            em silêncio, sem aviso. Como utilitário do Tailwind, está correto.
          - `z-0` → cria o mesmo stacking context pelo caminho mais fundamental
            (elemento posicionado com `z-index` diferente de `auto`), sem
            depender do apelido da propriedade.

          Medido no browser, com o CSS real do `node_modules` e o CSS compilado
          do Tailwind, rolando o mapa até o controle de zoom cair no meio de um
          cabeçalho `sticky z-10`:

            sem nada → MAPA por cima do cabeçalho  ❌
            isolate  → CABEÇALHO por cima             ✅
            z-0      → CABEÇALHO por cima             ✅

          Duas rotas independentes para a mesma garantia: se uma deixar de
          funcionar por qualquer motivo, a outra ainda segura. Custa uma
          palavra no className.

          `relative` está declarado porque `z-index` só vale em elemento
          POSICIONADO. O MapLibre já põe `position: relative` inline no container
          ao montar (medido), então `z-0` funcionaria sozinho — mas depender
          disso é depender de detalhe de runtime de terceiro.

          O aviso de "nenhuma parada no mapa" logo abaixo do contêiner existe
          porque um retângulo cinza não diz se o mapa falhou, se os endereços
          não têm coordenada ou se a carga está vazia. Ele é
          `pointer-events-none`: o clique para soltar o alfinete continua indo
          para o mapa. */}

      {/*
        O ENVOLTÓRIO PRECISA DO PRÓPRIO CONTEXTO DE PILHA.

        O vazio do mapa e a faixa de distância/tempo são `absolute z-10` deste
        nível. Com o pai apenas `relative`, `z-10` não fica contido: ele sobe
        até o contexto da PÁGINA e pinta por cima do cabeçalho `sticky z-10`,
        que vem antes no DOM. Medido na captura de 390 do #1019
        (`evidencias/mapa-vazio-390-mapa.png`): o cartão "0 de 2 no mapa"
        cobria o título da carga e a faixa roxa cobria a barra de abas.

        `isolate` fecha o contexto; `z-0` é a segunda rota para a mesma
        garantia (posicionado com z-index diferente de auto), como no
        contêiner do mapa logo abaixo.
      */}
      <div
        className={
          imersivo
            ? "absolute inset-0 isolate z-0"
            : "relative isolate z-0 flex min-h-0 flex-1 flex-col"
        }
      >
        <div
          ref={refCaixa}
          className={`relative isolate z-0 overflow-hidden bg-muted ${
            imersivo
              ? "h-full w-full"
              : esticar
                ? "min-h-[50vh] flex-1 rounded-2xl border lg:max-h-none lg:min-h-[20rem]"
                : "rounded-2xl border"
          }`}
          style={
            imersivo || esticar
              ? { cursor: modoMarcar ? "crosshair" : undefined }
              : { height: altura ?? "50vh", cursor: modoMarcar ? "crosshair" : undefined }
          }
        />
        {textoVazioDoMapa && (
          <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center p-6">
            <div className="max-w-xs rounded-xl border border-border bg-background px-4 py-3 text-center shadow-xs">
              <p className="text-sm font-medium text-text">{t(textoVazioDoMapa.titulo)}</p>
              <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">
                {t(textoVazioDoMapa.corpo)}
              </p>
            </div>
          </div>
        )}
        {!semLegenda && paradas.length > 0 && (
          // Legenda fixa no canto do mapa, ACIMA da atribuição. O invólucro não
          // intercepta o mapa; só os chips (botões) são clicáveis.
          <div className="pointer-events-none absolute bottom-9 left-2 z-20 max-w-[calc(100%-1rem)]">
            <div
              role="group"
              aria-label={t("Legenda do mapa — clique para filtrar")}
              className="pointer-events-auto flex flex-wrap gap-1 rounded-xl border border-border/70 bg-background/90 p-1 shadow-xs backdrop-blur"
            >
              {ORDEM_DA_LEGENDA.map((estado) => {
                const token = PINOS[estado];
                const quantidade = contagemPorEstado[estado];
                if (quantidade === 0) return null;
                const escondido = ocultos.has(estado);
                return (
                  <button
                    key={estado}
                    type="button"
                    aria-pressed={!escondido}
                    aria-label={`${t(token.rotulo)}: ${quantidade}. ${
                      escondido ? t("Clique para mostrar") : t("Clique para ocultar")
                    }`}
                    title={t(token.rotulo)}
                    onClick={() => alternarEstado(estado)}
                    className={`inline-flex items-center gap-1 rounded-full border px-1.5 py-0.5 text-[12px] font-medium transition-opacity ${
                      escondido ? "opacity-40" : "opacity-100"
                    }`}
                  >
                    <span
                      aria-hidden="true"
                      className="inline-flex h-3.5 w-3.5 items-center justify-center rounded-full border border-white/80 text-[12px] leading-none font-bold text-white"
                      style={{ background: token.cor }}
                    >
                      {token.simbolo ?? ""}
                    </span>
                    <span>{t(token.rotulo)}</span>
                    <b className="tabular-nums">{quantidade}</b>
                  </button>
                );
              })}
              {semCoordenadaNoMapa > 0 && (
                <span
                  title={t("Sem coordenada no mapa")}
                  className="inline-flex items-center gap-1 rounded-full border px-1.5 py-0.5 text-[12px] font-medium"
                >
                  <span
                    aria-hidden="true"
                    className="inline-flex h-3.5 w-3.5 items-center justify-center rounded-full border border-dashed border-muted-foreground text-[12px] leading-none font-bold text-muted-foreground"
                  >
                    ?
                  </span>
                  <span>{t("Sem coordenada")}</span>
                  <b className="tabular-nums">{semCoordenadaNoMapa}</b>
                </span>
              )}
            </div>
          </div>
        )}
        {sobreposicao ? (
          // No celular a faixa fica no alto à direita: embaixo ela cobria a
          // atribuição do OpenStreetMap, que o mapa ancora no canto inferior
          // direito e não dá para mover. Do `lg` em diante há largura para ela
          // voltar ao canto inferior esquerdo.
          <div className="pointer-events-none absolute top-3 right-3 z-10 flex max-w-[75%] flex-col items-end gap-1.5 lg:inset-x-3 lg:top-auto lg:bottom-3 lg:max-w-none lg:flex-row lg:flex-wrap lg:items-end">
            {sobreposicao}
          </div>
        ) : null}
      </div>
      {/* LEGENDA DE PRECISÃO — "sem coordenada" e "aproximado" NÃO são a mesma
          coisa: a ausência de ponto é tracejado com "?", a posição estimada é
          pino cheio com selo "~". Antes os dois usavam o mesmo tracejado. */}
      {!semLegenda && (
      <p className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[12px] text-text-subtle">
        <span className="inline-flex items-center gap-1.5">
          <span className="inline-block h-3 w-3 rounded-full border-2 border-solid border-muted-foreground" />
          {t("Pino confirmado")}
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="inline-block h-3 w-3 rounded-full border-2 border-solid border-muted-foreground" />
          <span className="-ml-2 inline-flex h-3.5 min-w-3.5 items-center justify-center rounded-full border border-border bg-background px-0.5 text-[12px] font-bold text-text">
            ~
          </span>
          {t("Pino aproximado")}
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="inline-flex h-3 w-3 items-center justify-center rounded-full border-2 border-dashed border-muted-foreground text-[12px] font-bold text-muted-foreground">
            ?
          </span>
          {t("Sem coordenada")}
        </span>
      </p>
      )}
      {modoMarcar && (
        // O mapa só fala do que é dele: o alfinete. O estado da rota (ruas,
        // aproximada, sem cálculo) e as paradas sem localização vivem na
        // legenda de quem chamou — antes eles apareciam aqui E lá embaixo,
        // duas vezes a mesma frase.
        <p className="text-xs text-muted-foreground">
          {pinoPendente
            ? t("Arraste o alfinete para ajustar e confirme abaixo.")
            : t("Clique no mapa para soltar o alfinete.")}
        </p>
      )}
    </div>
  );
}
