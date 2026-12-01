/**
 * O NOME DO PDF É O COMERCIAL, NÃO O FISCAL.
 *
 * `legal_name` é o que a NF-e exige (razão social completa, com sócio) e sai
 * longo demais no cabeçalho. `settings.pdf_nome` é a escolha do dono para o
 * documento impresso; quando não existe, o fallback é o de sempre.
 */
import { describe, expect, it, vi } from "vitest";

import { emitenteDoPdf } from "./emitente-pdf";

vi.mock("@/lib/branding/saida", () => ({
  marcaDaSaida: vi.fn(async () => ({ logoUrl: null })),
}));

const ORG = "11111111-1111-4111-8111-111111111111";

function cliente(org: Record<string, unknown> | null) {
  const q: Record<string, unknown> = {};
  q.select = () => q;
  q.eq = () => q;
  q.maybeSingle = () => Promise.resolve({ data: org, error: null });
  return { from: () => q } as never;
}

const BASE = {
  display_name: "BILL COMERCIO",
  legal_name: "BILL COMERCIO DE ESTOPAS - PATRICIA DE FATIMA DA SILVA",
  cnpj: null,
  phone: null,
  logradouro: null,
  numero_end: null,
  complemento: null,
  bairro: null,
  cidade: null,
  uf: null,
  cep: null,
};

describe("emitenteDoPdf — settings.pdf_nome", () => {
  it("usa o nome configurado no PDF, mesmo com legal_name longo", async () => {
    const e = await emitenteDoPdf(
      cliente({ ...BASE, settings: { pdf_nome: "BILL COMERCIO DE ESTOPAS" } }),
      ORG,
    );
    expect(e.nome).toBe("BILL COMERCIO DE ESTOPAS");
  });

  it("sem pdf_nome cai no legal_name (comportamento anterior)", async () => {
    const e = await emitenteDoPdf(cliente({ ...BASE, settings: {} }), ORG);
    expect(e.nome).toBe(BASE.legal_name);
  });

  it("pdf_nome vazio/só espaços não sobrescreve o fallback", async () => {
    const e = await emitenteDoPdf(cliente({ ...BASE, settings: { pdf_nome: "   " } }), ORG);
    expect(e.nome).toBe(BASE.legal_name);
  });

  it("sem legal_name cai no display_name", async () => {
    const e = await emitenteDoPdf(
      cliente({ ...BASE, legal_name: null, settings: null }),
      ORG,
    );
    expect(e.nome).toBe("BILL COMERCIO");
  });

  it("sem nada, o literal é 'Empresa'", async () => {
    const e = await emitenteDoPdf(
      cliente({ ...BASE, display_name: null, legal_name: null }),
      ORG,
    );
    expect(e.nome).toBe("Empresa");
  });
});
