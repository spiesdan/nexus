/**
 * `termosDeBusca` — o texto do usuário não pode virar sintaxe do `or=`.
 *
 * A regressão que este teste tranca: uma busca por "chave de fenda 3,5mm" ou
 * "cabo, 3m" quebrava a consulta porque a vírgula separa condições no `or=` do
 * PostgREST. `%` e `*` são curingas do `ilike` e faziam a busca deixar de ser
 * literal; `\` escapava o caractere seguinte e `(`/`)` agrupavam condições.
 */
import { describe, expect, it } from "vitest";

import { MAX_TERMOS_DE_BUSCA, termoDeBusca, termosDeBusca } from "./busca";

const DSL = /[%*,()"\\]/;

describe("termosDeBusca", () => {
  it("busca normal continua igual", () => {
    expect(termosDeBusca("detergente 500")).toEqual(["detergente", "500"]);
  });

  it("vírgula separa palavras em vez de quebrar a consulta", () => {
    expect(termosDeBusca("cabo, 3m")).toEqual(["cabo", "3m"]);
    expect(termosDeBusca("chave de fenda 3,5mm")).toEqual(["chave", "de", "fenda", "3", "5mm"]);
  });

  it("parênteses não agrupam condição", () => {
    expect(termosDeBusca("chave (philips)")).toEqual(["chave", "philips"]);
  });

  it("asterisco, % e _ não são curinga", () => {
    expect(termosDeBusca("chave* 50% cabo_3m")).toEqual(["chave", "50", "cabo", "3m"]);
  });

  it("barra invertida não escapa o termo seguinte", () => {
    expect(termosDeBusca("cabo\\3m")).toEqual(["cabo", "3m"]);
  });

  it("aspas não abrem valor citado", () => {
    expect(termosDeBusca('cliente "silva"')).toEqual(["cliente", "silva"]);
  });

  it("só separadores não geram filtro", () => {
    expect(termosDeBusca(" ,,()*%\\ ")).toEqual([]);
    expect(termoDeBusca(" ,,()*%\\ ")).toBe("");
  });

  it("espaços extras e repetidos não duplicam termo", () => {
    expect(termosDeBusca("  cabo   cabo\t3m ")).toEqual(["cabo", "3m"]);
  });

  it("limita a quantidade de termos para não estourar a URL", () => {
    const termos = termosDeBusca("a b c d e f g h");
    expect(termos).toHaveLength(MAX_TERMOS_DE_BUSCA);
    expect(termos).toEqual(["a", "b", "c", "d", "e"]);
  });

  it("nenhum termo carrega caractere do DSL ou curinga", () => {
    for (const termo of termosDeBusca('a,b(c)d"e\\f*g%h_i')) {
      expect(termo).not.toMatch(DSL);
    }
  });
});

describe("termoDeBusca", () => {
  it("devolve as palavras limpas separadas por espaço", () => {
    expect(termoDeBusca("cabo, 3m")).toBe("cabo 3m");
  });
});
