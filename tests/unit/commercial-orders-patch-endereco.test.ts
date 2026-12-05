import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { requireRole } from "@/lib/auth/require-role";
import { createClient } from "@/lib/supabase/server";

import { PATCH } from "@/app/api/v1/commercial-orders/[id]/route";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));

const ORG = "11111111-1111-4111-8111-111111111111";
const PEDIDO = "22222222-2222-4222-8222-222222222222";

function banco() {
  const chamadas: { tabela: string; op: string }[] = [];
  const q: Record<string, unknown> = {};
  let tabela = "";
  q.select = () => q;
  q.eq = () => q;
  q.in = () => q;
  q.limit = () => q;
  q.update = () => {
    chamadas.push({ tabela, op: "update" });
    return q;
  };
  q.maybeSingle = () => {
    if (tabela === "commercial_orders") {
      return Promise.resolve({
        data: {
          endereco_entrega: "RUA ANTIGA, 1 — CENTRO, MAFRA/SC, 89300-000",
          contact_id: null,
        },
        error: null,
      });
    }
    if (tabela === "shipment_orders") {
      return Promise.resolve({ data: { shipment_id: "carga-1" }, error: null });
    }
    return Promise.resolve({ data: null, error: null });
  };
  q.single = () => Promise.resolve({ data: { id: PEDIDO }, error: null });
  return {
    cliente: {
      from(t: string) {
        tabela = t;
        return q;
      },
    } as never,
    chamadas,
  };
}

function req(body: unknown) {
  return new NextRequest(`http://localhost/api/v1/commercial-orders/${PEDIDO}`, {
    method: "PATCH",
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
});

describe("PATCH de endereço em pedido na carga", () => {
  it("recusa endereço incompleto ANTES do update e nomeia o campo", async () => {
    const { cliente, chamadas } = banco();
    vi.mocked(createClient).mockResolvedValue(cliente);

    const res = await PATCH(req({ endereco_entrega: "" }), {
      params: Promise.resolve({ id: PEDIDO }),
    });

    expect(res.status).toBe(422);
    const corpo = (await res.json()) as {
      error: { details?: { campos_faltando?: string[]; motivo?: string } };
    };
    expect(corpo.error.details?.campos_faltando).toContain("logradouro");
    expect(corpo.error.details?.motivo).toContain("logradouro");
    expect(chamadas.some((c) => c.tabela === "commercial_orders" && c.op === "update")).toBe(false);
  });
});
