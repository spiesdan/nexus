import { describe, expect, it } from "vitest";

import { podeEditarCatalogo } from "./permissao";

describe("podeEditarCatalogo", () => {
  it("manager não edita mais o catálogo (produtos, preços, categorias e tabelas)", () => {
    expect(podeEditarCatalogo("manager")).toBe(false);
    expect(podeEditarCatalogo("manager", false)).toBe(false);
  });

  it("admin edita", () => {
    expect(podeEditarCatalogo("admin")).toBe(true);
  });

  it("platform admin edita independentemente do papel no tenant", () => {
    expect(podeEditarCatalogo("viewer", true)).toBe(true);
    expect(podeEditarCatalogo(null, true)).toBe(true);
  });

  it("viewer, agent, vendedor, ai_operator e papel desconhecido não editam", () => {
    for (const papel of ["viewer", "agent", "vendedor", "ai_operator", "desconhecido", null, undefined]) {
      expect(podeEditarCatalogo(papel)).toBe(false);
    }
  });
});
