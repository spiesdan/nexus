/**
 * FONTE DE DADOS DA PRÉVIA F1.
 *
 * A tela fala só com esta interface (mapa paginado/filtrado + timeline). Na
 * prévia, a implementação lê o acervo sintético com as MESMAS regras do
 * contrato B1 (`consultarMapaNoAcervo`/`interpretarFiltrosDoMapa`). Quando o
 * PR do Backend (#1371) entrar na main, trocar por um cliente HTTP de
 * `GET /api/v1/shipments/mapa` e `GET /api/v1/shipments/[id]/timeline` sem
 * mudar a UI nem os tipos de `contrato.ts`.
 */
import {
  consultarMapaNoAcervo,
  interpretarFiltrosDoMapa,
  type CargaDoMapa,
  type ParametrosDoMapa,
  type RespostaDoMapa,
  type RespostaTimeline,
} from "./contrato";
import { construirAcervo, montarTimelineDaCarga } from "./fixtures";
import type { OpcoesDaPrevia } from "./preview";

export interface FonteLiveOps {
  consultarMapa(parametros: ParametrosDoMapa): Promise<RespostaDoMapa>;
  consultarTimeline(cargaId: string, ordem?: "asc" | "desc"): Promise<RespostaTimeline>;
  /** Só a fonte de prévia tem: simula uma nova posição recebida (polling). */
  avancarPosicaoDemo?: () => void;
}

export class ErroDeContrato extends Error {
  constructor(mensagem: string) {
    super(mensagem);
    this.name = "ErroDeContrato";
  }
}

const pausa = (ms: number) => (ms > 0 ? new Promise<void>((resolve) => setTimeout(resolve, ms)) : Promise.resolve());

export function criarFonteFixtures(opcoes: OpcoesDaPrevia): FonteLiveOps {
  const acervo: CargaDoMapa[] = construirAcervo(opcoes.conjunto, Date.now());
  let falhasRestantes = opcoes.cenario === "erro" ? 1 : 0;
  let quadros = 0;

  function avancarPosicaoDemo(): void {
    quadros += 1;
    const alvo = acervo.find((c) => c.id.endsWith("0101"));
    if (!alvo || alvo.status !== "em_rota") return;
    const base = alvo.ultima_posicao ?? {
      latitude: -26.3,
      longitude: -50.3,
      precisao_m: 12.5,
      em: new Date().toISOString(),
    };
    alvo.ultima_posicao = {
      latitude: Number((base.latitude + 0.0006).toFixed(5)),
      longitude: Number((base.longitude + 0.00035).toFixed(5)),
      precisao_m: 12.5,
      em: new Date().toISOString(),
    };
    alvo.updated_at = alvo.ultima_posicao.em;
    const segundo = acervo.find((c) => c.id.endsWith("0102"));
    if (segundo && segundo.status === "em_rota" && segundo.ultima_posicao) {
      segundo.ultima_posicao = {
        ...segundo.ultima_posicao,
        latitude: Number((segundo.ultima_posicao.latitude - 0.0004 * (quadros % 2 === 0 ? 1 : -1)).toFixed(5)),
        longitude: Number((segundo.ultima_posicao.longitude + 0.0003).toFixed(5)),
        em: new Date().toISOString(),
      };
    }
  }

  return {
    avancarPosicaoDemo,
    async consultarMapa(parametros) {
      await pausa(opcoes.atrasoMs);
      if (opcoes.cenario === "erro" && falhasRestantes > 0) {
        falhasRestantes -= 1;
        throw new Error("Não foi possível carregar as cargas (falha simulada da prévia).");
      }
      const leitura = interpretarFiltrosDoMapa(parametros);
      if (!leitura.ok) throw new ErroDeContrato(leitura.mensagem);
      if (opcoes.cenario === "vazio") {
        return {
          cargas: [],
          gps_sem_sinal_minutos: 15,
          gerado_em: new Date().toISOString(),
          meta: {
            total: 0,
            pagina: leitura.filtros.pagina,
            limite: leitura.filtros.limite,
            tem_mais: false,
            truncada: false,
          },
        };
      }
      return consultarMapaNoAcervo(acervo, leitura.filtros, Date.now());
    },
    async consultarTimeline(cargaId, ordem = "asc") {
      await pausa(60);
      const carga = acervo.find((c) => c.id === cargaId);
      if (!carga) throw new Error("Carga não encontrada no recorte atual da prévia.");
      return montarTimelineDaCarga(carga, ordem);
    },
  };
}
