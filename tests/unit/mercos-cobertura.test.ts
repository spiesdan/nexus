import { describe, expect, it } from "vitest";

import { avaliarCobertura, avaliarResultado } from "../../scripts/mercos-cobertura.mjs";

describe("cobertura da reconciliação — zero sem olhar não é zero", () => {
  it("censo inteiro e sem ilegíveis é completa", () => {
    expect(avaliarCobertura({ censoEsperado: 5929, censoLido: 5929 })).toEqual({
      status: "completa",
      motivos: [],
    });
  });

  it("censo parcial é incompleta e diz quanto faltou olhar", () => {
    const r = avaliarCobertura({ censoEsperado: 5929, censoLido: 394 });
    expect(r.status).toBe("incompleta");
    expect(r.motivos.join(" ")).toContain("394 de 5929");
  });

  it("sem meta do censo é incompleta", () => {
    expect(avaliarCobertura({ censoLido: 5929 }).status).toBe("incompleta");
  });

  it("uma linha ilegível já derruba a rodada", () => {
    const r = avaliarCobertura({ censoEsperado: 10, censoLido: 9, linhasIlegiveis: 1 });
    expect(r.status).toBe("incompleta");
    expect(r.motivos.join(" ")).toContain("ilegível");
  });

  it("registro sem data também derruba (fora da janela verificável)", () => {
    expect(avaliarCobertura({ censoEsperado: 10, censoLido: 10, registrosSemData: 1 }).status)
      .toBe("incompleta");
  });

  it("erro de leitura/escrita derruba", () => {
    expect(avaliarCobertura({ censoEsperado: 10, censoLido: 10, erros: 1 }).status)
      .toBe("incompleta");
  });

  it("pedido sem detalhe é incompleto e o motivo NOMEIA o número", () => {
    const r = avaliarCobertura({
      censoEsperado: 10,
      censoLido: 10,
      semDetalhe: 1,
      semDetalheNumeros: [19916],
    });
    expect(r.status).toBe("incompleta");
    expect(r.motivos.join(" ")).toContain("19916");
    expect(r.motivos.join(" ")).toContain("sem detalhe");
  });

  it("erro nomeado diz o número e o porquê, não só a contagem", () => {
    const r = avaliarCobertura({
      censoEsperado: 10,
      censoLido: 10,
      erros: 1,
      errosDetalhe: [{ numero: 19916, motivo: "HTTP 429" }],
    });
    expect(r.status).toBe("incompleta");
    expect(r.motivos.join(" ")).toContain("19916: HTTP 429");
  });

  it("censo acima do limite de comparação é incompleto", () => {
    const r = avaliarCobertura({
      censoEsperado: 6001,
      censoLido: 6001,
      limiteCenso: 6000,
      censoAcimaDoLimite: true,
    });
    expect(r.status).toBe("incompleta");
    expect(r.motivos.join(" ")).toContain("limite de 6000");
  });

  it("censo que parou no limite de páginas é incompleto", () => {
    const r = avaliarCobertura({
      censoEsperado: 100,
      censoLido: 100,
      censoParouNoLimite: true,
    });
    expect(r.status).toBe("incompleta");
    expect(r.motivos.join(" ")).toContain("limite de páginas");
  });

  it("100% sem data COM meta da janela é completa: o cartão não traz data", () => {
    // Medido em 08/12/2026: 5.858 de 5.858 linhas sem data no cartão da lista.
    // O censo veio inteiro; a janela de 30 dias é um subconjunto da lista.
    expect(
      avaliarCobertura({
        censoEsperado: 5858,
        censoLido: 5858,
        registrosSemData: 5858,
        censoDaJanela: true,
        limiteCenso: 6000,
      }).status,
    ).toBe("completa");
  });

  it("100% sem data SEM meta continua incompleta", () => {
    const r = avaliarCobertura({
      censoEsperado: 5858,
      censoLido: 5858,
      registrosSemData: 5858,
      censoDaJanela: false,
    });
    expect(r.status).toBe("incompleta");
    expect(r.motivos.join(" ")).toContain("5858");
  });
});

describe("regra de ouro: completa E zero ausentes", () => {
  const completa = avaliarCobertura({ censoEsperado: 5929, censoLido: 5929 });

  it("autoriza 'nenhum pedido de fora' só com completa e zero", () => {
    const r = avaliarResultado({ cobertura: completa, ausentesDepois: 0 });
    expect(r.verificado).toBe(true);
    expect(r.declaracao).toBe("nenhum pedido de fora");
  });

  it("completa mas com ausentes não autoriza", () => {
    const r = avaliarResultado({ cobertura: completa, ausentesDepois: 4 });
    expect(r.verificado).toBe(false);
    expect(r.declaracao).toContain("4 ausente(s)");
  });

  it("ausente confirmado nomeia o número na declaração", () => {
    const r = avaliarResultado({
      cobertura: completa,
      ausentesDepois: 1,
      ausentesNumeros: [19916],
    });
    expect(r.verificado).toBe(false);
    expect(r.declaracao).toContain("1 ausente(s)");
    expect(r.declaracao).toContain("19916");
  });

  it("incompleta com zero ausentes ainda não autoriza — e diz o motivo", () => {
    const r = avaliarResultado({
      cobertura: avaliarCobertura({ censoEsperado: 5929, censoLido: 394 }),
      ausentesDepois: 0,
    });
    expect(r.verificado).toBe(false);
    expect(r.declaracao).toContain("não verificado");
    expect(r.declaracao).toContain("394 de 5929");
  });
});
