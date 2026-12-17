import { describe, expect, it } from "vitest";

import {
  atualizarFiscalInvoiceDraftSchema,
  criarFiscalInvoiceDraftSchema,
  fiscalInvoiceDraftPayloadSchema,
  ITENS_MAX,
  PAYLOAD_MAX_BYTES,
} from "./fiscal-invoice-drafts";

const CONTATO = "11111111-1111-4111-8111-111111111111";
const PRODUTO = "22222222-2222-4222-8222-222222222222";

/**
 * Envelope COMPLETO: os 3 campos de cliente/contato, os 3 de destinatário,
 * os 8 de entrega, os 8 de item e os 26 campos de extras/frete (25 do
 * ExtrasDoFormulario + frete_cents da avulsa). Nenhum campo da tela fica de fora.
 */
const COMPLETO = {
  cliente: {
    contato_id: CONTATO,
    nome: "Mercado Central",
    documento: "12345678901",
  },
  destinatario: {
    nome: "Mercado Central Ltda",
    documento: "12345678000199",
    ie: "ISENTO",
  },
  entrega: {
    logradouro: "Rua X",
    numero: "10",
    complemento: "Sala 1",
    bairro: "Centro",
    municipio: "Canoinhas",
    codigo_municipio: "4203303",
    uf: "SC",
    cep: "89460-000",
  },
  itens: [
    {
      product_id: PRODUTO,
      codigo: "SKU-1",
      descricao: "Produto teste",
      quantidade: "2",
      preco_cents: "10.50",
      desconto_pct: "10",
      ncm: "12345678",
      unidade: "UN",
    },
  ],
  extras: {
    frete_cents: "500",
    transporte: {
      modalidade: "0",
      transportador_nome: "Transportes X",
      transportador_documento: "12345678000199",
      volumes_quantidade: "1",
      volumes_especie: "CAIXAS",
      peso_liquido: "1.5",
      peso_bruto: "2.0",
    },
    pagamento: {
      forma_pagamento: "01",
      descricao_pagamento: "À vista",
      parcelas: "1",
      primeiro_vencimento: "2026-12-31",
      dias_entre: "30",
    },
    dados_adicionais: {
      informacoes_complementares: "Obrigado",
      informacoes_fisco: "Fisco",
    },
  },
};

describe("fiscalInvoiceDraftPayloadSchema — parcial, estrito e técnico", () => {
  it("aceita rascunho vazio e parcial, sem exigir prontidão de emissão", () => {
    expect(fiscalInvoiceDraftPayloadSchema.safeParse({}).success).toBe(true);
    expect(
      fiscalInvoiceDraftPayloadSchema.safeParse({
        cliente: { nome: "Mercado" },
        itens: [],
      }).success,
    ).toBe(true);
    expect(
      fiscalInvoiceDraftPayloadSchema.safeParse({
        itens: [{ descricao: "Só a descrição" }],
        extras: { transporte: { modalidade: "9" } },
      }).success,
    ).toBe(true);
  });

  it("aceita o envelope completo e preserva todos os campos no round-trip", () => {
    const parsed = fiscalInvoiceDraftPayloadSchema.safeParse(COMPLETO);
    expect(parsed.success).toBe(true);
    if (parsed.success) expect(parsed.data).toEqual(COMPLETO);
    expect(Object.keys(COMPLETO.extras.transporte)).toHaveLength(7);
    expect(Object.keys(COMPLETO.extras.pagamento)).toHaveLength(5);
    expect(Object.keys(COMPLETO.extras.dados_adicionais)).toHaveLength(2);
    expect(Object.keys(COMPLETO.destinatario)).toHaveLength(3);
    expect(Object.keys(COMPLETO.entrega)).toHaveLength(8);
    expect(Object.keys(COMPLETO.itens[0]!)).toHaveLength(8);
  });

  it("aceita preço decimal como string do input (10.50, 10.5, 0 e vazio)", () => {
    for (const preco of ["10.50", "10.5", "0", "20000000", ""]) {
      const parsed = fiscalInvoiceDraftPayloadSchema.safeParse({
        itens: [{ preco_cents: preco }],
      });
      expect(parsed.success, preco).toBe(true);
      if (parsed.success) expect(parsed.data.itens?.[0]?.preco_cents).toBe(preco);
    }
  });

  it("faz trim nas strings, como o contrato pede", () => {
    const parsed = fiscalInvoiceDraftPayloadSchema.safeParse({
      cliente: { nome: "  Mercado Central  " },
      itens: [{ descricao: "  Produto  " }],
    });
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.cliente?.nome).toBe("Mercado Central");
      expect(parsed.data.itens?.[0]?.descricao).toBe("Produto");
    }
  });

  it("recusa chave desconhecida em QUALQUER nível (strict real, não strip)", () => {
    const casos: unknown[] = [
      { ...COMPLETO, campo_inventado: "x" },
      { cliente: { nome: "Mercado", extra: "x" } },
      { destinatario: { nome: "Mercado", extra: "x" } },
      { entrega: { logradouro: "Rua X", extra: "x" } },
      { itens: [{ descricao: "Produto", extra: "x" }] },
      { extras: { frete_cents: "0", extra: "x" } },
      { extras: { transporte: { modalidade: "9", extra: "x" } } },
      { extras: { pagamento: { parcelas: "1", extra: "x" } } },
      { extras: { dados_adicionais: { informacoes_fisco: "x", extra: "x" } } },
    ];
    for (const caso of casos) {
      expect(fiscalInvoiceDraftPayloadSchema.safeParse(caso).success, JSON.stringify(caso)).toBe(
        false,
      );
    }
  });

  it("recusa payload não-objeto", () => {
    for (const caso of [null, undefined, [], ["x"], "texto", 42, true]) {
      expect(fiscalInvoiceDraftPayloadSchema.safeParse(caso).success).toBe(false);
      expect(criarFiscalInvoiceDraftSchema.safeParse({ payload: caso }).success).toBe(false);
    }
  });

  it("recusa tipo/faixa/formato inválido nos campos numéricos e ids", () => {
    const invalidos: unknown[] = [
      { cliente: { contato_id: "nao-e-uuid" } },
      { cliente: { nome: 123 } },
      { itens: [{ product_id: "nao-e-uuid" }] },
      { itens: [{ quantidade: "0" }] },
      { itens: [{ quantidade: "1.5" }] },
      { itens: [{ quantidade: "abc" }] },
      { itens: [{ quantidade: 2 }] },
      { itens: [{ preco_cents: "-1" }] },
      { itens: [{ preco_cents: "20000000.01" }] },
      { itens: [{ preco_cents: "10,50" }] },
      { itens: [{ preco_cents: "abc" }] },
      { itens: [{ desconto_pct: "101" }] },
      { itens: [{ desconto_pct: "-1" }] },
      { extras: { frete_cents: "-1" } },
      { extras: { transporte: { modalidade: "99" } } },
      { extras: { transporte: { volumes_quantidade: "0" } } },
      { extras: { transporte: { peso_liquido: "1000000" } } },
      { extras: { pagamento: { forma_pagamento: "00" } } },
      { extras: { pagamento: { parcelas: "121" } } },
      { extras: { pagamento: { dias_entre: "366" } } },
      { extras: { pagamento: { primeiro_vencimento: "31/12/2026" } } },
    ];
    for (const caso of invalidos) {
      expect(fiscalInvoiceDraftPayloadSchema.safeParse(caso).success, JSON.stringify(caso)).toBe(
        false,
      );
    }
  });

  it("respeita o cap de itens e os tetos de string no limite (aceita no teto, recusa acima)", () => {
    const noTeto = Array.from({ length: ITENS_MAX }, (_, i) => ({ descricao: `Item ${i}` }));
    expect(fiscalInvoiceDraftPayloadSchema.safeParse({ itens: noTeto }).success).toBe(true);
    expect(
      fiscalInvoiceDraftPayloadSchema.safeParse({ itens: [...noTeto, { descricao: "extra" }] })
        .success,
    ).toBe(false);

    expect(
      fiscalInvoiceDraftPayloadSchema.safeParse({ itens: [{ descricao: "x".repeat(120) }] })
        .success,
    ).toBe(true);
    expect(
      fiscalInvoiceDraftPayloadSchema.safeParse({ itens: [{ descricao: "x".repeat(121) }] })
        .success,
    ).toBe(false);
    expect(
      fiscalInvoiceDraftPayloadSchema.safeParse({ cliente: { nome: "x".repeat(200) } }).success,
    ).toBe(true);
    expect(
      fiscalInvoiceDraftPayloadSchema.safeParse({ cliente: { nome: "x".repeat(201) } }).success,
    ).toBe(false);
    expect(
      fiscalInvoiceDraftPayloadSchema.safeParse({
        extras: { dados_adicionais: { informacoes_complementares: "x".repeat(5000) } },
      }).success,
    ).toBe(true);
    expect(
      fiscalInvoiceDraftPayloadSchema.safeParse({
        extras: { dados_adicionais: { informacoes_complementares: "x".repeat(5001) } },
      }).success,
    ).toBe(false);
  });

  it("recusa payload acima do teto técnico de bytes (256 KiB)", () => {
    expect(PAYLOAD_MAX_BYTES).toBe(262_144);
    expect(
      fiscalInvoiceDraftPayloadSchema.safeParse({
        cliente: { nome: "x".repeat(PAYLOAD_MAX_BYTES + 1) },
      }).success,
    ).toBe(false);
  });

  it("o corpo do POST/PATCH é estrito: não aceita organization_id nem versão inválida", () => {
    expect(criarFiscalInvoiceDraftSchema.safeParse({ payload: {} }).success).toBe(true);
    expect(
      criarFiscalInvoiceDraftSchema.safeParse({ payload: {}, organization_id: CONTATO }).success,
    ).toBe(false);
    expect(criarFiscalInvoiceDraftSchema.safeParse({}).success).toBe(false);
    expect(
      atualizarFiscalInvoiceDraftSchema.safeParse({ version: 1, payload: {} }).success,
    ).toBe(true);
    expect(
      atualizarFiscalInvoiceDraftSchema.safeParse({ version: 0, payload: {} }).success,
    ).toBe(false);
    expect(
      atualizarFiscalInvoiceDraftSchema.safeParse({ version: 1, payload: {}, extra: true })
        .success,
    ).toBe(false);
    expect(atualizarFiscalInvoiceDraftSchema.safeParse({ payload: {} }).success).toBe(false);
  });
});
