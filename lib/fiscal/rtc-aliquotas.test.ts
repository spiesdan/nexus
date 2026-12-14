import { describe, expect, it } from "vitest";

import {
  avisoDaAliquotaDoMes,
  calcularAliquotaSn,
  competenciaDoMes,
  competenciaDoMesDoDia,
  competenciaValida,
  normalizarCompetencia,
  rotuloDaCompetencia,
} from "./rtc-aliquotas";

describe("competência da alíquota do Simples", () => {
  it("usa o mês de Brasília, não o de UTC", () => {
    // 01/01/2027 01:00 UTC = 31/12/2026 22:00 em São Paulo. A competência da
    // nota é DEZEMBRO — errar isso aplica a alíquota do mês seguinte.
    expect(competenciaDoMes(new Date("2027-01-01T01:00:00Z"))).toBe("2026-12-01");
    expect(competenciaDoMes(new Date("2027-01-01T03:00:00Z"))).toBe("2027-01-01");
  });

  it("o fuso passado muda o mês; São Paulo fixo reprova", () => {
    // 03:30Z de 01/01/2027 é 23:30 de 31/12/2026 em Manaus e 00:30 de
    // 01/01/2027 em São Paulo. A alíquota é a do mês do ESTABELECIMENTO.
    const instante = new Date("2027-01-01T03:30:00Z");
    expect(competenciaDoMes(instante, "America/Manaus")).toBe("2026-12-01");
    expect(competenciaDoMes(instante, "America/Sao_Paulo")).toBe("2027-01-01");
  });

  it("aceita só o primeiro dia do mês", () => {
    expect(competenciaValida("2027-01-01")).toBe(true);
    expect(competenciaValida("2027-01-15")).toBe(false);
    expect(competenciaValida("2027-13-01")).toBe(false);
    expect(competenciaValida("2027-1-1")).toBe(false);
    expect(competenciaValida(null)).toBe(false);
  });

  it("o mês da nota vem do dia já resolvido, sem reler o relógio", () => {
    // O dia chega do app (fuso da organização). A linha da alíquota é do MÊS:
    // 31/12/2026 busca 2026-12-01, e 01/01/2027 busca 2027-01-01 — sem uma
    // segunda leitura de `new Date()`, que à noite cairia no mês seguinte.
    expect(competenciaDoMesDoDia("2026-12-31")).toBe("2026-12-01");
    expect(competenciaDoMesDoDia("2027-01-01")).toBe("2027-01-01");
    expect(competenciaDoMesDoDia("2027-02-28")).toBe("2027-02-01");
    expect(competenciaDoMesDoDia("31/12/2026")).toBeNull();
    expect(competenciaDoMesDoDia("2027-13-01")).toBeNull();
  });

  it("normaliza o que a pessoa digita", () => {
    expect(normalizarCompetencia("2027-03")).toBe("2027-03-01");
    expect(normalizarCompetencia("03/2027")).toBe("2027-03-01");
    expect(normalizarCompetencia("2027-03-20")).toBe("2027-03-01");
    expect(normalizarCompetencia("março")).toBeNull();
    expect(normalizarCompetencia("2027-13")).toBeNull();
  });

  it("rotula mês/ano", () => {
    expect(rotuloDaCompetencia("2027-02-01")).toBe("02/2027");
  });

  it("avisa quando falta a linha do mês — só no Simples", () => {
    const aviso = avisoDaAliquotaDoMes("2027-01-01", false, "simples");
    expect(aviso).toMatch(/01\/2027/);
    expect(aviso).toMatch(/sem o destaque/i);

    expect(avisoDaAliquotaDoMes("2027-01-01", true, "simples")).toBeNull();
    // No regime regular a alíquota é fixa: falta de linha não diz nada.
    expect(avisoDaAliquotaDoMes("2027-01-01", false, "regular")).toBeNull();
    expect(avisoDaAliquotaDoMes("2027-01-01", false, null)).toBeNull();
  });
});

describe("cálculo da alíquota do mês (DAS × partilha)", () => {
  it("reproduz o exemplo da tabela da contadora", () => {
    // 9,45% (Anexo I, faixa 1) × 15,33% = 1,4487% de CBS
    // 9,45% × 0,17% = 0,0161% de IBS
    const r = calcularAliquotaSn({
      aliquotaDas: 9.45,
      pIbsPartilha: 0.17,
      pCbsPartilha: 15.33,
      anexo: 1,
      faixa: 1,
    });
    expect(r.pIbsSn).toBe(0.0161);
    expect(r.pCbsSn).toBe(1.4487);
    expect(r.memorial).toContain("9.45% × 15.33% = 1.4487%");
    expect(r.memorial).toContain("Anexo 1, faixa 1");
  });

  it("IBS 0% na 6ª faixa vira 0, não NaN nem omissão", () => {
    const r = calcularAliquotaSn({
      aliquotaDas: 9.45,
      pIbsPartilha: 0,
      pCbsPartilha: 34.02,
      anexo: 1,
      faixa: 6,
    });
    expect(r.pIbsSn).toBe(0);
    expect(r.pCbsSn).toBe(3.2149);
  });

  it("recusa valor fora da faixa em vez de arredondar", () => {
    expect(() =>
      calcularAliquotaSn({ aliquotaDas: 9.45, pIbsPartilha: 420, pCbsPartilha: 15.33 }),
    ).toThrow(/partilha do IBS/);
    expect(() =>
      calcularAliquotaSn({ aliquotaDas: -1, pIbsPartilha: 0.17, pCbsPartilha: 15.33 }),
    ).toThrow(/alíquota do DAS/);
  });
});
