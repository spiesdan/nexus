import { describe, expect, it } from "vitest";

import { vendasPorCidade } from "./por-cidade";

type Pedido = {
  contact_id: string | null;
  total_cents: number;
  created_at: string;
  vendedor_user_id: string | null;
};

function fake(pedidos: Pedido[], contatos: { id: string; cidade: string | null }[]) {
  const q: Record<string, unknown> = {};
  let tabela = "";
  q.select = () => q;
  q.eq = () => q;
  q.not = () => q;
  q.gte = () => q;
  q.lt = () => q;
  q.limit = () => q;
  q.in = () => q;
  q.order = () => q;
  q.then = (resolve: (r: { data: unknown; error: null }) => unknown) =>
    resolve({ data: tabela === "commercial_orders" ? pedidos : contatos, error: null });
  return {
    from(t: string) {
      tabela = t;
      return q;
    },
  } as never;
}

const base = {
  orgId: "org",
  mes: "2026-12",
  fuso: "America/Sao_Paulo",
};

describe("vendasPorCidade", () => {
  it("agrupa por cidade e soma; contato sem cidade vira 'Sem cidade'", async () => {
    const pedidos: Pedido[] = [
      { contact_id: "c1", total_cents: 1000, created_at: "2026-12-02T12:00:00Z", vendedor_user_id: "v1" },
      { contact_id: "c1", total_cents: 500, created_at: "2026-12-02T13:00:00Z", vendedor_user_id: "v1" },
      { contact_id: "c2", total_cents: 700, created_at: "2026-12-01T12:00:00Z", vendedor_user_id: "v2" },
      { contact_id: null, total_cents: 300, created_at: "2026-12-01T12:00:00Z", vendedor_user_id: "v2" },
    ];
    const contatos = [
      { id: "c1", cidade: "Curitiba" },
      { id: "c2", cidade: null },
    ];
    const r = await vendasPorCidade({ supabase: fake(pedidos, contatos), ...base, hoje: "2026-12-02" });
    const porNome = Object.fromEntries(r.cidades.map((c) => [c.cidade, c]));
    expect(porNome.Curitiba).toMatchObject({ pedidos: 2, total: 1500, hojePedidos: 2, hojeTotal: 1500 });
    expect(porNome["Sem cidade"]).toMatchObject({ pedidos: 2, total: 1000 });
    expect(r.cidades.reduce((s, c) => s + c.total, 0)).toBe(2500);
    expect(r.cortado).toBe(false);
  });

  it("conta o 'hoje' pelo fuso da organização, não por UTC", async () => {
    // 23:30 UTC de 02/12 é 20:30 em São Paulo — ainda dia 2.
    const pedidos: Pedido[] = [
      { contact_id: "c1", total_cents: 100, created_at: "2026-12-02T23:30:00Z", vendedor_user_id: null },
    ];
    const contatos = [{ id: "c1", cidade: "Curitiba" }];
    const mesmoDia = await vendasPorCidade({
      supabase: fake(pedidos, contatos),
      ...base,
      hoje: "2026-12-02",
    });
    expect(mesmoDia.cidades[0]!.hojePedidos).toBe(1);
    const outroDia = await vendasPorCidade({
      supabase: fake(pedidos, contatos),
      ...base,
      hoje: "2026-12-03",
    });
    expect(outroDia.cidades[0]!.hojePedidos).toBe(0);
  });

  it("filtra por vendedor", async () => {
    const pedidos: Pedido[] = [
      { contact_id: "c1", total_cents: 100, created_at: "2026-12-01T12:00:00Z", vendedor_user_id: "v1" },
      { contact_id: "c1", total_cents: 900, created_at: "2026-12-01T12:00:00Z", vendedor_user_id: "v2" },
    ];
    const contatos = [{ id: "c1", cidade: "Curitiba" }];
    const r = await vendasPorCidade({
      supabase: fake(pedidos, contatos),
      ...base,
      hoje: "2026-12-01",
      filtroVendedor: "v1",
    });
    expect(r.cidades).toHaveLength(1);
    expect(r.cidades[0]).toMatchObject({ pedidos: 1, total: 100 });
  });

  it("marca cortado quando a consulta bate o teto de 20.000", async () => {
    const pedidos: Pedido[] = Array.from({ length: 20_000 }, () => ({
      contact_id: "c1",
      total_cents: 1,
      created_at: "2026-12-01T12:00:00Z",
      vendedor_user_id: null,
    }));
    const r = await vendasPorCidade({
      supabase: fake(pedidos, [{ id: "c1", cidade: "Curitiba" }]),
      ...base,
      hoje: "2026-12-01",
    });
    expect(r.cortado).toBe(true);
    expect(r.cidades[0]!.pedidos).toBe(20_000);
  });
});
