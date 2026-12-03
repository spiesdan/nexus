import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { requireRole } from "@/lib/auth/require-role";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { criarPedidoComercial } from "@/lib/comercial/criar-pedido";
import { audit } from "@/lib/audit";

import { POST } from "./route";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn(() => ({})) }));
vi.mock("@/lib/comercial/criar-pedido", () => ({ criarPedidoComercial: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));

const ORG = "11111111-1111-4111-8111-111111111111";

const CORPO = {
  cliente_nome: "Cliente de teste",
  itens: [{ quantidade: 1, preco_unit_cents: 1000 }],
};

function fake(condicoes: { nome: string }[]) {
  const q: Record<string, unknown> = {};
  let tabela = "";
  q.select = () => q;
  q.eq = () => q;
  q.not = () => q;
  q.limit = () => q;
  q.then = (resolve: (r: { data: unknown; error: null }) => unknown) =>
    resolve({ data: tabela === "commercial_payment_methods" ? condicoes : [], error: null });
  return {
    from(t: string) {
      tabela = t;
      return q;
    },
  } as never;
}

function req(body: unknown) {
  return new NextRequest("http://localhost/api/v1/commercial-orders", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.mocked(requireRole).mockResolvedValue({
    ok: true,
    org: { orgId: ORG },
    user: { id: "u-1" },
  } as never);
  vi.mocked(criarPedidoComercial).mockResolvedValue({
    ok: true,
    pedido: { id: "pedido-1" },
    aprovacao_necessaria: false,
    ja_existia: false,
  } as never);
  vi.mocked(audit).mockResolvedValue(undefined as never);
});

describe("POST /api/v1/commercial-orders — condição de pagamento", () => {
  it("recusa condição inventada com 422 antes de criar", async () => {
    vi.mocked(createClient).mockResolvedValue(fake([{ nome: "PIX" }]));
    const res = await POST(req({ ...CORPO, condicao_pagamento: "INVENTADA 99 DIAS" }));
    expect(res.status).toBe(422);
    const corpo = (await res.json()) as { error: { code: string } };
    expect(corpo.error.code).toBe("invalid_condicao");
    expect(criarPedidoComercial).not.toHaveBeenCalled();
  });

  it("aceita condição cadastrada, sem diferenciar caixa", async () => {
    vi.mocked(createClient).mockResolvedValue(fake([{ nome: "PIX" }]));
    const res = await POST(req({ ...CORPO, condicao_pagamento: " pix " }));
    expect(res.status).toBe(201);
    expect(criarPedidoComercial).toHaveBeenCalled();
  });

  it("aceita pedido sem condição", async () => {
    vi.mocked(createClient).mockResolvedValue(fake([]));
    const res = await POST(req(CORPO));
    expect(res.status).toBe(201);
  });
});
