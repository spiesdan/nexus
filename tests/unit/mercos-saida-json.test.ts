import { describe, expect, it } from "vitest";

import { ultimoDocumentoJson } from "../../workers/mercos/saida-json.mjs";

describe("saída JSON do reconciliador", () => {
  it("documento indentado (o caso que derrubava a diária) é lido inteiro", () => {
    const saida = JSON.stringify({ status: "completa", verificado: true }, null, 2) + "\n";
    // A última linha é "}" — era ela que o worker tentava parsear.
    expect(saida.trim().split("\n").at(-1)).toBe("}");
    expect(ultimoDocumentoJson(saida)).toEqual({ status: "completa", verificado: true });
  });

  it("NDJSON continua valendo: pega a última linha", () => {
    const saida = '{"etapa":"lista"}\n{"etapa":"fim","status":"partial"}\n';
    expect(ultimoDocumentoJson(saida)).toEqual({ etapa: "fim", status: "partial" });
  });

  it("log antes do documento não confunde", () => {
    const saida = '{"ts":"2026-12-07","evento":"inicio"}\n{\n  "status": "completa"\n}\n';
    expect(ultimoDocumentoJson(saida)).toEqual({ status: "completa" });
  });

  it("saída vazia devolve objeto vazio", () => {
    expect(ultimoDocumentoJson("")).toEqual({});
  });
});
