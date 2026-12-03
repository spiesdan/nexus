import { describe, expect, it } from "vitest";

import {
  cicloMedioDias,
  clientesNoMes,
  curvaABC,
  positivacaoDoMes,
  situacaoDaCarteira,
} from "./carteira";

describe("cicloMedioDias", () => {
  it("mediana dos intervalos por cliente, não média global", () => {
    const pedidos = [
      { contact_id: "a", total_cents: 100, status: "faturado", dia: "2026-01-01" },
      { contact_id: "a", total_cents: 100, status: "faturado", dia: "2026-01-31" },
      { contact_id: "b", total_cents: 100, status: "faturado", dia: "2026-01-01" },
      { contact_id: "b", total_cents: 100, status: "faturado", dia: "2026-04-01" },
    ];
    // intervalos: 30 e 90 → mediana 60.
    expect(cicloMedioDias(pedidos)).toBe(60);
  });

  it("ignora rascunho e cancelado, e cai em 90 sem histórico", () => {
    expect(cicloMedioDias([])).toBe(90);
    expect(
      cicloMedioDias([{ contact_id: "a", total_cents: 1, status: "rascunho", dia: "2026-01-01" }]),
    ).toBe(90);
  });
});

describe("situacaoDaCarteira", () => {
  const pedidos = [
    // 17 dias — ativo
    { contact_id: "a", total_cents: 100, status: "faturado", dia: "2026-08-20" },
    // 97 dias — antigo (3,2 ciclos)
    { contact_id: "b", total_cents: 100, status: "faturado", dia: "2026-06-01" },
    { contact_id: "c", total_cents: 100, status: "faturado", dia: "2025-01-01" },
    // 75 dias — recente (2,5 ciclos)
    { contact_id: "d", total_cents: 100, status: "faturado", dia: "2026-06-23" },
    // 45 dias — ativo (1,5 ciclo): o Mercos só vira "recente" em dois ciclos
    { contact_id: "e", total_cents: 100, status: "faturado", dia: "2026-07-23" },
  ];
  it("classifica por múltiplos do ciclo: ativo < 2, recente < 3, antigo 3+", () => {
    const s = situacaoDaCarteira({ pedidos, totalContatos: 6, hoje: "2026-09-06", cicloDias: 30 });
    expect(s).toEqual({ ativos: 2, inativosRecentes: 1, inativosAntigos: 2, prospects: 1, cicloDias: 30 });
  });
});

describe("positivacaoDoMes", () => {
  const venda = (contact_id: string, dia: string, status = "faturado") => ({
    contact_id,
    total_cents: 100,
    status,
    dia,
  });

  it("classifica pela situação ANTES da compra, como o widget do Mercos", () => {
    const pedidos = [
      // a estava ativo (voltou 16 dias depois da última compra)
      venda("a", "2026-08-20"),
      venda("a", "2026-09-05"),
      // b estava inativo recente (71 dias, entre 2 e 3 ciclos)
      venda("b", "2026-07-01"),
      venda("b", "2026-09-10"),
      // c estava inativo antigo (106 dias, mais de 2 ciclos)
      venda("c", "2026-06-01"),
      venda("c", "2026-09-15"),
      // d nunca comprou antes: novo
      venda("d", "2026-09-20"),
      // ativos no fim de agosto, sem compra em setembro: base do percentual
      venda("e", "2026-08-25"),
      venda("f", "2026-08-25"),
      venda("g", "2026-08-25"),
      venda("h", "2026-08-25"),
    ];
    const r = positivacaoDoMes({ pedidos, anoMes: "2026-09", cicloDias: 30 });
    expect(r).toMatchObject({
      compraram: 4,
      novos: 1,
      ativos: 1,
      inativosRecentes: 1,
      inativosAntigos: 1,
      base: 5,
      pct: 20,
    });
    expect(r.semHistorico).toEqual(["d"]);
  });

  it("novo não infla o percentual: só o segmento ativo é o numerador", () => {
    const pedidos = [
      venda("base1", "2026-08-25"),
      venda("base2", "2026-08-25"),
      venda("base3", "2026-08-25"),
      venda("base4", "2026-08-25"),
      venda("ativo", "2026-08-25"),
      venda("ativo", "2026-09-06"),
      venda("novo", "2026-09-05"),
    ];
    const r = positivacaoDoMes({ pedidos, anoMes: "2026-09", cicloDias: 30 });
    expect(r).toMatchObject({ compraram: 2, ativos: 1, novos: 1, base: 5, pct: 20 });
    // Se o numerador fosse `compraram`, daria 40%. O Mercos usa 20%.
  });

  it("usa o histórico antigo para não chamar de novo quem só voltou", () => {
    const pedidos = [venda("x", "2026-10-05"), venda("y", "2026-10-06")];
    const r = positivacaoDoMes({
      pedidos,
      anoMes: "2026-10",
      cicloDias: 30,
      // x comprou por último em 2024; y nunca comprou
      ultimaCompraAntesDoMes: new Map([["x", "2024-01-01"]]),
    });
    expect(r).toMatchObject({ compraram: 2, novos: 1, inativosAntigos: 1 });
    expect(r.semHistorico).toEqual(["y"]);
  });

  it("rascunho e cancelado não positivam nem contam como histórico", () => {
    const pedidos = [
      venda("z", "2026-09-05", "rascunho"),
      venda("z", "2026-08-01", "cancelado"),
      venda("z", "2026-09-10", "faturado"),
    ];
    const r = positivacaoDoMes({ pedidos, anoMes: "2026-09", cicloDias: 30 });
    expect(r).toMatchObject({ compraram: 1, novos: 1, ativos: 0, base: 0, pct: 0 });
  });
});

describe("clientesNoMes", () => {
  it("conta distintos, só vendas", () => {
    const pedidos = [
      { contact_id: "a", total_cents: 1, status: "faturado", dia: "2026-09-01" },
      { contact_id: "a", total_cents: 1, status: "faturado", dia: "2026-09-02" },
      { contact_id: "b", total_cents: 1, status: "rascunho", dia: "2026-09-01" },
    ];
    expect(clientesNoMes(pedidos, "2026-09")).toBe(1);
  });
});

describe("curvaABC", () => {
  it("corta em 80/95", () => {
    const r = curvaABC([
      { chave: "a", cents: 80 },
      { chave: "b", cents: 15 },
      { chave: "c", cents: 5 },
    ]);
    expect(r.total).toBe(100);
    expect(r.faixas[0]).toMatchObject({ faixa: "A", clientes: 1, cents: 80 });
    expect(r.faixas[1]).toMatchObject({ faixa: "B", clientes: 1, cents: 15 });
    expect(r.faixas[2]).toMatchObject({ faixa: "C", clientes: 1, cents: 5 });
  });
});
