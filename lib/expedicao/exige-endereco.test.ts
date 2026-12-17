import { describe, expect, it } from "vitest";

import { validarEnderecoDeEntrega } from "./exige-endereco";

/**
 * A régua do endereço de entrega: logradouro + cidade OU CEP. É a mesma da
 * geocodificação, para a carga não aceitar o que o mapa não consegue localizar
 * e a resposta nomear o campo que falta.
 */
describe("validarEnderecoDeEntrega", () => {
  it("logradouro + cidade é completo", () => {
    expect(
      validarEnderecoDeEntrega({
        partes: { logradouro: "Rua Marechal Deodoro", numero_end: "484", cidade: "Mafra", uf: "SC" },
      }),
    ).toEqual({ ok: true, campos_faltando: [] });
  });

  it("logradouro + CEP (sem cidade) também passa", () => {
    expect(
      validarEnderecoDeEntrega({
        partes: { logradouro: "Rodovia SC-477", cep: "89466-552" },
      }).ok,
    ).toBe(true);
  });

  it("sem logradouro nomeia a rua", () => {
    const r = validarEnderecoDeEntrega({ partes: { cidade: "Canoinhas", cep: "89466-552" } });
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.campos_faltando).toContain("logradouro");
      expect(r.motivo).toContain("logradouro");
    }
  });

  it("sem cidade e sem CEP nomeia o município", () => {
    const r = validarEnderecoDeEntrega({ partes: { logradouro: "Rodovia SC-477", numero_end: "892" } });
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.campos_faltando).toContain("cidade");
      expect(r.motivo).toContain("cidade");
    }
  });

  it("linha completa de pedido avulso passa", () => {
    expect(
      validarEnderecoDeEntrega({
        linha: "RODOVIA SC-477, 892 — INDUSTRIAL 2, CANOINHAS/SC, 89466552",
      }).ok,
    ).toBe(true);
  });

  it("linha sem rua (só município) não passa", () => {
    const r = validarEnderecoDeEntrega({ linha: "Canoinhas/SC" });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.campos_faltando).toContain("logradouro");
  });

  it("linha só município/UF não passa nem com cidade/UF nas partes", () => {
    const r = validarEnderecoDeEntrega({
      partes: {
        logradouro: null,
        numero_end: null,
        bairro: null,
        cidade: "Canoinhas",
        uf: "SC",
        cep: null,
      },
      linha: "Canoinhas/SC",
    });
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.campos_faltando).toContain("logradouro");
      expect(r.motivo).toContain("logradouro");
    }
  });

  it("linha bairro + município/UF também não passa como rua", () => {
    const r = validarEnderecoDeEntrega({
      partes: {
        logradouro: null,
        numero_end: null,
        bairro: "Centro",
        cidade: "Canoinhas",
        uf: "SC",
        cep: null,
      },
      linha: "Centro, Canoinhas/SC",
    });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.campos_faltando).toContain("logradouro");
  });

  it("linha só município sem UF também não passa como rua", () => {
    const r = validarEnderecoDeEntrega({ linha: "Canoinhas" });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.campos_faltando).toContain("logradouro");
  });
});
