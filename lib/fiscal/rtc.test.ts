import { describe, expect, it } from "vitest";

import {
  motivoCativsnRecusado,
  motivoRtcIncompleto,
  rtcDaConfig,
  rtcDeTesteEm2027,
  rtcParaPayload,
} from "./rtc";

const BASE = {
  rtc_modo: "simples",
  rtc_cativsn: "01",
  rtc_cst: "000",
  rtc_cclass_trib: "000001",
};

/** A alíquota efetiva do Simples do mês (muda com o RBT12). */
const ALIQUOTA_2027 = { competencia: "2027-01-01", pIbsSn: 1.4487, pCbsSn: 0.0161 };

/** O grupo de teste de 2026: cClassTrib 000001, IBS 0,10% e CBS 0,90%. */
const ALIQUOTA_DE_TESTE = { competencia: "2027-01-01", pIbsSn: 0.1, pCbsSn: 0.9 };

describe("rtcDaConfig", () => {
  it("monta o bloco do Simples quando tudo está preenchido", () => {
    expect(rtcDaConfig(BASE, ALIQUOTA_2027, "2027-03-01")).toEqual({
      modo: "simples",
      cativsn: "01",
      cst: "000",
      cclassTrib: "000001",
      pIbsSn: 1.4487,
      pCbsSn: 0.0161,
      competenciaAliquota: "2027-01-01",
    });
  });

  it("recusa configuração pela metade em vez de emitir com alíquota parcial", () => {
    expect(rtcDaConfig(BASE, null, "2027-03-01")).toBeNull();
    expect(rtcDaConfig({ ...BASE, rtc_cativsn: null }, ALIQUOTA_2027)).toBeNull();
    expect(rtcDaConfig({ ...BASE, rtc_cclass_trib: "123" }, ALIQUOTA_2027)).toBeNull();
    expect(rtcDaConfig({ ...BASE, rtc_cativsn: "1" }, ALIQUOTA_2027)).toBeNull();
    expect(rtcDaConfig({ ...BASE, rtc_modo: null }, ALIQUOTA_2027)).toBeNull();
    expect(rtcDaConfig({ ...BASE, rtc_cst: "200" }, ALIQUOTA_2027)).toBeNull();
  });

  it("monta o regime regular com as três alíquotas", () => {
    expect(
      rtcDaConfig(
        {
          rtc_modo: "regular",
          rtc_cativsn: "01",
          rtc_cst: "000",
          rtc_cclass_trib: "000001",
          rtc_p_ibs_uf: "0.1",
          rtc_p_ibs_mun: "0",
          rtc_p_cbs: "8.7",
        },
        null,
        "2027-03-01",
      ),
    ).toEqual({
      modo: "regular",
      cativsn: "01",
      cst: "000",
      cclassTrib: "000001",
      pIbsUf: 0.1,
      pIbsMun: 0,
      pCbs: 8.7,
    });
  });

  // ─── O TESTE NEGATIVO DO ACEITE (item 2 da #1248) ─────────────────────────
  //
  // Ligar o RTC numa competência de 2027 com a classificação e as alíquotas de
  // teste de 2026 tem de REPROVAR, não emitir. Em 2026 o mesmo bloco continua
  // válido: é a transição.
  it("recusa o grupo de teste de 2026 numa competência de 2027", () => {
    expect(rtcDaConfig(BASE, ALIQUOTA_DE_TESTE, "2027-01-01")).toBeNull();
    expect(rtcDaConfig(BASE, ALIQUOTA_DE_TESTE, "2027-03-15")).toBeNull();
    expect(rtcDeTesteEm2027(rtcDaConfig(BASE, ALIQUOTA_DE_TESTE, null), "2027-01-01")).toBe(
      true,
    );

    // Em 2026, o mesmo bloco é o comportamento correto.
    expect(rtcDaConfig(BASE, ALIQUOTA_DE_TESTE, "2026-12-31")).not.toBeNull();
    expect(rtcDeTesteEm2027(rtcDaConfig(BASE, ALIQUOTA_DE_TESTE, null), "2026-12-31")).toBe(
      false,
    );
  });

  it("a recusa do teste em 2027 nomeia o campo e o motivo", () => {
    expect(motivoRtcIncompleto(BASE, ALIQUOTA_DE_TESTE, "2027-01-01")).toMatch(
      /teste de 2026/,
    );
  });

  it("a alíquota 0% do IBS viaja como zero, não como ausente", () => {
    // 6ª faixa do Anexo I: IBS 0%, CBS 34,02% da alíquota do DAS. O zero tem de
    // chegar ao sidecar — é ele que mantém o gTribSN no total (rejeição 1275).
    const r = rtcParaPayload(
      rtcDaConfig(BASE, { competencia: "2027-01-01", pIbsSn: 0, pCbsSn: 3.2149 }, "2027-01-01"),
    );
    expect(r).toMatchObject({ p_ibs_sn: 0, p_cbs_sn: 3.2149 });
    expect(Object.prototype.hasOwnProperty.call(r, "p_ibs_sn")).toBe(true);
  });
});

describe("motivoRtcIncompleto", () => {
  it("nomeia o campo que falta", () => {
    expect(motivoRtcIncompleto({})).toMatch(/modo do IBS/);
    expect(motivoRtcIncompleto({ ...BASE, rtc_cst: null })).toMatch(/CST/);
    expect(motivoRtcIncompleto({ ...BASE, rtc_cativsn: null })).toMatch(/cAtivSN/);
    expect(motivoRtcIncompleto(BASE, null)).toMatch(/alíquota efetiva do Simples/);
    expect(motivoRtcIncompleto(BASE, ALIQUOTA_2027)).toBeNull();
  });

  it("recusa cAtivSN 05–09 com mensagem de mercadoria", () => {
    for (const codigo of ["05", "06", "07", "08", "09"]) {
      expect(
        motivoRtcIncompleto({ ...BASE, rtc_cativsn: codigo }, ALIQUOTA_2027),
      ).toMatch(new RegExp(`cAtivSN ${codigo}.*não se aplica a NF-e de mercadoria`));
    }
    // Os de mercadoria seguem aceitos.
    for (const codigo of ["01", "02", "03", "04", "90"]) {
      expect(
        motivoRtcIncompleto({ ...BASE, rtc_cativsn: codigo }, ALIQUOTA_2027),
      ).toBeNull();
    }
  });

  it("a mesma recusa de mercadoria vale para o cAtivSN do item", () => {
    for (const codigo of ["05", "06", "07", "08", "09"]) {
      expect(motivoCativsnRecusado(codigo)).toMatch(
        new RegExp(`cAtivSN ${codigo}.*não se aplica a NF-e de mercadoria`),
      );
    }
    expect(motivoCativsnRecusado("90")).toBeNull();
    expect(motivoCativsnRecusado("1")).toMatch(/2 dígitos/);
    expect(motivoCativsnRecusado("")).toMatch(/2 dígitos/);
  });
});

describe("rtcParaPayload", () => {
  it("leva só as chaves do modo configurado", () => {
    expect(rtcParaPayload(rtcDaConfig(BASE, ALIQUOTA_2027, "2027-03-01"))).toEqual({
      incluir: true,
      modo: "simples",
      cativsn: "01",
      cst: "000",
      cclass_trib: "000001",
      competencia_aliquota: "2027-01-01",
      p_ibs_sn: 1.4487,
      p_cbs_sn: 0.0161,
    });
    expect(rtcParaPayload(null)).toBeNull();
  });
});
