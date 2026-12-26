import type { StyleSpecification } from "maplibre-gl";

import { estiloOsm } from "./estilo";

/**
 * CONTRATO DO MAPA — provedor de cartografia e renderizador são peças
 * separadas.
 *
 * A Expedição v2 tem uma decisão de produto (25/12/2026) que mistura dois
 * modelos de custo: Google Maps como provedor PRINCIPAL (SDK JavaScript, chave
 * de navegador restrita + billing) e OpenFreeMap vetorial + OSM raster como
 * degradação automática quando a chave falta ou o teto de quota é atingido.
 *
 * Para a tela não conhecer SDK nem URL de tile, este módulo define:
 *
 *   1. `ProvedorDeMapa`: identidade, custo, capacidades e como obter o estilo
 *      (MapLibre) ou a URL do SDK (Google);
 *   2. `escolherProvedor()`: regra pura de seleção e degradação, testável sem
 *      rede, sem chave e sem browser;
 *   3. `mensagemDeDegradacao()`: o texto que a interface mostra quando o
 *      provedor principal não está disponível — nunca um fallback silencioso.
 *
 * O renderizador (MapLibre GL JS ou Google Maps JS) fica fora deste arquivo:
 * é ele quem conhece `maplibregl.Map`/`google.maps.Map` e implementa o
 * contrato comum de câmera, rota, pinos e eventos. Aqui só mora a decisão de
 * QUAL provedor usar e QUAL estilo/URL ele entrega.
 */

export type IdProvedorMapa = "google" | "openfreemap" | "osm";
export type TemaDoMapa = "claro" | "escuro";
export type TipoDeProvedor = "sdk-js" | "vetorial" | "raster";
export type CustoDoProvedor = "pago" | "zero";

export interface CapacidadesDoMapa {
  vetorial: boolean;
  temas: readonly TemaDoMapa[];
  clustering: boolean;
  rotaSobreposta: boolean;
  atribuicaoObrigatoria: boolean;
}

export type EstiloParaMaplibre = string | StyleSpecification;

export interface ProvedorDeMapa {
  id: IdProvedorMapa;
  rotulo: string;
  tipo: TipoDeProvedor;
  custo: CustoDoProvedor;
  requerChave: boolean;
  /** Texto de atribuição que a licença exige (HTML curto permitido em link). */
  atribuicao: string;
  capacidades: CapacidadesDoMapa;
  /**
   * Estilo pronto para o MapLibre: URL de style.json (vetorial) ou spec
   * inline (raster OSM). `null` em provedor de SDK JS, que tem renderizador
   * próprio.
   */
  estiloParaMaplibre?: (tema: TemaDoMapa) => EstiloParaMaplibre;
  /** URL do loader do SDK JS; recebe a chave em runtime, nunca é persistida. */
  urlDoSdk?: (chave: string, callback: string) => string;
}

export type MotivoDeDegradacao =
  | "chave_ausente"
  | "teto_de_quota"
  | "provedor_indisponivel";

export interface PedidoDeProvedor {
  /** Provedor principal; padrão: Google Maps (decisão de 25/12/2026). */
  principal?: IdProvedorMapa;
  /** Ordem de degradação; padrão: OpenFreeMap vetorial → OSM raster. */
  fallbacks?: readonly IdProvedorMapa[];
  /** Chave de navegador do Google Maps (EXPEDICAO_F1_GOOGLE_MAPS_BROWSER_KEY). */
  chaveGoogle?: string | null;
  /** O teto de quota do provedor principal foi atingido nesta sessão/cota. */
  tetoDeQuotaAtingido?: boolean;
  /** Disponibilidade por provedor (ex.: OpenFreeMap fora do ar). */
  disponivel?: Partial<Record<IdProvedorMapa, boolean>>;
}

export interface EscolhaDeProvedor {
  provedor: ProvedorDeMapa;
  /** `true` quando é o principal pedido, sem cair para degradação. */
  principal: boolean;
  motivoDeDegradacao: MotivoDeDegradacao | null;
}

export const PROVEDOR_PADRAO: IdProvedorMapa = "google";
export const FALLBACKS_PADRAO: readonly IdProvedorMapa[] = ["openfreemap", "osm"];

export const PROVEDORES: Record<IdProvedorMapa, ProvedorDeMapa> = {
  google: {
    id: "google",
    rotulo: "Google Maps",
    tipo: "sdk-js",
    custo: "pago",
    requerChave: true,
    atribuicao: "© Google",
    capacidades: {
      vetorial: true,
      temas: ["claro", "escuro"],
      clustering: true,
      rotaSobreposta: true,
      atribuicaoObrigatoria: true,
    },
    urlDoSdk: (chave, callback) =>
      `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(chave)}` +
      `&v=weekly&libraries=marker&loading=async&callback=${encodeURIComponent(callback)}`,
  },
  openfreemap: {
    id: "openfreemap",
    rotulo: "OpenFreeMap (vetorial)",
    tipo: "vetorial",
    custo: "zero",
    requerChave: false,
    atribuicao:
      '&copy; <a href="https://openfreemap.org/">OpenFreeMap</a> ' +
      '&copy; <a href="https://openmaptiles.org/">OpenMapTiles</a> ' +
      'Data from <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
    capacidades: {
      vetorial: true,
      temas: ["claro", "escuro"],
      clustering: true,
      rotaSobreposta: true,
      atribuicaoObrigatoria: true,
    },
    // Estilos públicos documentados em https://openfreemap.org/ — sem chave,
    // sem conta e sem cookies. `positron` é claro e `dark` é escuro.
    estiloParaMaplibre: (tema) =>
      tema === "escuro"
        ? "https://tiles.openfreemap.org/styles/dark"
        : "https://tiles.openfreemap.org/styles/positron",
  },
  osm: {
    id: "osm",
    rotulo: "OpenStreetMap (raster)",
    tipo: "raster",
    custo: "zero",
    requerChave: false,
    atribuicao:
      '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
    capacidades: {
      vetorial: false,
      temas: ["claro", "escuro"],
      clustering: true,
      rotaSobreposta: true,
      atribuicaoObrigatoria: true,
    },
    // O fallback de último recurso é exatamente o estilo atual do produto —
    // `lib/mapas/estilo.ts` continua sendo a fonte única do raster OSM.
    estiloParaMaplibre: () => estiloOsm(),
  },
};

function chaveValida(chave: string | null | undefined): chave is string {
  return typeof chave === "string" && chave.trim().length > 0;
}

/**
 * Escolhe o provedor de mapa segundo a decisão de produto:
 *
 *   Google (principal) → OpenFreeMap (degradação vetorial) → OSM (último recurso).
 *
 * Regras:
 * - Google só é escolhido com chave de navegador presente e quota disponível;
 * - sem chave ou com quota esgotada, a degradação é EXPLÍCITA no motivo;
 * - um provedor marcado como indisponível é pulado;
 * - o OSM é o piso: se até ele estiver marcado indisponível, aí sim a tela
 *   precisa mostrar erro (não existe mapa para desenhar).
 */
export function escolherProvedor(pedido: PedidoDeProvedor = {}): EscolhaDeProvedor {
  const principalPedido = pedido.principal ?? PROVEDOR_PADRAO;
  const ordem: IdProvedorMapa[] = [
    principalPedido,
    ...(pedido.fallbacks ?? FALLBACKS_PADRAO).filter((id) => id !== principalPedido),
  ];

  let motivo: MotivoDeDegradacao | null = null;

  for (let i = 0; i < ordem.length; i += 1) {
    const id = ordem[i]!;
    const provedor = PROVEDORES[id];
    if (!provedor) continue;

    if (pedido.disponivel?.[id] === false) {
      if (i === 0) motivo = "provedor_indisponivel";
      continue;
    }

    if (id === "google") {
      if (!chaveValida(pedido.chaveGoogle)) {
        if (i === 0) motivo = "chave_ausente";
        continue;
      }
      if (pedido.tetoDeQuotaAtingido) {
        if (i === 0) motivo = "teto_de_quota";
        continue;
      }
    }

    return {
      provedor,
      principal: i === 0,
      motivoDeDegradacao: i === 0 ? null : motivo ?? "provedor_indisponivel",
    };
  }

  throw new Error("nenhum_provedor_de_mapa_disponivel");
}

/** Texto curto e honesto para a interface quando o principal não está ativo. */
export function mensagemDeDegradacao(escolha: EscolhaDeProvedor): string | null {
  if (escolha.principal) return null;
  switch (escolha.motivoDeDegradacao) {
    case "chave_ausente":
      return `Chave do Google Maps ausente. Usando ${escolha.provedor.rotulo} em modo simplificado.`;
    case "teto_de_quota":
      return `Teto de quota do Google Maps atingido. Usando ${escolha.provedor.rotulo} em modo simplificado.`;
    case "provedor_indisponivel":
    default:
      return `Google Maps indisponível. Usando ${escolha.provedor.rotulo} em modo simplificado.`;
  }
}
