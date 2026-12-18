import { describe, expect, it } from "vitest";

import { calcularAliquotaSn } from "./rtc-aliquotas";
import { derivarLinhaDaRfb } from "./rtc-aliquota-rfb";

describe("derivação da linha da RFB", () => {
  it("reproduz o par efetivo da RFB na multiplicação canônica (0,42% / 3,10%)", () => {
    const r = derivarLinhaDaRfb(0.42, 3.1, "2027-01-01");
    expect(r).not.toBeNull();
    if (!r) return;
    expect(r.p_ibs_sn).toBe(0.42);
    expect(r.p_cbs_sn).toBe(3.1);
    expect(r.aliquota_das).toBe(3.52);
    expect(r.p_ibs_partilha + r.p_cbs_partilha).toBeCloseTo(100, 4);
    expect(r.memoria_calculo).toContain("API RFB (2027-01-01)");
    expect(r.memoria_calculo).toContain("3.52%");
    const calc = calcularAliquotaSn({
      aliquotaDas: r.aliquota_das,
      pIbsPartilha: r.p_ibs_partilha,
      pCbsPartilha: r.p_cbs_partilha,
    });
    expect(calc.pIbsSn).toBe(0.42);
    expect(calc.pCbsSn).toBe(3.1);
  });

  it("aceita IBS 0% e os dois tributos zerados, com memória não vazia", () => {
    const somenteCbs = derivarLinhaDaRfb(0, 3.2149, "2027-03-01");
    expect(somenteCbs).toMatchObject({ aliquota_das: 3.2149, p_ibs_sn: 0, p_cbs_sn: 3.2149 });
    expect(somenteCbs?.memoria_calculo).toMatch(/pIBSSN 0%/);

    const zero = derivarLinhaDaRfb(0, 0, "2027-01-01");
    expect(zero).toMatchObject({ aliquota_das: 0, p_ibs_sn: 0, p_cbs_sn: 0 });
    expect(zero?.memoria_calculo.trim().length).toBeGreaterThan(0);
  });

  it("recusa valor fora da faixa em vez de arredondar", () => {
    expect(derivarLinhaDaRfb(-0.1, 1, "2027-01-01")).toBeNull();
    expect(derivarLinhaDaRfb(0.1, 100.1, "2027-01-01")).toBeNull();
    expect(derivarLinhaDaRfb(Number.NaN, 1, "2027-01-01")).toBeNull();
  });

  it("reproduz também o par de referência da contadora (0,0161% / 1,4487%)", () => {
    const r = derivarLinhaDaRfb(0.0161, 1.4487, "2027-01-01");
    expect(r).not.toBeNull();
    if (!r) return;
    const calc = calcularAliquotaSn({
      aliquotaDas: r.aliquota_das,
      pIbsPartilha: r.p_ibs_partilha,
      pCbsPartilha: r.p_cbs_partilha,
    });
    expect(calc.pIbsSn).toBe(0.0161);
    expect(calc.pCbsSn).toBe(1.4487);
  });
});
