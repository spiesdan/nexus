/**
 * A CONTA DA NEGOCIAÇÃO (P1a, PR-A).
 *
 * O caso que não pode passar: legado/avulso sem referência virar “desconto de
 * 100%”; venda acima da tabela virar desconto negativo e escalar; ou o
 * `desconto_pct` ser contado duas vezes (no final e de novo na alçada).
 */
import { describe, expect, it } from "vitest";

import {
  negociacaoDoItem,
  precoFinalUnitCents,
  resolverReferencia,
  vereditoDeAlcada,
} from "@/lib/comercial/negociacao";

describe("resolverReferencia", () => {
  it("tabela efetiva vence o catálogo", () => {
    expect(resolverReferencia({ tabelaCents: 9000, catalogoCents: 10000 })).toEqual({
      precoTabelaCents: 9000,
      origem: "tabela",
    });
  });

  it("sem tabela cai para o catálogo", () => {
    expect(resolverReferencia({ tabelaCents: null, catalogoCents: 10000 })).toEqual({
      precoTabelaCents: 10000,
      origem: "catalogo",
    });
  });

  it("avulso não tem referência", () => {
    expect(resolverReferencia({ tabelaCents: null, catalogoCents: null })).toEqual({
      precoTabelaCents: null,
      origem: null,
    });
  });

  it("tabela zerada/negativa não é denominador — cai para o catálogo", () => {
    expect(resolverReferencia({ tabelaCents: 0, catalogoCents: 10000 }).origem).toBe("catalogo");
    expect(resolverReferencia({ tabelaCents: -1, catalogoCents: null }).origem).toBeNull();
  });
});

describe("precoFinalUnitCents", () => {
  it("aplica o desconto percentual com um arredondamento só", () => {
    expect(precoFinalUnitCents(10000, 0)).toBe(10000);
    expect(precoFinalUnitCents(10000, 4)).toBe(9600);
    // 3333 × 0,875 = 2916,375 → 2916 (e não 2916,38 antes de arredondar de novo)
    expect(precoFinalUnitCents(3333, 12.5)).toBe(2916);
  });
});

describe("negociacaoDoItem", () => {
  it("96/100: desconto efetivo de 4% e concedido de 4 centavos por unidade", () => {
    expect(negociacaoDoItem({ precoTabelaCents: 100, precoUnitCents: 96, descontoPct: 0 })).toEqual(
      {
        precoFinalUnitCents: 96,
        descontoEfetivoPct: 4,
        descontoParaAlcadaPct: 4,
        concedidoCents: 4,
        acimaDaTabela: false,
      },
    );
  });

  it("90/100: 10% de desconto efetivo", () => {
    const n = negociacaoDoItem({ precoTabelaCents: 100, precoUnitCents: 90, descontoPct: 0 });
    expect(n.descontoEfetivoPct).toBe(10);
    expect(n.descontoParaAlcadaPct).toBe(10);
    expect(n.concedidoCents).toBe(10);
  });

  it("110/100: acima da tabela, efetivo 0 para alçada, concedido negativo", () => {
    expect(
      negociacaoDoItem({ precoTabelaCents: 100, precoUnitCents: 110, descontoPct: 0 }),
    ).toEqual({
      precoFinalUnitCents: 110,
      descontoEfetivoPct: 0,
      descontoParaAlcadaPct: 0,
      concedidoCents: -10,
      acimaDaTabela: true,
    });
  });

  it("sem referência (legado/avulso): efetivo null e alçada pela régua antiga", () => {
    expect(
      negociacaoDoItem({ precoTabelaCents: null, precoUnitCents: 100, descontoPct: 5 }),
    ).toEqual({
      precoFinalUnitCents: 95,
      descontoEfetivoPct: null,
      descontoParaAlcadaPct: 5,
      concedidoCents: null,
      acimaDaTabela: false,
    });
  });

  it("tabela 0 não divide por zero — trata como sem referência", () => {
    const n = negociacaoDoItem({ precoTabelaCents: 0, precoUnitCents: 100, descontoPct: 0 });
    expect(n.descontoEfetivoPct).toBeNull();
    expect(Number.isNaN(n.descontoParaAlcadaPct)).toBe(false);
    expect(n.acimaDaTabela).toBe(false);
  });

  it("desconto percentual compõe o final e NÃO é somado de novo na alçada", () => {
    // tabela 100, negociado 100 com 4% no item → final 96 → efetivo 4 (não 8).
    const n = negociacaoDoItem({ precoTabelaCents: 100, precoUnitCents: 100, descontoPct: 4 });
    expect(n.precoFinalUnitCents).toBe(96);
    expect(n.descontoEfetivoPct).toBe(4);
    expect(n.descontoParaAlcadaPct).toBe(4);
  });

  it("efetivo sai em % com 2 casas", () => {
    const n = negociacaoDoItem({ precoTabelaCents: 23000, precoUnitCents: 22000, descontoPct: 0 });
    expect(n.descontoEfetivoPct).toBe(4.35);
    expect(n.concedidoCents).toBe(1000);
  });
});

describe("vereditoDeAlcada", () => {
  const comTabela = (final: number, tabela = 100) =>
    negociacaoDoItem({ precoTabelaCents: tabela, precoUnitCents: final, descontoPct: 0 });

  it("dentro até o teto, inclusive no teto", () => {
    expect(vereditoDeAlcada(comTabela(96), 5)).toBe("dentro");
    expect(vereditoDeAlcada(comTabela(95), 5)).toBe("dentro");
  });

  it("acima do teto precisa de aprovação", () => {
    expect(vereditoDeAlcada(comTabela(90), 5)).toBe("precisa_aprovacao");
  });

  it("venda acima da tabela não escala", () => {
    expect(vereditoDeAlcada(comTabela(110), 5)).toBe("dentro");
  });

  it("legado/avulso não tem veredito pela régua nova", () => {
    const legado = negociacaoDoItem({
      precoTabelaCents: null,
      precoUnitCents: 50,
      descontoPct: 50,
    });
    expect(vereditoDeAlcada(legado, 5)).toBe("sem_referencia");
  });
});
