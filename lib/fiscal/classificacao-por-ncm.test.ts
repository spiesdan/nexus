import { describe, expect, it } from "vitest";

import { classificacaoDoNcm, NCM_REDUCAO_200035, normalizarNcm } from "./classificacao-por-ncm";

describe("classificação IBS/CBS por NCM (lista da contadora)", () => {
  it("os sete NCMs da lista vão com CST 200 + 200035 e redução de 60%", () => {
    expect(Object.keys(NCM_REDUCAO_200035)).toHaveLength(7);
    for (const ncm of Object.keys(NCM_REDUCAO_200035)) {
      expect(classificacaoDoNcm(ncm)).toEqual({
        cst: "200",
        cclassTrib: "200035",
        reducao: 60,
      });
    }
  });

  it("aceita NCM formatado", () => {
    expect(normalizarNcm("3401.11.90")).toBe("34011190");
    expect(classificacaoDoNcm("3401.11.90")).toEqual({
      cst: "200",
      cclassTrib: "200035",
      reducao: 60,
    });
  });

  it("o resto é tributação integral — inclusive o NCM parecido", () => {
    expect(classificacaoDoNcm("34022000")).toEqual({
      cst: "000",
      cclassTrib: "000001",
      reducao: null,
    });
    // 3401.11.10 é sabão comum, não o de toucador (3401.11.90): casamento
    // exato de 8 dígitos, sem "começa com".
    expect(classificacaoDoNcm("3401.11.10")).toEqual({
      cst: "000",
      cclassTrib: "000001",
      reducao: null,
    });
    expect(classificacaoDoNcm(null)).toEqual({
      cst: "000",
      cclassTrib: "000001",
      reducao: null,
    });
    expect(classificacaoDoNcm("")).toEqual({
      cst: "000",
      cclassTrib: "000001",
      reducao: null,
    });
  });
});
