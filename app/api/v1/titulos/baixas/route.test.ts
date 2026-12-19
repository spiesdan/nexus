/**
 * POST/DELETE /api/v1/titulos/baixas — o servidor recusa valor divergente e
 * NUNCA grava 0 por omissão.
 *
 * A baixa de uma parcela é sempre pelo valor cheio exibido na tela, calculado
 * pela mesma `calcularParcelas` do GET de títulos. O que este teste prende:
 * `valor_cents` obrigatório, parcela existente, valor idêntico ao esperado,
 * zero escrita em qualquer 422, e baixa/estorno de manager com audit.
 */
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { audit } from "@/lib/audit";
import { fail } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { ROLE_RANK, type AuthUser, type Role } from "@/lib/auth/types";
import { createClient } from "@/lib/supabase/server";

vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));

const ORG = "11111111-1111-4111-8111-111111111111";
const OUTRA_ORG = "33333333-3333-4333-8333-333333333333";
const PEDIDO = "22222222-2222-4222-8222-222222222222";
const USER = "44444444-4444-4444-8444-444444444444";

interface Pedido {
  id: string;
  organization_id: string;
  total_cents: number;
  condicao_pagamento: string | null;
}

function sessao(papel: Role = "manager", orgId = ORG) {
  const user = { id: USER } as AuthUser;
  vi.mocked(requireRole).mockImplementation(async (min: Role) =>
    ROLE_RANK[papel] >= ROLE_RANK[min]
      ? { ok: true, user, org: { orgId, name: "Org", role: papel } }
      : { ok: false, response: fail("forbidden_role", "x", 403, {}) },
  );
}

function banco(pedidos: Pedido[], idBaixa = "baixa-1") {
  const upserts: { valor: Record<string, unknown>; opts: unknown }[] = [];
  const deletes: Record<string, unknown>[] = [];
  const leituras: Record<string, unknown>[] = [];

  const from = vi.fn((tabela: string) => {
    if (tabela === "commercial_orders") {
      const filtros: Record<string, unknown> = {};
      const q: Record<string, unknown> = {};
      q.select = () => q;
      q.eq = (col: string, valor: unknown) => {
        filtros[col] = valor;
        return q;
      };
      q.maybeSingle = () => {
        leituras.push({ ...filtros });
        const p = pedidos.find((x) =>
          Object.entries(filtros).every(
            ([c, v]) => (x as unknown as Record<string, unknown>)[c] === v,
          ),
        );
        return Promise.resolve({ data: p ?? null, error: null });
      };
      return q;
    }
    if (tabela === "commercial_titulo_baixas") {
      const upsertChain: Record<string, unknown> = {};
      upsertChain.select = () => upsertChain;
      upsertChain.single = () =>
        Promise.resolve({
          data: {
            id: idBaixa,
            order_id: PEDIDO,
            parcela_n: 1,
            valor_cents: 10000,
            baixado_em: "2026-12-18T12:00:00.000Z",
            ...(upserts.at(-1)?.valor ?? {}),
          },
          error: null,
        });
      const deleteChain: Record<string, unknown> = {};
      deleteChain.eq = (col: string, valor: unknown) => {
        const atual = deletes.at(-1)!;
        atual[col as string] = valor;
        return deleteChain;
      };
      deleteChain.select = () =>
        Promise.resolve({ data: [{ id: idBaixa }], error: null });

      const q: Record<string, unknown> = {};
      q.upsert = (valor: Record<string, unknown>, opts: unknown) => {
        upserts.push({ valor, opts });
        return upsertChain;
      };
      q.delete = () => {
        deletes.push({});
        return deleteChain;
      };
      return q;
    }
    throw new Error(`tabela inesperada: ${tabela}`);
  });

  vi.mocked(createClient).mockResolvedValue({ from } as never);
  return { upserts, deletes, leituras, from };
}

function postar(corpo: unknown): NextRequest {
  return new NextRequest("http://x/api/v1/titulos/baixas", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(corpo),
  });
}

const PEDIDO_PARCELADO: Pedido = {
  id: PEDIDO,
  organization_id: ORG,
  total_cents: 10001,
  condicao_pagamento: "30/60",
};
// base = floor(10001/2) = 5000; parcela 1 = 5000, parcela 2 = 5001.

const PEDIDO_AVISTA: Pedido = {
  id: PEDIDO,
  organization_id: ORG,
  total_cents: 10000,
  condicao_pagamento: null,
};

beforeEach(() => {
  vi.clearAllMocks();
  sessao();
});

describe("POST /api/v1/titulos/baixas — valor cheio obrigatório", () => {
  it("sem valor_cents → 422 e nenhuma escrita", async () => {
    const db = banco([PEDIDO_PARCELADO]);
    const { POST } = await import("./route");
    const res = await POST(
      postar({ order_id: PEDIDO, parcela_n: 1, observacao: "sem valor" }),
    );
    expect(res.status).toBe(422);
    const corpo = (await res.json()) as { error: { code: string } };
    expect(corpo.error.code).toBe("validation_failed");
    expect(db.upserts).toHaveLength(0);
    expect(db.from).not.toHaveBeenCalled();
  });

  it("valor a MENOS que a parcela → 422, zero upsert", async () => {
    const db = banco([PEDIDO_PARCELADO]);
    const { POST } = await import("./route");
    const res = await POST(postar({ order_id: PEDIDO, parcela_n: 1, valor_cents: 4999 }));
    expect(res.status).toBe(422);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe(
      "validation_failed",
    );
    expect(db.upserts).toHaveLength(0);
  });

  it("valor a MAIS que a parcela → 422, zero upsert", async () => {
    const db = banco([PEDIDO_PARCELADO]);
    const { POST } = await import("./route");
    const res = await POST(postar({ order_id: PEDIDO, parcela_n: 2, valor_cents: 5000 }));
    expect(res.status).toBe(422);
    expect(db.upserts).toHaveLength(0);
  });

  it("parcela inexistente no parcelado → 422, zero upsert", async () => {
    const db = banco([PEDIDO_PARCELADO]);
    const { POST } = await import("./route");
    const res = await POST(postar({ order_id: PEDIDO, parcela_n: 3, valor_cents: 5001 }));
    expect(res.status).toBe(422);
    expect(db.upserts).toHaveLength(0);
  });

  it("à vista só aceita parcela 1; parcela 2 → 422 sem escrita", async () => {
    const db = banco([PEDIDO_AVISTA]);
    const { POST } = await import("./route");
    const res = await POST(postar({ order_id: PEDIDO, parcela_n: 2, valor_cents: 10000 }));
    expect(res.status).toBe(422);
    expect(db.upserts).toHaveLength(0);
  });

  it("grava 0? NUNCA: valor 0 divergente do total → 422", async () => {
    const db = banco([PEDIDO_AVISTA]);
    const { POST } = await import("./route");
    const res = await POST(postar({ order_id: PEDIDO, parcela_n: 1, valor_cents: 0 }));
    expect(res.status).toBe(422);
    expect(db.upserts).toHaveLength(0);
  });

  it("valor cheio da parcela 2 de parcelado → 200, upsert, audit e observação", async () => {
    const db = banco([PEDIDO_PARCELADO]);
    const { POST } = await import("./route");
    const res = await POST(
      postar({
        order_id: PEDIDO,
        parcela_n: 2,
        valor_cents: 5001,
        observacao: "  recebido em dinheiro  ",
        organization_id: OUTRA_ORG,
      }),
    );
    expect(res.status).toBe(200);
    expect(db.upserts).toHaveLength(1);
    expect(db.upserts[0]!.valor).toMatchObject({
      organization_id: ORG,
      order_id: PEDIDO,
      parcela_n: 2,
      valor_cents: 5001,
      baixado_por: USER,
      observacao: "recebido em dinheiro",
    });
    expect(db.upserts[0]!.valor.organization_id).not.toBe(OUTRA_ORG);
    expect(db.upserts[0]!.opts).toEqual({ onConflict: "organization_id,order_id,parcela_n" });
    expect(vi.mocked(audit)).toHaveBeenCalledWith(
      expect.objectContaining({
        organizationId: ORG,
        actorUserId: USER,
        action: "commercial_titulo.baixado",
        resourceType: "commercial_titulo_baixas",
        resourceId: "baixa-1",
      }),
    );
  });

  it("valor cheio à vista (parcela 1, sem observação) → 200 e observacao null", async () => {
    const db = banco([PEDIDO_AVISTA]);
    const { POST } = await import("./route");
    const res = await POST(postar({ order_id: PEDIDO, parcela_n: 1, valor_cents: 10000 }));
    expect(res.status).toBe(200);
    expect(db.upserts).toHaveLength(1);
    expect(db.upserts[0]!.valor).toMatchObject({
      organization_id: ORG,
      parcela_n: 1,
      valor_cents: 10000,
      observacao: null,
    });
    expect(vi.mocked(requireRole)).toHaveBeenCalledWith(
      "manager",
      expect.objectContaining({ resource: "commercial_titulo_baixas" }),
    );
  });

  it("observação omitida e observação longa (>500) → omitida grava null; longa 422", async () => {
    const db = banco([PEDIDO_AVISTA]);
    const { POST } = await import("./route");
    const okSemObs = await POST(
      postar({ order_id: PEDIDO, parcela_n: 1, valor_cents: 10000 }),
    );
    expect(okSemObs.status).toBe(200);
    expect(db.upserts.at(-1)!.valor.observacao).toBeNull();

    const antes = db.upserts.length;
    const longa = await POST(
      postar({
        order_id: PEDIDO,
        parcela_n: 1,
        valor_cents: 10000,
        observacao: "x".repeat(501),
      }),
    );
    expect(longa.status).toBe(422);
    expect(db.upserts).toHaveLength(antes);
  });

  it("pedido de outra organização é 404 e não grava", async () => {
    const db = banco([{ ...PEDIDO_AVISTA, organization_id: OUTRA_ORG }]);
    const { POST } = await import("./route");
    const res = await POST(postar({ order_id: PEDIDO, parcela_n: 1, valor_cents: 10000 }));
    expect(res.status).toBe(404);
    expect(db.upserts).toHaveLength(0);
    expect(db.leituras[0]).toMatchObject({ organization_id: ORG, id: PEDIDO });
  });
});

describe("DELETE /api/v1/titulos/baixas — estorno continua manager + org + audit", () => {
  it("remove a baixa da organização e audita o estorno", async () => {
    const db = banco([]);
    const { DELETE } = await import("./route");
    const res = await DELETE(
      new NextRequest(
        `http://x/api/v1/titulos/baixas?order_id=${PEDIDO}&parcela_n=2`,
        { method: "DELETE" },
      ),
    );
    expect(res.status).toBe(200);
    expect(vi.mocked(requireRole)).toHaveBeenCalledWith(
      "manager",
      expect.objectContaining({ resource: "commercial_titulo_baixas" }),
    );
    expect(db.deletes[0]).toMatchObject({
      organization_id: ORG,
      order_id: PEDIDO,
      parcela_n: 2,
    });
    expect(vi.mocked(audit)).toHaveBeenCalledWith(
      expect.objectContaining({
        organizationId: ORG,
        actorUserId: USER,
        action: "commercial_titulo.estornado",
        metadata: expect.objectContaining({ order_id: PEDIDO, parcela_n: 2 }),
      }),
    );
  });

  it("viewer/sem papel manager é barrado pelo guard sem escrita", async () => {
    sessao("viewer");
    const db = banco([]);
    const { DELETE } = await import("./route");
    const res = await DELETE(
      new NextRequest(
        `http://x/api/v1/titulos/baixas?order_id=${PEDIDO}&parcela_n=1`,
        { method: "DELETE" },
      ),
    );
    expect(res.status).toBe(403);
    expect(db.from).not.toHaveBeenCalled();
  });
});
