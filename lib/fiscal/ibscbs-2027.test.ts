import { describe, expect, it } from "vitest";

import { decidirIbsCbsDaCompetencia, VIRADA_IBSCBS } from "./ibscbs-2027";

/**
 * O TESTE DA VIRADA — 2026 emite como hoje; 2027 sem RTC não emite a alíquota
 * de teste (0,10%/0,90% com cClassTrib 000001).
 */
describe("guarda do IBSCBS na virada de 2027", () => {
  it("competência de 2026 mantém o grupo de transição", () => {
    expect(
      decidirIbsCbsDaCompetencia({ dataCompetencia: "2026-12-31", rtcConfigurado: false }),
    ).toEqual({ incluir: true, aviso: null });
  });

  it("01/01/2027 sem RTC NÃO inclui o grupo e avisa o motivo", () => {
    const decisao = decidirIbsCbsDaCompetencia({
      dataCompetencia: VIRADA_IBSCBS,
      rtcConfigurado: false,
    });
    expect(decisao.incluir).toBe(false);
    expect(decisao.aviso).toContain("sem o grupo IBSCBS");
    expect(decisao.aviso).toContain("sem crédito");
  });

  it("2027 com RTC configurado volta a incluir", () => {
    expect(
      decidirIbsCbsDaCompetencia({ dataCompetencia: "2027-01-01", rtcConfigurado: true }),
    ).toEqual({ incluir: true, aviso: null });
  });

  it("competência posterior também é protegida (não é só o dia da virada)", () => {
    expect(
      decidirIbsCbsDaCompetencia({ dataCompetencia: "2027-06-15", rtcConfigurado: false }).incluir,
    ).toBe(false);
  });
});
