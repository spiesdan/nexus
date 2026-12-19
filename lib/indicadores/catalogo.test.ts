import { describe, expect, it } from "vitest";

import type { AgregadosIndicadores } from "@/lib/comercial/contexto-indicadores";

import { identificarMetrica, responderPerguntaDoCatalogo } from "./catalogo";

const AG: AgregadosIndicadores = {
  mes: "2026-11",
  vendidoMes: 125000,
  qtdMes: 5,
  serieDiaria: [],
  metaLoja: 200000,
  metasVendedores: {},
  ranking: [
    { vendedorId: "v1", total: 100000, qtd: 3, ticket: 33333, clientes: 2 },
    { vendedorId: "v2", total: 25000, qtd: 2, ticket: 12500, clientes: 2 },
  ],
  carteira: { ativos: 10, inativosRecentes: 2, inativosAntigos: 1, prospects: 7, cicloDias: 45 },
  positivacao: {
    compraram: 4,
    novos: 1,
    ativos: 2,
    inativosRecentes: 1,
    inativosAntigos: 0,
    base: 20,
    pct: 10,
    semHistorico: [],
  },
  abc: [
    { faixa: "A", clientes: 1, cents: 100000 },
    { faixa: "B", clientes: 2, cents: 25000 },
  ],
  faturado: 100000,
  naoFaturado: 25000,
  seriesExtras: {},
};

const NOMES = new Map<string, string | null>([
  ["v1", "Vendedora Um"],
  ["v2", "Vendedor Dois"],
]);

describe("identificarMetrica", () => {
  it("classifica perguntas nas métricas do catálogo fechado", () => {
    expect(identificarMetrica("Quem vendeu mais este mês?")).toBe("ranking_vendedores");
    expect(identificarMetrica("Como está a carteira de clientes?")).toBe("carteira");
    expect(identificarMetrica("Compare o faturado com o não faturado")).toBe("comparar_faturado");
    expect(identificarMetrica("Quanto vendi no mês?")).toBe("vendido_mes");
    expect(identificarMetrica("Qual o ticket médio?")).toBe("ticket_medio");
    expect(identificarMetrica("Qual produto mais vendeu?" )).toBeNull();
  });

  it("exige fronteira de palavra: metalúrgica não casa com meta", () => {
    expect(identificarMetrica("Qual o faturamento da metalúrgica?")).toBe("vendido_mes");
    const r = responderPerguntaDoCatalogo("Qual o faturamento da metalúrgica?", { agregados: AG });
    expect(r.metrica?.id).not.toBe("meta");
    expect(identificarMetrica("Qual a meta do mês?")).toBe("meta");
  });
});

describe("responderPerguntaDoCatalogo", () => {
  it("ranking usa nomes, período, fonte e gráfico em centavos", () => {
    const r = responderPerguntaDoCatalogo("Quem vendeu mais este mês?", { agregados: AG, nomesDosVendedores: NOMES });
    expect(r.status).toBe("respondida");
    expect(r.metrica?.id).toBe("ranking_vendedores");
    expect(r.periodo).toEqual({
      ano_mes: "2026-11",
      rotulo: "11/2026",
      fonte: "Indicadores — agregados do mês",
    });
    expect(r.resposta).toContain("Vendedora Um");
    expect(r.grafico?.dados).toEqual([
      { rotulo: "Vendedora Um", valor_cents: 100000 },
      { rotulo: "Vendedor Dois", valor_cents: 25000 },
    ]);
    expect(r.metrica?.definicao).toContain("venda");
  });

  it("carteira e positivação respondem sem gráfico de dinheiro", () => {
    const carteira = responderPerguntaDoCatalogo("Como está a carteira de clientes?", { agregados: AG });
    expect(carteira.metrica?.id).toBe("carteira");
    expect(carteira.resposta).toContain("10 ativo");
    expect(carteira.grafico).toBeNull();
    const pos = responderPerguntaDoCatalogo("quantos clientes compraram?", { agregados: AG });
    expect(pos.metrica?.id).toBe("positivacao");
    expect(pos.resposta).toContain("10%");
  });

  it("fora do catálogo responde 'não sei' e nunca estima", () => {
    const r = responderPerguntaDoCatalogo("Qual produto mais vendeu em novembro?", { agregados: AG });
    expect(r.status).toBe("fora_do_catalogo");
    expect(r.metrica).toBeNull();
    expect(r.grafico).toBeNull();
    expect(r.resposta).toMatch(/^Não sei responder/);
  });

  it("D1/D1b: carteira é retrato de hoje e curva ABC é a janela até hoje (início mês−13)", () => {
    const carteira = responderPerguntaDoCatalogo("Como está a carteira de clientes?", {
      agregados: AG,
    });
    expect(carteira.metrica?.id).toBe("carteira");
    expect(carteira.resposta).toContain("Carteira atual");
    expect(carteira.resposta).toContain("retrato de hoje");
    expect(carteira.resposta).not.toContain("no período");
    expect(carteira.metrica?.definicao).toContain("não do mês selecionado");

    const abc = responderPerguntaDoCatalogo("Qual a curva ABC?", { agregados: AG });
    expect(abc.metrica?.id).toBe("curva_abc");
    expect(abc.resposta).toContain("janela iniciada 13 meses antes de 11/2026 e que vai até hoje");
    expect(abc.grafico?.titulo).toContain("janela iniciada 13 meses antes de 11/2026 até hoje");
    expect(abc.metrica?.definicao).toContain(
      "janela iniciada 13 meses antes do mês selecionado e que vai até hoje",
    );
    expect(abc.resposta).not.toContain("até o mês selecionado");
    expect(abc.metrica?.definicao).not.toContain("até o mês selecionado");
  });

  it("D3: fonte e definições não expõem caminho nem nome interno", () => {
    const perguntas = [
      "Quanto vendi no mês?",
      "Quantos pedidos no mês?",
      "Qual o ticket médio?",
      "Qual o faturado?",
      "Qual o não faturado?",
      "Quem vendeu mais este mês?",
      "Como está a carteira de clientes?",
      "Qual a positivação?",
      "Qual a meta do mês?",
      "Qual a curva ABC?",
    ];
    const textos = perguntas
      .map((q) => responderPerguntaDoCatalogo(q, { agregados: AG, nomesDosVendedores: NOMES }))
      .flatMap((r) => [r.periodo.fonte, r.metrica?.definicao ?? ""])
      .join("\n");
    for (const interno of [
      "agregadosDoMes",
      "lib/comercial",
      "contaComoVenda",
      "resumoDoPeriodo",
      "commercial_goals",
    ]) {
      expect(textos).not.toContain(interno);
    }
    expect(textos).toContain("Indicadores — agregados do mês");
  });

  it("meta ausente diz que não há meta em vez de inventar", () => {
    const r = responderPerguntaDoCatalogo("qual a meta do mês?", {
      agregados: { ...AG, metaLoja: null },
    });
    expect(r.status).toBe("sem_dado");
    expect(r.resposta).toContain("Não há meta cadastrada");
    expect(r.grafico).toBeNull();
  });
});
