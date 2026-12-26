/**
 * CONTRATO DO RENDERIZADOR DE MAPA — o que a tela da POC conhece.
 *
 * Dois renderizadores implementam esta interface:
 *   - Google Maps JS (principal, quando há chave de navegador);
 *   - MapLibre GL JS (degradação automática: OpenFreeMap vetorial ou OSM raster).
 *
 * A tela não importa `google.maps` nem `maplibre-gl`: escolhe o provedor pelo
 * adaptador (`lib/mapas/provedor.ts`) e pede o renderizador correspondente.
 */
import type { ProvedorDeMapa, TemaDoMapa } from "@/lib/mapas/provedor";
import type { EstadoDoPino } from "@/lib/rotas/pinos";

export interface ParadaNoMapa {
  id: string;
  cargaId: string;
  ordem: number;
  cliente: string;
  endereco: string;
  lat: number;
  lng: number;
  estado: EstadoDoPino;
}

export interface RotaNoMapa {
  geometria: number[][];
}

export interface PontoNoMapa {
  lat: number;
  lng: number;
  titulo: string;
}

export interface DadosDoMapa {
  paradas: ParadaNoMapa[];
  rota: RotaNoMapa | null;
  origem: PontoNoMapa;
  motorista: PontoNoMapa | null;
  selecionadaId: string | null;
  cargaSelecionadaId: string | null;
}

export interface VisibilidadeDoMapa {
  mostrarRota: boolean;
  mostrarParadas: boolean;
  estadosOcultos: ReadonlySet<EstadoDoPino>;
}

export interface OpcoesDoRenderizador {
  container: HTMLElement;
  provedor: ProvedorDeMapa;
  tema: TemaDoMapa;
  dados: DadosDoMapa;
  visibilidade: VisibilidadeDoMapa;
  chaveGoogle?: string;
  aoSelecionarParada: (id: string) => void;
  aoSelecionarCluster?: (lat: number, lng: number) => void;
  aoPronto?: () => void;
  aoErro?: (erro: Error) => void;
}

export interface MapaRenderizado {
  provedorId: ProvedorDeMapa["id"];
  focarParada(id: string, padding?: { top: number; bottom: number; left: number; right: number }): void;
  enquadrarRota(padding?: { top: number; bottom: number; left: number; right: number }): void;
  enquadrarTudo(padding?: { top: number; bottom: number; left: number; right: number }): void;
  zoomIn(): void;
  zoomOut(): void;
  definirDados(dados: DadosDoMapa): void;
  definirVisibilidade(visibilidade: VisibilidadeDoMapa): void;
  redimensionar(): void;
  destruir(): void;
}
