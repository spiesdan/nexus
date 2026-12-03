import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { requireRole } from "@/lib/auth/require-role";
import { createClient } from "@/lib/supabase/server";
import { audit } from "@/lib/audit";

import { PATCH } from "./route";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));

const ORG = "11111111-1111-4111-8111-111111111111";
const PEDIDO = "22222222-2222-4222-8222-222222222222";

function fake(opts: { condicaoAtual: string | null }) {
  const q: Record<string, unknown> = {};
  let tabela = "";
  q.select = () => q;
  q.eq = () => q;
  q.not = () => q;
  q.limit = () => q;
  q.update = () => q;
  q.delete = () => q;
  q.maybeSingle = () =>
    Promise.resolve({
      data:
        tabela === "commercial_orders"
          ? { condicao_pagamento: opts.condicaoAtual }
          : null,
      error: null,
    });
  q.single = () => Promise.resolve({ data: null, error: null });
  q.then = (resolve: (r: { data: unknown; error: null }) => unknown) =>
    resolve({ data: tabela === "commercial_payment_methods" ? [] : [], error: null });
  return {
    from(t: string) {
      tabela = t;
      return q;
    },
  } as never;
}

function req(body: unknown) {
  return new NextRequest(`http://localhost/api/v1/commercial-orders/${PEDIDO}`, {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

const ctx = { params: Promise.resolve({ id: PEDIDO }) };

beforeEach(() => {
  vi.mocked(requireRole).mockResolvedValue({
    ok: true,
    org: { orgId: ORG },
    user: { id: "u-1" },
  } as never);
  vi.mocked(audit).mockResolvedValue(undefined as never);
});

describe("PATCH /api/v1/commercial-orders/[id] — condição", () => {
  it("recusa troca para condição não cadastrada com 422", async () => {
    vi.mocked(createClient).mockResolvedValue(fake({ condicaoAtual: "30/60" }));
    const res = await PATCH(req({ condicao_pagamento: "NOVA INVENTADA" }), ctx);
    expect(res.status).toBe(422);
    const corpo = (await res.json()) as { error: { code: string } };
    expect(corpo.error.code).toBe("invalid_condicao");
  });

  it("legado igual ao gravado não cai na regra (não devolve 422)", async () => {
    vi.mocked(createClient).mockResolvedValue(fake({ condicaoAtual: "30/60" }));
    const res = await PATCH(req({ condicao_pagamento: "30/60" }), ctx);
    expect(res.status).not.toBe(422);
  });
});
