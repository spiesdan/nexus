/**
 * PLANEJADOR DO EIXO X — puro, sem DOM e sem React.
 *
 * TERCEIRA spec do dono/CTO (03/12): o mês mostra TODOS os dias 1..N, sem
 * desbaste. O eixo carrega só o número; a inicial do dia da semana fica no
 * tooltip. A única decisão de layout é a fileira:
 *
 *   folga por dia >= 18 px → uma fileira
 *   folga por dia <  18 px → duas fileiras escalonadas (pares em cima,
 *                            ímpares embaixo)
 *
 * O texto é desenhado em px reais pelo componente (viewBox = largura medida),
 * então 11 px no SVG são 11 px na tela. Não há 90/365: o seletor é 1D/1W/1M/
 * Tudo, e 1M/Tudo são o mês selecionado inteiro.
 */
export interface PlanoEixo {
  /** Todos os dias da janela, 1-based: 1..N. */
  ticks: number[];
  formato: "dia";
  /** Distância em px entre dias vizinhos. */
  folga: number;
  /** 1 quando cabe em uma linha; 2 quando precisa escalonar. */
  fileiras: 1 | 2;
}

const FOLGA_MINIMA = 18;

export function planejarEixo(
  largura: number,
  dias: number,
  _hoje?: number | null,
): PlanoEixo {
  const larguraSegura = Math.max(1, largura);
  const total = Math.max(1, Math.floor(dias));
  const ticks = Array.from({ length: total }, (_, i) => i + 1);
  const folga = total > 1 ? larguraSegura / (total - 1) : larguraSegura;

  return {
    ticks,
    formato: "dia",
    folga: Math.round(folga * 10) / 10,
    fileiras: folga >= FOLGA_MINIMA ? 1 : 2,
  };
}
