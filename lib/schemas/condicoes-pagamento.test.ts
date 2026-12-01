/**
 * O contrato das condições de pagamento (0370) — o que a rota aceita.
 *
 * `prazo_dias` 0 é à vista; `instrumento` é fechado porque a fase do recebível
 * lê esse valor para decidir se a cobrança nasce na liberação. Nome vazio e
 * prazo negativo são recusados na borda, não no banco.
 */
import { describe, expect, it } from "vitest";

import {
  condicaoPagamentoCreateSchema,
  condicaoPagamentoPatchSchema,
  INSTRUMENTOS_DE_PAGAMENTO,
} from "./condicoes-pagamento";

describe("condicaoPagamentoCreateSchema", () => {
  it("aceita a condição mínima: nome e prazo", () => {
    expect(condicaoPagamentoCreateSchema.parse({ nome: "Boleto 30", prazo_dias: 30 })).toEqual({
      nome: "Boleto 30",
      prazo_dias: 30,
      ativo: true,
    });
  });

  it("0 = à vista; instrumento nulo é condição legada", () => {
    const c = condicaoPagamentoCreateSchema.parse({
      nome: "À vista",
      prazo_dias: 0,
      instrumento: null,
    });
    expect(c.prazo_dias).toBe(0);
    expect(c.instrumento).toBeNull();
  });

  it("recusa nome curto/vazio e prazo negativo", () => {
    expect(condicaoPagamentoCreateSchema.safeParse({ nome: " ", prazo_dias: 0 }).success).toBe(false);
    expect(condicaoPagamentoCreateSchema.safeParse({ nome: "B", prazo_dias: 0 }).success).toBe(false);
    expect(
      condicaoPagamentoCreateSchema.safeParse({ nome: "Boleto", prazo_dias: -1 }).success,
    ).toBe(false);
  });

  it("só aceita os instrumentos que o banco aceita", () => {
    for (const instrumento of INSTRUMENTOS_DE_PAGAMENTO) {
      expect(
        condicaoPagamentoCreateSchema.safeParse({ nome: "Xi", prazo_dias: 0, instrumento }).success,
      ).toBe(true);
    }
    expect(
      condicaoPagamentoCreateSchema.safeParse({ nome: "Xi", prazo_dias: 0, instrumento: "fiado" })
        .success,
    ).toBe(false);
  });
});

describe("condicaoPagamentoPatchSchema", () => {
  it("aceita alteração parcial (só ativo)", () => {
    expect(condicaoPagamentoPatchSchema.parse({ ativo: false })).toEqual({ ativo: false });
  });

  it("aceita remover o instrumento", () => {
    expect(condicaoPagamentoPatchSchema.parse({ instrumento: null })).toEqual({ instrumento: null });
  });

  it("recusa campo inválido", () => {
    expect(condicaoPagamentoPatchSchema.safeParse({ prazo_dias: -2 }).success).toBe(false);
    expect(condicaoPagamentoPatchSchema.safeParse({ nome: "" }).success).toBe(false);
  });
});
