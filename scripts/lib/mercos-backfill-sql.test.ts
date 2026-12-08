import { describe, expect, it } from "vitest";

import { gerarSqlBackfill, validarOrg } from "./mercos-backfill-sql";

const ORG = "4bc721ce-157a-41b9-97ae-ba633650859c";

const CANDIDATO = {
  id: "a80b3834-8881-46ad-89b1-c89dc10c6ae9",
  depois: {
    logradouro: "CONSEIÇÃO",
    numero_end: "849",
    bairro: "Centro",
    cidade: "PALMEIRA",
    uf: "SC",
    cep: "84130000",
  },
};

describe("SQL do backfill do endereço legado", () => {
  it("faz o cast do id para uuid (o defeito uuid = text)", () => {
    const { sql } = gerarSqlBackfill({ org: ORG, candidatos: [CANDIDATO] });
    expect(sql).toContain("'a80b3834-8881-46ad-89b1-c89dc10c6ae9'::uuid");
    expect(sql).toContain("begin;");
    expect(sql).toContain("commit;");
  });

  it("filtra pela organização validada e escapa aspas no valor", () => {
    const { sql } = gerarSqlBackfill({
      org: ORG,
      candidatos: [
        { ...CANDIDATO, depois: { ...CANDIDATO.depois, logradouro: "RUA D'ÁGUA" } },
      ],
    });
    expect(sql).toContain(`organization_id = '${ORG}'`);
    expect(sql).toContain("'RUA D''ÁGUA'");
  });

  it("com 0 candidatos não gera UPDATE nem values vazio", () => {
    const { sql } = gerarSqlBackfill({ org: ORG, candidatos: [] });
    expect(sql).not.toContain("update public.contacts");
    expect(sql).not.toContain("from (values");
    expect(sql).toContain("Nada a fazer");
  });

  it("recusa org que não é UUID (injeção no WHERE e no nome do arquivo)", () => {
    expect(() => validarOrg("4bc721ce-157a-41b9-97ae-ba633650859c")).not.toThrow();
    expect(() => validarOrg("x' or 1=1 --")).toThrow(/--org inválido/);
    expect(() => validarOrg("../etc/passwd")).toThrow(/--org inválido/);
  });
});
