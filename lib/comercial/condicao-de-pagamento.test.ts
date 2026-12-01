/**
 * A condição escolhida no pedido tem de ser da organização e estar ativa.
 *
 * A prova de leitura cross-org (RLS) mora em
 * `tests/invariants/condicoes-pagamento-rls.test.ts`; aqui se mede a decisão da
 * rota: condição de outra org chega como "não achei" e é recusada; inativa é
 * recusada para vínculo NOVO, mas reenviar a que o pedido já tem é permitido.
 */
import { describe, expect, it, vi } from "vitest";

import { validarCondicaoDePagamento } from "./condicao-de-pagamento";

const ORG = "22222222-2222-4222-8222-222222222222";
const CONDICAO = "33333333-3333-4333-8333-333333333333";

function cliente(resultado: { data: unknown; error?: unknown }) {
  const eq = vi.fn();
  const q = {
    select: vi.fn(() => q),
    eq: vi.fn((coluna: string, valor: unknown) => {
      eq(coluna, valor);
      return q;
    }),
    maybeSingle: vi.fn(() => Promise.resolve({ data: resultado.data, error: resultado.error ?? null })),
  };
  return { cliente: { from: vi.fn(() => q) } as never, eq, q };
}

describe("validarCondicaoDePagamento", () => {
  it("aceita condição ativa da organização e filtra o tenant na query", async () => {
    const { cliente: supabase, eq } = cliente({ data: { ativo: true } });
    await expect(validarCondicaoDePagamento(supabase, ORG, CONDICAO)).resolves.toEqual({ ok: true });
    expect(eq).toHaveBeenCalledWith("id", CONDICAO);
    expect(eq).toHaveBeenCalledWith("organization_id", ORG);
  });

  it("recusa condição inexistente ou de outra organização", async () => {
    const { cliente: supabase } = cliente({ data: null });
    const r = await validarCondicaoDePagamento(supabase, ORG, CONDICAO);
    expect(r).toEqual({ ok: false, message: "Condição de pagamento inválida ou inativa." });
  });

  it("recusa condição inativa para vínculo novo", async () => {
    const { cliente: supabase } = cliente({ data: { ativo: false } });
    await expect(validarCondicaoDePagamento(supabase, ORG, CONDICAO)).resolves.toMatchObject({
      ok: false,
    });
  });

  it("reenviar a condição que o pedido já tem é válido mesmo inativa", async () => {
    const { cliente: supabase } = cliente({ data: { ativo: false } });
    const r = await validarCondicaoDePagamento(supabase, ORG, CONDICAO, { idAtual: CONDICAO });
    expect(r).toEqual({ ok: true });
  });
});
