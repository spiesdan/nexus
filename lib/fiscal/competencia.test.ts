import { describe, expect, it } from "vitest";

import { competenciaDaEmissao } from "./competencia";
import { decidirIbsCbsDaCompetencia } from "./ibscbs-2027";

/**
 * A VIRADA DE 2027 NO FUSO DE BRASÍLIA, NÃO NO UTC DO CONTÊINER.
 *
 * Os dois instantes abaixo são o mesmo par que separa a decisão certa da
 * errada: em UTC, o primeiro já é 01/01/2027; em Brasília ainda é 31/12/2026.
 * A nota das 23h30 de 31/12 é de 2026 e leva o grupo de teste; a das 00h30 de
 * 01/01 é de 2027 e, sem RTC, sai sem o grupo.
 */
describe("competência da emissão", () => {
  it("23h30 de 31/12/2026 em Brasília ainda é competência 2026", () => {
    const instante = new Date("2026-12-31T23:30:00-03:00");
    // Prova de que o defeito era real: o dia UTC já virou.
    expect(instante.toISOString().slice(0, 10)).toBe("2027-01-01");
    expect(competenciaDaEmissao(instante)).toBe("2026-12-31");

    const decisao = decidirIbsCbsDaCompetencia({
      dataCompetencia: competenciaDaEmissao(instante),
      rtcConfigurado: false,
    });
    expect(decisao).toEqual({ incluir: true, aviso: null });
  });

  it("00h30 de 01/01/2027 em Brasília é competência 2027 e omite sem RTC", () => {
    const instante = new Date("2027-01-01T00:30:00-03:00");
    expect(competenciaDaEmissao(instante)).toBe("2027-01-01");

    const decisao = decidirIbsCbsDaCompetencia({
      dataCompetencia: competenciaDaEmissao(instante),
      rtcConfigurado: false,
    });
    expect(decisao.incluir).toBe(false);
    expect(decisao.aviso).toContain("sem o grupo IBSCBS");
  });

  it("o resto do dia 31/12 continua em 2026, mesmo depois das 21h", () => {
    expect(competenciaDaEmissao(new Date("2026-12-31T21:00:00-03:00"))).toBe("2026-12-31");
    expect(competenciaDaEmissao(new Date("2026-12-31T23:59:59-03:00"))).toBe("2026-12-31");
  });

  it("segue o fuso da UF do emitente; a organização é só fallback", () => {
    // Manaus é UTC−4: 03h30Z de 01/01/2027 ainda é 23h30 de 31/12/2026.
    expect(competenciaDaEmissao(new Date("2027-01-01T03:30:00Z"), "AM")).toBe(
      "2026-12-31",
    );
    // O caso divergente do aceite: a org escolheu São Paulo, mas a nota é do AM.
    // Mutação para o fuso da organização devolveria 2027-01-01 e reprova aqui.
    expect(
      competenciaDaEmissao(
        new Date("2027-01-01T03:30:00Z"),
        "AM",
        "America/Sao_Paulo",
      ),
    ).toBe("2026-12-31");
    // A UF vence mesmo quando a org está em outro fuso.
    expect(
      competenciaDaEmissao(new Date("2027-01-01T03:30:00Z"), "SP", "America/Manaus"),
    ).toBe("2027-01-01");
    // UF ausente/desconhecida cai no fuso da organização, se válido.
    expect(
      competenciaDaEmissao(new Date("2027-01-01T03:30:00Z"), null, "America/Manaus"),
    ).toBe("2026-12-31");
    expect(
      competenciaDaEmissao(new Date("2027-01-01T03:30:00Z"), "XX", "America/Manaus"),
    ).toBe("2026-12-31");
    // Sem UF e sem fuso válido, o padrão do produto (São Paulo) decide.
    expect(
      competenciaDaEmissao(new Date("2027-01-01T02:30:00Z"), "XX", "Fuso/Inventado"),
    ).toBe("2026-12-31");
    expect(competenciaDaEmissao(new Date("2027-01-01T02:30:00Z"))).toBe(
      "2026-12-31",
    );
  });
});
