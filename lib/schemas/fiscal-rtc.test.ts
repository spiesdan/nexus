import { describe, expect, it } from "vitest";

import { pendenciasParaFieldErrors, problemasDoProdutoRtc } from "@/lib/fiscal/rtc-produto";
import { normalizarCompetencia, partilhaDeReferencia } from "@/lib/fiscal/rtc-aliquotas";
import { configFiscalSchema } from "./fiscal";
import {
  colocarAliquotaSnSchema,
  consultarRfbSchema,
  normalizarLinhaAliquotaRtc,
} from "./fiscal-rtc";
import { produtoCreateSchema, produtoPatchSchema } from "./produtos";

const ALIQUOTA_BASE = {
  competencia: "2027-01-01",
  aliquota_das: 9.45,
  anexo: 1,
  faixa: 1,
  p_ibs_partilha: 0.17,
  p_cbs_partilha: 15.33,
  observacao: "Anexo I",
};

describe("schema da alíquota mensal do Simples", () => {
  it("aceita o corpo manual com competência normalizável", () => {
    expect(colocarAliquotaSnSchema.safeParse(ALIQUOTA_BASE).success).toBe(true);
    for (const comp of ["2027-01", "01/2027", "2027-01-15"]) {
      const r = colocarAliquotaSnSchema.safeParse({ ...ALIQUOTA_BASE, competencia: comp });
      expect(r.success, comp).toBe(true);
      if (r.success) expect(normalizarCompetencia(r.data.competencia)).toBe("2027-01-01");
    }
  });

  it("não aceita p_ibs_sn/p_cbs_sn/fonte do cliente e recusa chave desconhecida", () => {
    for (const extra of [
      { p_ibs_sn: 0.0161 },
      { p_cbs_sn: 1.4487 },
      { fonte: "rfb" },
      { memoria_calculo: "vazia" },
      { organization_id: "x" },
    ]) {
      expect(colocarAliquotaSnSchema.safeParse({ ...ALIQUOTA_BASE, ...extra }).success).toBe(false);
    }
  });

  it("recusa partilha/alíquota fora de faixa, anexo/faixa inválidos e competência ruim", () => {
    for (const caso of [
      { p_ibs_partilha: 101 },
      { p_cbs_partilha: -1 },
      { aliquota_das: 100.01 },
      { aliquota_das: -0.1 },
      { anexo: 6 },
      { faixa: 0 },
      { competencia: "março" },
      { observacao: "x".repeat(501) },
    ]) {
      expect(colocarAliquotaSnSchema.safeParse({ ...ALIQUOTA_BASE, ...caso }).success, JSON.stringify(caso)).toBe(
        false,
      );
    }
  });

  it("consulta RFB aceita só competência, estrito", () => {
    expect(consultarRfbSchema.safeParse({ competencia: "2027-01" }).success).toBe(true);
    expect(consultarRfbSchema.safeParse({ competencia: "2027-01", extra: 1 }).success).toBe(false);
  });

  it("normaliza numerics vindos como texto do PostgREST", () => {
    const linha = normalizarLinhaAliquotaRtc({
      competencia: "2027-01-01",
      aliquota_das: "9.4500",
      anexo: 1,
      faixa: "1",
      p_ibs_partilha: "0.1700",
      p_cbs_partilha: "15.3300",
      p_ibs_sn: "0.0161",
      p_cbs_sn: "1.4487",
      memoria_calculo: "9.45% × 0.17% = 0.0161% (IBS); 9.45% × 15.33% = 1.4487% (CBS)",
      fonte: "manual",
      observacao: null,
    });
    expect(linha).toMatchObject({ aliquota_das: 9.45, p_ibs_sn: 0.0161, p_cbs_sn: 1.4487, anexo: 1 });
  });

  it("expõe a partilha oficial de referência só do Anexo I (faixas 1–5 e 6)", () => {
    expect(partilhaDeReferencia(1, 1)).toMatchObject({ pCbsPartilha: 15.33, pIbsPartilha: 0.17 });
    expect(partilhaDeReferencia(1, 5)).toMatchObject({ pCbsPartilha: 15.33, pIbsPartilha: 0.17 });
    expect(partilhaDeReferencia(1, 6)).toMatchObject({ pCbsPartilha: 34.02, pIbsPartilha: 0 });
    expect(partilhaDeReferencia(2, 1)).toBeNull();
    expect(partilhaDeReferencia(1, 7)).toBeNull();
  });
});

describe("schema da configuração fiscal com RTC", () => {
  it("aceita rtc_* válidos, inclusive null para limpar, e recusa formatos/faixas", () => {
    expect(
      configFiscalSchema.safeParse({
        rtc_modo: "simples",
        rtc_cativsn: "01",
        rtc_cst: "000",
        rtc_cclass_trib: "000001",
      }).success,
    ).toBe(true);
    expect(
      configFiscalSchema.safeParse({
        rtc_modo: null,
        rtc_cativsn: null,
        rtc_cst: null,
        rtc_cclass_trib: null,
        rtc_p_ibs_uf: null,
        rtc_p_ibs_mun: null,
        rtc_p_cbs: null,
      }).success,
    ).toBe(true);
    for (const caso of [
      { rtc_modo: "outro" },
      { rtc_cativsn: "10" },
      { rtc_cativsn: "1" },
      { rtc_cst: "00" },
      { rtc_cclass_trib: "00001" },
      { rtc_p_ibs_uf: 101 },
      { rtc_p_cbs: -1 },
    ]) {
      expect(configFiscalSchema.safeParse(caso).success, JSON.stringify(caso)).toBe(false);
    }
  });
});

describe("schema e regras de RTC do produto", () => {
  const BASE = { codigo: "P1", nome: "Produto", preco_cents: 1000 };

  it("aceita os campos RTC válidos no create e no patch", () => {
    const r = produtoCreateSchema.safeParse({
      ...BASE,
      cst_ibscbs: "200",
      cclass_trib: "200035",
      p_red_ibs: 60,
      p_red_cbs: 60,
      cativsn: "01",
    });
    expect(r.success).toBe(true);
    expect(produtoPatchSchema.safeParse({ cativsn: "02" }).success).toBe(true);
  });

  it("recusa formato/faixa/cAtivSN inválidos no schema", () => {
    for (const caso of [
      { cst_ibscbs: "20" },
      { cclass_trib: "20003" },
      { p_red_ibs: 100 },
      { p_red_cbs: -1 },
      { p_red_ibs: 99.999 },
      { cativsn: "05" },
      { cativsn: "14" },
      { cativsn: "99" },
    ]) {
      expect(produtoCreateSchema.safeParse({ ...BASE, ...caso }).success, JSON.stringify(caso)).toBe(
        false,
      );
    }
  });

  it("espelha a coerência CST × cClassTrib e o 90 fail-closed no produto", () => {
    expect(problemasDoProdutoRtc({ cst_ibscbs: "200", cclass_trib: "000001" })).toEqual([
      expect.objectContaining({ campo: "cclass_trib" }),
    ]);
    expect(problemasDoProdutoRtc({ cst_ibscbs: "000", cclass_trib: "000001" })).toEqual([]);
    expect(problemasDoProdutoRtc({ cativsn: "90", cclass_trib: "000001" })).toEqual([
      expect.objectContaining({ campo: "cativsn" }),
    ]);
    expect(pendenciasParaFieldErrors([{ campo: "cativsn", motivo: "x" }])).toEqual({
      cativsn: ["x"],
    });
  });
});
