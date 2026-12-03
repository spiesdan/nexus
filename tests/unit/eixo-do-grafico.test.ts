import { describe, expect, it } from "vitest";

import { planejarEixo } from "@/components/nexus-ui/crm/eixo-do-grafico";

/**
 * O EIXO DO MÊS MOSTRA TODOS OS DIAS — terceira spec (03/12).
 *
 * Nada de desbaste: 30 dias = 30 marcas; 31 = 31. A única variação é a
 * fileira: uma quando a folga por dia é >= 18 px; duas escalonadas quando é
 * menor. O teste também mede a folga efetiva e prova que, na fileira dupla,
 * o espaçamento dentro da mesma fileira continua acima da largura do rótulo.
 */
const LARGURAS = [320, 390, 600, 900, 1200, 1440];
const LARGURA_DO_ROTULO = 13;

function fileirasEsperadas(largura: number, dias: number): 1 | 2 {
  const folga = largura / Math.max(1, dias - 1);
  return folga >= 18 ? 1 : 2;
}

describe("planejarEixo", () => {
  it("mostra todos os dias de 30 e de 31, sem desbaste", () => {
    for (const largura of LARGURAS) {
      for (const dias of [30, 31]) {
        const p = planejarEixo(largura, dias, 10);
        expect(p.ticks, `${largura}×${dias}`).toEqual(
          Array.from({ length: dias }, (_, i) => i + 1),
        );
        expect(p.ticks.length, `${largura}×${dias}`).toBe(dias);
        expect(p.formato).toBe("dia");
      }
    }
  });

  it("decide a fileira pela folga por dia: >=18 px uma, abaixo duas", () => {
    for (const largura of LARGURAS) {
      const p = planejarEixo(largura, 30, 10);
      expect(p.fileiras, `${largura}: fileiras`).toBe(fileirasEsperadas(largura, 30));
      expect(p.folga).toBeCloseTo(largura / 29, 1);
    }
    expect(planejarEixo(390, 30).fileiras).toBe(2);
    expect(planejarEixo(600, 30).fileiras).toBe(1);
  });

  it("na fileira dupla, o espaçamento da mesma fileira comporta o rótulo", () => {
    for (const largura of [320, 390]) {
      const p = planejarEixo(largura, 30, 10);
      expect(p.fileiras).toBe(2);
      // Pares numa fileira, ímpares na outra: a distância entre vizinhos da
      // MESMA fileira é 2 × folga. 13 px é a largura conservadora de "30".
      expect(2 * p.folga).toBeGreaterThanOrEqual(LARGURA_DO_ROTULO);
    }
  });

  it("1D e 1W mostram todos os dias da janela, em uma fileira", () => {
    for (const dias of [1, 7]) {
      for (const largura of LARGURAS) {
        const p = planejarEixo(largura, dias, 1);
        expect(p.ticks).toEqual(Array.from({ length: dias }, (_, i) => i + 1));
        expect(p.fileiras).toBe(1);
      }
    }
  });

  it("dez/2026 tem 31 marcas, primeiro 1 e último 31", () => {
    const p = planejarEixo(1440, 31, 3);
    expect(p.ticks[0]).toBe(1);
    expect(p.ticks[p.ticks.length - 1]).toBe(31);
    expect(p.ticks.length).toBe(31);
    expect(p.fileiras).toBe(1);
  });
});
