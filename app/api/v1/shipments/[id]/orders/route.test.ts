/**
 * POST /api/v1/shipments/[id]/orders — pedido sem endereço entra na carga.
 *
 * Decisão do dono (17/12): a carga aceita o pedido mesmo sem rua; o destino
 * nasce sem pino e o campo que falta volta como aviso informativo, nunca 422.
 */
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { requireRole } from "@/lib/auth/require-role";
import { garantirDestinosDosPedidos } from "@/lib/rotas/destinos-do-banco";
import { createClient } from "@/lib/supabase/server";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/lib/rotas/destinos-do-banco", () => ({
  garantirDestinosDosPedidos: vi.fn(),
}));

const ORG_ID = "22222222-2222-4222-8222-222222222222";
const CARGA = "11111111-1111-4111-8111-111111111111";
const PEDIDO = "33333333-3333-4333-8333-333333333333";

type Chamada = { tabela: string; op: string; args: unknown[] };

function fake() {
  const chamadas: Chamada[] = [];
  const resposta = (tabela: string, op: string) => {
    if (tabela === "shipments" && op === "select") {
      return { data: { id: CARGA, numero: 7, status: "montando" }, error: null };
    }
    if (tabela === "commercial_orders" && op === "select") {
      return { data: [{ id: PEDIDO, numero: 10, status: "faturado" }], error: null };
    }
    if (tabela === "shipment_orders" && op === "insert") {
      return {
        data: [{ id: "so1", order_id: PEDIDO, sequencia: 1 }],
        error: null,
      };
    }
    return { data: [], error: null };
  };

  const cliente = {
    from(tabela: string) {
      let op = "select";
      const q: Record<string, unknown> = {};
      q.select = (...args: unknown[]) => {
        chamadas.push({ tabela, op, args });
        return q;
      };
      q.eq = (...args: unknown[]) => {
        chamadas.push({ tabela, op, args });
        return q;
      };
      q.in = (...args: unknown[]) => {
        chamadas.push({ tabela, op, args });
        return q;
      };
      q.order = () => q;
      q.limit = () => q;
      q.maybeSingle = () => Promise.resolve(resposta(tabela, op));
      q.insert = (...args: unknown[]) => {
        op = "insert";
        chamadas.push({ tabela, op, args });
        return q;
      };
      q.update = (...args: unknown[]) => {
        op = "update";
        chamadas.push({ tabela, op, args });
        return q;
      };
      q.then = (ok: unknown, err: unknown) =>
        Promise.resolve(resposta(tabela, op)).then(ok as never, err as never);
      return q;
    },
  };
  return { cliente, chamadas };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(requireRole).mockResolvedValue({
    ok: true,
    user: { id: "u1" },
    org: { orgId: ORG_ID },
  } as never);
});

describe("POST /api/v1/shipments/[id]/orders", () => {
  it("pedido sem endereço retorna 201, liga destino e devolve avisos sem 422", async () => {
    vi.mocked(garantirDestinosDosPedidos).mockResolvedValue({
      destinos: new Map([[PEDIDO, "d-sem-endereco"]]),
      erro: null,
      incompletos: [
        {
          order_id: PEDIDO,
          numero: 10,
          campos_faltando: ["logradouro"],
          motivo: "Endereço incompleto: falta logradouro (rua).",
        },
      ],
    });
    const { cliente, chamadas } = fake();
    vi.mocked(createClient).mockResolvedValue(cliente as never);

    const { POST } = await import("./route");
    const res = await POST(
      new NextRequest(`http://localhost/api/v1/shipments/${CARGA}/orders`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ order_ids: [PEDIDO] }),
      }),
      { params: Promise.resolve({ id: CARGA }) },
    );

    expect(res.status).toBe(201);
    const corpo = (await res.json()) as {
      data: {
        shipment_id: string;
        adicionados: { order_id: string }[];
        avisos?: { order_id: string; campos_faltando?: string[] }[];
      };
    };
    expect(corpo.data.shipment_id).toBe(CARGA);
    expect(corpo.data.adicionados).toHaveLength(1);
    expect(corpo.data.avisos?.[0]?.order_id).toBe(PEDIDO);
    expect(corpo.data.avisos?.[0]?.campos_faltando).toContain("logradouro");
    const insercao = chamadas.find((c) => c.tabela === "shipment_orders" && c.op === "insert");
    expect(insercao?.args[0]).toEqual([
      expect.objectContaining({ order_id: PEDIDO, shipment_id: CARGA, status: "na_carga" }),
    ]);
    expect(
      chamadas.some(
        (c) =>
          c.tabela === "shipment_orders" &&
          c.op === "update" &&
          (c.args[0] as { destination_id?: string } | undefined)?.destination_id ===
            "d-sem-endereco",
      ),
    ).toBe(true);
  });
});
