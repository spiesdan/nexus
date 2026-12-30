/**
 * CONTRATO DO RENDERIZADOR DO MAPA (Live Ops F1) — a tela não conhece
 * `google.maps` nem `maplibre-gl`: escolhe o provedor pelo adaptador
 * (`lib/mapas/provedor.ts`) e fala só com `MapaRenderizado`.
 */
import type { ProvedorDeMapa, TemaDoMapa } from "@/lib/mapas/provedor";
import type { EstadoDoPino } from "@/lib/rotas/pinos";

export interface ParadaNoMapa {
  /** Chave única da parada no recorte: `${cargaId}::${parada.chave}`. */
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
  cargaId: string;
  geometria: number[][];
  selecionada: boolean;
}

export interface MotoristaNoMapa {
  cargaId: string;
  numeroDaCarga: number;
  lat: number;
  lng: number;
  titulo: string;
  semSinal: boolean;
  em: string;
}

export interface DadosDoMapa {
  paradas: ParadaNoMapa[];
  rotas: RotaNoMapa[];
  motoristas: MotoristaNoMapa[];
  selecionadaId: string | null;
  cargaSelecionadaId: string | null;
}

export interface VisibilidadeDoMapa {
  mostrarRotas: boolean;
  mostrarParadas: boolean;
  estadosOcultos: ReadonlySet<EstadoDoPino>;
}

export interface PaddingDoMapa {
  top: number;
  bottom: number;
  left: number;
  right: number;
}

export interface OpcoesDoRenderizador {
  container: HTMLElement;
  provedor: ProvedorDeMapa;
  tema: TemaDoMapa;
  dados: DadosDoMapa;
  visibilidade: VisibilidadeDoMapa;
  chaveGoogle?: string;
  aoSelecionarParada: (paradaId: string, cargaId: string) => void;
  aoSelecionarCluster?: (lat: number, lng: number) => void;
  aoArrastarMapa?: () => void;
  aoPronto?: () => void;
  aoErro?: (erro: Error) => void;
}

export interface MapaRenderizado {
  provedorId: ProvedorDeMapa["id"];
  focarParada(paradaId: string, padding?: PaddingDoMapa): void;
  enquadrarCarga(cargaId: string, padding?: PaddingDoMapa): void;
  enquadrarTudo(padding?: PaddingDoMapa): void;
  visaoGeral(padding?: PaddingDoMapa): void;
  seguirCarga(cargaId: string, padding?: PaddingDoMapa): void;
  zoomIn(): void;
  zoomOut(): void;
  definirDados(dados: DadosDoMapa): void;
  definirVisibilidade(visibilidade: VisibilidadeDoMapa): void;
  redimensionar(): void;
  destruir(): void;
}
