/**
 * E.1 novo contrato — EAN/GTIN entrou no catálogo e o código pode ser gerado.
 *
 * A coluna `ean` é opcional e normalizada para dígitos; o `codigo` continua a
 * identidade de busca/importação, agora opcional no POST (o servidor gera
 * `P-000001`). O PATCH recusa `codigo` para não trocar a identidade que a
 * planilha, o Mercos e a NF-e já usam.
 */
import { describe, expect, it } from "vitest";

import { COLUNAS_DO_PRODUTO, produtoCreateSchema, produtoPatchSchema } from "@/lib/schemas/produtos";

const BASE = { nome: "Produto EAN", preco_cents: 1000 };

describe("schema de produto — EAN/GTIN e código automático", () => {
  it("as colunas lidas pela tela/rota incluem codigo e ean", () => {
    expect(COLUNAS_DO_PRODUTO).toContain("codigo");
    expect(COLUNAS_DO_PRODUTO).toContain("ean");
  });

  it("aceita EAN válido de 8/12/13/14 e normaliza separadores para dígitos", () => {
    for (const [entrada, esperado] of [
      ["96385074", "96385074"],
      ["036000291452", "036000291452"],
      ["789.1234.56789-5", "7891234567895"],
      ["10012345678902", "10012345678902"],
    ] as const) {
      const r = produtoCreateSchema.safeParse({ ...BASE, ean: entrada });
      expect(r.success, entrada).toBe(true);
      if (r.success) expect(r.data.ean).toBe(esperado);
    }
  });

  it("recusa EAN com DV errado, tamanho inválido ou letras", () => {
    for (const ean of ["7891234567890", "123456789", "7891234567895x", "12345678"]) {
      const r = produtoCreateSchema.safeParse({ ...BASE, ean });
      expect(r.success, ean).toBe(false);
      if (!r.success) {
        expect(r.error.flatten().fieldErrors.ean?.[0]).toMatch(/EAN\/GTIN inválido/);
      }
    }
  });

  it("vazio e nulo limpam o EAN; ausente fica ausente", () => {
    const vazio = produtoCreateSchema.safeParse({ ...BASE, ean: "" });
    expect(vazio.success).toBe(true);
    if (vazio.success) expect(vazio.data.ean).toBeNull();
    const nulo = produtoCreateSchema.safeParse({ ...BASE, ean: null });
    expect(nulo.success).toBe(true);
    if (nulo.success) expect(nulo.data.ean).toBeNull();
    const ausente = produtoCreateSchema.safeParse(BASE);
    expect(ausente.success).toBe(true);
    if (ausente.success) expect(ausente.data.ean).toBeUndefined();
  });

  it("codigo omitido/vazio/nulo é aceito para geração automática; informado é preservado", () => {
    for (const codigo of [undefined, null, "", "   "]) {
      const r = produtoCreateSchema.safeParse({ ...BASE, codigo });
      expect(r.success, String(codigo)).toBe(true);
      if (r.success) expect(r.data.codigo).toBeUndefined();
    }
    const informado = produtoCreateSchema.safeParse({ ...BASE, codigo: "  MEU  CODIGO " });
    expect(informado.success).toBe(true);
    if (informado.success) expect(informado.data.codigo).toBe("MEU CODIGO");
    expect(produtoCreateSchema.safeParse({ ...BASE, codigo: "x".repeat(61) }).success).toBe(false);
  });

  it("PATCH recusa código nomeando o campo e aceita EAN (inclusive limpar)", () => {
    const comCodigo = produtoPatchSchema.safeParse({ codigo: "OUTRO" });
    expect(comCodigo.success).toBe(false);
    if (!comCodigo.success) {
      expect(comCodigo.error.flatten().fieldErrors.codigo?.[0]).toMatch(/não pode ser alterado/);
    }
    const comEan = produtoPatchSchema.safeParse({ ean: "789-1234-567895" });
    expect(comEan.success).toBe(true);
    if (comEan.success) expect(comEan.data.ean).toBe("7891234567895");
    const limpa = produtoPatchSchema.safeParse({ ean: null });
    expect(limpa.success).toBe(true);
    if (limpa.success) expect(limpa.data.ean).toBeNull();
    expect(produtoPatchSchema.safeParse({ nome: "Novo nome" }).success).toBe(true);
  });
});
