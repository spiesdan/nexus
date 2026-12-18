import { describe, expect, it } from "vitest";

import { classificacaoDoNcm } from "./classificacao-por-ncm";
import {
  calcularProntidaoRtc,
  competenciaAlvoRtc,
  type EntradaProntidaoRtc,
  type ProdutoParaProntidao,
} from "./rtc-prontidao";

const ALIQUOTA = { competencia: "2027-01-01", linha: { p_ibs_sn: 0.0161, p_cbs_sn: 1.4487 } };

const CONFIG_SIMPLES = {
  rtc_modo: "simples",
  rtc_cativsn: "01",
  rtc_cst: "000",
  rtc_cclass_trib: "000001",
  crt: "1",
  uf: "SC",
};

const PRODUTO: ProdutoParaProntidao = {
  id: "p1",
  codigo: "P1",
  nome: "Sabão",
  ncm: "34011190",
  cst_ibscbs: null,
  cclass_trib: null,
  cativsn: null,
};

function entrada(over: Partial<EntradaProntidaoRtc> = {}): EntradaProntidaoRtc {
  return {
    config: CONFIG_SIMPLES,
    produtosAtivos: [PRODUTO],
    aliquota: ALIQUOTA,
    competenciaAlvo: "2027-01-01",
    ...over,
  };
}

describe("prontidão RTC — organização e produtos efetivos", () => {
  it("libera a org completa no Simples com a alíquota da competência alvo", () => {
    const r = calcularProntidaoRtc(entrada());
    expect(r.ok).toBe(true);
    expect(r.rtc_configurado).toBe(true);
    expect(r.modo).toBe("simples");
    expect(r.pendencias_org).toEqual([]);
    expect(r.produtos_pendentes).toEqual([]);
    expect(r.aliquota).toMatchObject({
      competencia: "2027-01-01",
      necessaria: true,
      presente: true,
      p_ibs_sn: 0.0161,
      p_cbs_sn: 1.4487,
    });
  });

  it("modo null/campos ausentes: lista o que falta e não está configurado", () => {
    const r = calcularProntidaoRtc(
      entrada({ config: { crt: "1", uf: "SC" }, aliquota: { competencia: "2027-01-01", linha: null } }),
    );
    expect(r.ok).toBe(false);
    expect(r.rtc_configurado).toBe(false);
    const campos = r.pendencias_org.map((p) => p.campo);
    expect(campos).toEqual(expect.arrayContaining(["rtc_modo", "rtc_cst", "rtc_cclass_trib", "rtc_cativsn"]));
    // produtos herdam ausência => pendentes
    expect(r.produtos_pendentes[0]?.pendencias.map((p) => p.campo)).toEqual(
      expect.arrayContaining(["cst_ibscbs", "cclass_trib", "cativsn"]),
    );
  });

  it("recusa configuração incompleta: CST/cClassTrib, coerência e cAtivSN", () => {
    const semCst = calcularProntidaoRtc(entrada({ config: { ...CONFIG_SIMPLES, rtc_cst: null } }));
    expect(semCst.ok).toBe(false);
    expect(semCst.pendencias_org.some((p) => p.campo === "rtc_cst")).toBe(true);

    const incoerente = calcularProntidaoRtc(
      entrada({ config: { ...CONFIG_SIMPLES, rtc_cst: "200", rtc_cclass_trib: "000001" } }),
    );
    expect(incoerente.pendencias_org.some((p) => p.motivo.includes("coerente"))).toBe(true);

    const servico = calcularProntidaoRtc(
      entrada({ config: { ...CONFIG_SIMPLES, rtc_cativsn: "10" } }),
    );
    expect(servico.pendencias_org.some((p) => p.campo === "rtc_cativsn")).toBe(true);
  });

  it("regular exige as três alíquotas e não exige linha mensal", () => {
    const base = {
      ...CONFIG_SIMPLES,
      rtc_modo: "regular" as const,
      rtc_p_ibs_uf: 0.1,
      rtc_p_ibs_mun: 0,
      rtc_p_cbs: 8.7,
    };
    const completo = calcularProntidaoRtc(
      entrada({ config: base, aliquota: { competencia: "2027-01-01", linha: null } }),
    );
    expect(completo.ok).toBe(true);
    expect(completo.aliquota.necessaria).toBe(false);

    const faltando = calcularProntidaoRtc(
      entrada({ config: { ...base, rtc_p_cbs: null }, aliquota: { competencia: "2027-01-01", linha: null } }),
    );
    expect(faltando.ok).toBe(false);
    expect(faltando.pendencias_org.some((p) => p.campo === "rtc_p_cbs")).toBe(true);
  });

  it("Simples sem a linha do mês ou com o par de teste de 2026 não libera", () => {
    const semLinha = calcularProntidaoRtc(
      entrada({ aliquota: { competencia: "2027-01-01", linha: null } }),
    );
    expect(semLinha.ok).toBe(false);
    expect(semLinha.aliquota.presente).toBe(false);
    expect(semLinha.pendencias_org.some((p) => p.campo === "aliquota")).toBe(true);

    const teste2026 = calcularProntidaoRtc(
      entrada({ aliquota: { competencia: "2027-01-01", linha: { p_ibs_sn: 0.1, p_cbs_sn: 0.9 } } }),
    );
    expect(teste2026.ok).toBe(false);
    expect(teste2026.pendencias_org.some((p) => p.campo === "aliquota")).toBe(true);
  });

  it("recusa CRT 2/3 ao ativar o Simples (CRT 1 apenas)", () => {
    const r = calcularProntidaoRtc(entrada({ config: { ...CONFIG_SIMPLES, crt: "3" } }));
    expect(r.ok).toBe(false);
    expect(r.pendencias_org.some((p) => p.campo === "crt")).toBe(true);
  });

  it("avalia a classificação efetiva do produto: override coerente vence o padrão da org", () => {
    const overrideOk = calcularProntidaoRtc(
      entrada({
        produtosAtivos: [{ ...PRODUTO, cst_ibscbs: "200", cclass_trib: "200035" }],
      }),
    );
    expect(overrideOk.ok).toBe(true);

    const overrideIncoerente = calcularProntidaoRtc(
      entrada({
        produtosAtivos: [{ ...PRODUTO, cst_ibscbs: "200", cclass_trib: "000001" }],
      }),
    );
    expect(overrideIncoerente.ok).toBe(false);
    expect(overrideIncoerente.produtos_pendentes[0]?.pendencias.some((p) => p.motivo.includes("não combina"))).toBe(
      true,
    );
  });

  it("override parcial herda o outro lado da org e checa o par efetivo", () => {
    const herdaCclass = calcularProntidaoRtc(
      entrada({
        config: { ...CONFIG_SIMPLES, rtc_cst: "200", rtc_cclass_trib: "200035" },
        produtosAtivos: [{ ...PRODUTO, cst_ibscbs: "000" }],
      }),
    );
    expect(herdaCclass.ok).toBe(false);
    expect(herdaCclass.produtos_pendentes[0]?.cclass_trib_efetivo).toBe("200035");
    expect(herdaCclass.produtos_pendentes[0]?.pendencias.some((p) => p.campo === "cclass_trib")).toBe(
      true,
    );
  });

  it("cAtivSN efetivo: 05–14 e 90+000001 reprovam o produto", () => {
    const servico = calcularProntidaoRtc(
      entrada({ produtosAtivos: [{ ...PRODUTO, cativsn: "11" }] }),
    );
    expect(servico.ok).toBe(false);
    expect(servico.produtos_pendentes[0]?.cativsn_efetivo).toBe("11");

    const noventa = calcularProntidaoRtc(
      entrada({ produtosAtivos: [{ ...PRODUTO, cativsn: "90" }] }),
    );
    expect(noventa.ok).toBe(false);
    expect(noventa.produtos_pendentes[0]?.pendencias.some((p) => p.motivo.includes("cAtivSN 90"))).toBe(
      true,
    );
  });

  it("sinaliza o NCM 9619.00.00 para revisão da contadora sem mudar a classificação automática", () => {
    const r = calcularProntidaoRtc(
      entrada({
        produtosAtivos: [{ ...PRODUTO, ncm: "96190000" }],
      }),
    );
    expect(r.ok).toBe(true);
    expect(r.avisos).toHaveLength(1);
    expect(r.avisos[0]?.mensagem).toMatch(/9619\.00\.00/);
    expect(r.avisos[0]?.mensagem).toMatch(/200013/);
    expect(classificacaoDoNcm("96190000")).toMatchObject({ cst: "200", cclassTrib: "200035" });
  });
});

describe("competência alvo do RTC", () => {
  it("antes da virada, a alvo é 2027-01-01", () => {
    expect(competenciaAlvoRtc(new Date("2026-12-17T12:00:00Z"), "SC", "America/Sao_Paulo")).toBe(
      "2027-01-01",
    );
  });

  it("a partir da virada usa o mês corrente no fuso do estabelecimento", () => {
    expect(competenciaAlvoRtc(new Date("2027-03-15T12:00:00Z"), "SC", "America/Sao_Paulo")).toBe(
      "2027-03-01",
    );
    // 01/01/2027 01:00Z ainda é 31/12/2026 em SP: mês corrente é 2026-12 (< virada) -> 2027-01-01
    expect(competenciaAlvoRtc(new Date("2027-01-01T01:00:00Z"), "SP", "America/Sao_Paulo")).toBe(
      "2027-01-01",
    );
    // Manaus às 03:30Z de 01/01/2027 ainda é dezembro; SP às 03:30Z já é janeiro.
    expect(competenciaAlvoRtc(new Date("2027-01-01T03:30:00Z"), "AM", "America/Manaus")).toBe(
      "2027-01-01",
    );
    expect(competenciaAlvoRtc(new Date("2027-02-10T12:00:00Z"), "AM", "America/Manaus")).toBe(
      "2027-02-01",
    );
  });
});
