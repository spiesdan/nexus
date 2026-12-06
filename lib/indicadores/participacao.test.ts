import { describe, expect, it } from "vitest";

import { formatarParticipacao, participacaoPorMaiorResto } from "./participacao";

describe("participação por maior resto", () => {
  it("a soma fecha 100,0% e os décimos vão para os maiores restos", () => {
    const pct = participacaoPorMaiorResto([1, 1, 1]);
    expect(pct).toEqual([33.4, 33.3, 33.3]);
    expect(pct.reduce<number>((s, v) => s + (v ?? 0), 0)).toBeCloseTo(100, 5);
  });

  it("total zero não vira 0%: é ausência de participação", () => {
    expect(participacaoPorMaiorResto([0, 0])).toEqual([null, null]);
    expect(formatarParticipacao(null)).toBe("—");
  });

  it("formata no padrão brasileiro", () => {
    expect(formatarParticipacao(33.4)).toBe("33,4%");
    expect(formatarParticipacao(100)).toBe("100,0%");
  });
});
