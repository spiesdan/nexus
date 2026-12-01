/**
 * GET/PATCH/DELETE /api/v1/payment-conditions/[id] (0370).
 *
 * Duas regras que a tela não pode furar: toda query filtra a organização da
 * sessão (condição da vizinha é 404, não 403 com dado), e DELETE de condição
 * em uso é recusado — desativar é o caminho, porque apagar desvincularia
 * pedidos já feitos em silêncio.
 */
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { createClient } from "@/lib/supabase/server";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));

const ORG = "22222222-2222-4222-8222-222222222222";
const ID = "33333333-3333-4333-8333-333333333333";

interface Opcoes {
  linha?: Record<string, unknown> | null;
  erro?: { code: string } | null;
  pedidosUsando?: number;
}

function clienteFalso(opcoes: Opcoes = {}) {
  const chamadas: { tabela: string; op: string; args: unknown[] }[] = [];
  const linha = opcoes.linha === undefined ? { id: ID, nome: "Boleto 30", ativo: true } : opcoes.linha;
  return {
    chamadas,
    from(tabela: string) {
      let op = "select";
      const filtros: Array<[string, unknown]> = [];
      const q: Record<string, unknown> = {};
      q.select = () => q;
      q.eq = (coluna: string, valor: unknown) => {
        filtros.push([coluna, valor]);
        chamadas.push({ tabela, op, args: ["eq", coluna, valor] });
        return q;
      };
      q.update = (valor: Record<string, unknown>) => {
        op = "update";
        chamadas.push({ tabela, op: "update", args: [valor] });
        return q;
      };
      q.delete = () => {
        op = "delete";
        chamadas.push({ tabela, op: "delete", args: [] });
        return q;
      };
      q.maybeSingle = () => {
        if (tabela === "commercial_orders") {
          return Promise.resolve({ data: null, count: opcoes.pedidosUsando ?? 0, error: null });
        }
        if (opcoes.erro) return Promise.resolve({ data: null, error: opcoes.erro });
        return Promise.resolve({ data: op === "delete" ? (linha ? { id: ID } : null) : linha, error: null });
      };
      q.then = (ok: (v: unknown) => void) => {
        if (tabela === "commercial_orders") {
          return Promise.resolve({
            data: null,
            count: opcoes.pedidosUsando ?? 0,
            error: null,
          }).then(ok);
        }
        return Promise.resolve({ data: linha, error: null }).then(ok);
      };
      return q;
    },
  };
}

function chamar(metodo: "GET" | "PATCH" | "DELETE", body?: unknown) {
  return import("@/app/api/v1/payment-conditions/[id]/route").then((mod) =>
    mod[metodo](
      new NextRequest(`http://x/api/v1/payment-conditions/${ID}`, {
        method: metodo,
        ...(body !== undefined
          ? { body: JSON.stringify(body), headers: { "content-type": "application/json" } }
          : {}),
      }),
      { params: Promise.resolve({ id: ID }) },
    ),
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(requireRole).mockResolvedValue({
    ok: true,
    user: { id: "u1" },
    org: { orgId: ORG, role: "manager" },
  } as never);
});

describe("PATCH /api/v1/payment-conditions/[id]", () => {
  it("atualiza com id + organização e audita", async () => {
    const fake = clienteFalso();
    vi.mocked(createClient).mockResolvedValue(fake as never);

    const res = await chamar("PATCH", { ativo: false });
    expect(res.status).toBe(200);
    expect(
      fake.chamadas.some(
        (c) => c.op === "update" && c.tabela === "payment_conditions" && (c.args[0] as { ativo?: boolean }).ativo === false,
      ),
    ).toBe(true);
    expect(
      fake.chamadas.some((c) => c.args[0] === "eq" && c.args[1] === "organization_id" && c.args[2] === ORG),
    ).toBe(true);
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({ action: "payment_condition.updated", resourceId: ID }),
    );
  });

  it("condição de outra organização (ou inexistente) é 404", async () => {
    vi.mocked(createClient).mockResolvedValue(clienteFalso({ linha: null }) as never);
    const res = await chamar("PATCH", { ativo: false });
    expect(res.status).toBe(404);
  });

  it("nome duplicado é 409", async () => {
    vi.mocked(createClient).mockResolvedValue(
      clienteFalso({ erro: { code: "23505" } }) as never,
    );
    const res = await chamar("PATCH", { nome: "Boleto 30" });
    expect(res.status).toBe(409);
  });
});

describe("DELETE /api/v1/payment-conditions/[id]", () => {
  it("recusa apagar condição em uso e não chama DELETE", async () => {
    const fake = clienteFalso({ pedidosUsando: 2 });
    vi.mocked(createClient).mockResolvedValue(fake as never);

    const res = await chamar("DELETE");
    expect(res.status).toBe(409);
    const corpo = (await res.json()) as { error: { message: string } };
    expect(corpo.error.message).toContain("desative");
    expect(fake.chamadas.some((c) => c.op === "delete")).toBe(false);
  });

  it("apaga condição sem uso e audita", async () => {
    const fake = clienteFalso({ pedidosUsando: 0 });
    vi.mocked(createClient).mockResolvedValue(fake as never);

    const res = await chamar("DELETE");
    expect(res.status).toBe(200);
    expect(fake.chamadas.some((c) => c.op === "delete" && c.tabela === "payment_conditions")).toBe(true);
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({ action: "payment_condition.deleted", resourceId: ID }),
    );
  });
});
