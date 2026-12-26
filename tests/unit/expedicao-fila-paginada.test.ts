/**
 * GET /api/v1/shipments — página, total exato e busca.
 *
 * O defeito: `.limit(200)` sem count fazia a lista mentir acima do teto. Aqui
 * 250 cargas provam que `meta.total` é o conjunto, que a página 2 traz as
 * seguintes e que a busca acha a carga fora da página 1 sem duplicar.
 */
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { requireRole } from "@/lib/auth/require-role";
import { createClient } from "@/lib/supabase/server";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));

const ORG = "22222222-2222-4222-8222-222222222222";

type Carga = {
  organization_id: string;
  id: string;
  numero: number;
  status: string;
  placa: string | null;
  motorista_nome: string | null;
  created_at: string;
};

function clienteFalso(cargas: Carga[]) {
  return {
    from: (tabela: string) => {
      let dados = tabela === "shipments" ? [...cargas] : [];
      let faixa: [number, number] = [0, 49];
      const q: Record<string, unknown> = {};
      q.select = () => q;
      q.eq = (coluna: string, valor: unknown) => {
        if (tabela === "shipments") dados = dados.filter((r) => (r as never)[coluna as never] === valor);
        return q;
      };
      q.in = (coluna: string, valores: unknown[]) => {
        if (tabela === "shipments") {
          dados = dados.filter((r) => valores.includes((r as never)[coluna as never]));
        }
        return q;
      };
      q.or = (expr: string, opcoes?: { referencedTable?: string }) => {
        if (opcoes?.referencedTable === "shipment_orders.commercial_orders") {
          // Fixture sem commercial_orders: a cláusula do cliente não casa.
          dados = [];
          return q;
        }
        const numero = expr.match(/numero\.eq\.(\d+)/)?.[1];
        if (numero) dados = dados.filter((r) => r.numero === Number(numero));
        return q;
      };
      q.ilike = () => q;
      q.order = () => q;
      q.range = (de: number, ate: number) => {
        faixa = [de, ate];
        return q;
      };
      q.then = (ok: (v: unknown) => void) =>
        Promise.resolve({
          data: dados.slice(faixa[0], faixa[1] + 1),
          count: dados.length,
          error: null,
        }).then(ok);
      return q;
    },
  };
}

function get(url: string): Promise<Response> {
  return import("@/app/api/v1/shipments/route").then(({ GET }) =>
    GET(new NextRequest(url)),
  );
}

const CARGAS: Carga[] = Array.from({ length: 250 }, (_, i) => {
  const numero = 250 - i;
  return {
    organization_id: ORG,
    id: `carga-${numero}`,
    numero,
    status: "montando",
    placa: `ABC${numero}`,
    motorista_nome: `Motorista ${numero}`,
    created_at: `2026-11-28T10:00:00Z`,
  };
});

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(requireRole).mockResolvedValue({
    ok: true,
    user: { id: "u1" },
    org: { orgId: ORG, role: "viewer" },
  } as never);
  vi.mocked(createClient).mockResolvedValue(clienteFalso(CARGAS) as never);
});

describe("GET /api/v1/shipments — paginação", () => {
  it("250 cargas: página 2 traz 50, total 250 e nenhuma repetida", async () => {
    const p2 = (await (await get("http://x/api/v1/shipments?pagina=2&limite=50")).json()) as {
      data: Carga[];
      meta: { total: number; pagina: number; limite: number };
    };
    expect(p2.meta).toEqual({ total: 250, pagina: 2, limite: 50 });
    expect(p2.data).toHaveLength(50);
    expect(p2.data[0]?.numero).toBe(200);

    const p1 = (await (await get("http://x/api/v1/shipments?pagina=1&limite=50")).json()) as {
      data: Carga[];
    };
    const ids1 = new Set(p1.data.map((c) => c.id));
    expect(p2.data.some((c) => ids1.has(c.id))).toBe(false);
  });

  it("busca acha a carga 250 fora da página 1", async () => {
    const res = await get("http://x/api/v1/shipments?busca=250&pagina=1&limite=50");
    const corpo = (await res.json()) as {
      data: Carga[];
      meta: { total: number; pagina: number; limite: number };
    };
    expect(corpo.meta.total).toBe(1);
    expect(corpo.data).toHaveLength(1);
    expect(corpo.data[0]?.numero).toBe(250);
  });

  it("limite acima do teto é 422", async () => {
    const res = await get("http://x/api/v1/shipments?limite=500");
    expect(res.status).toBe(422);
  });
});
