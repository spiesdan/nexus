import { describe, expect, it } from "vitest";

import {
  produtosRecorrentes,
  totalPagoDoContato,
  ultimaCompraComItens,
} from "./cliente-360";

type Linha = Record<string, unknown>;

/**
 * Fake mínimo do PostgREST: `from/select/eq/not(in)/in/order` e a promessa.
 * O filtro é aplicado de verdade, então o teste de "recebível sem order_id" e
 * o de cancelado provam a query, não só o pós-processamento.
 */
function fakeDb(tabelas: Record<string, Linha[]>) {
  let tabela = "";
  let filtros: ((linha: Linha) => boolean)[] = [];
  let ordem: string | null = null;
  let ascendente = true;
  const q: Record<string, unknown> = {};
  q.select = () => q;
  q.eq = (coluna: string, valor: unknown) => {
    filtros.push((l) => l[coluna] === valor);
    return q;
  };
  q.not = (coluna: string, op: string, valor: unknown) => {
    if (op === "in") {
      const lista = String(valor)
        .replace(/^\(|\)$/g, "")
        .split(",")
        .map((v) => v.trim());
      filtros.push((l) => !lista.includes(String(l[coluna])));
    }
    return q;
  };
  q.in = (coluna: string, valores: unknown[]) => {
    const set = new Set(valores);
    filtros.push((l) => set.has(l[coluna]));
    return q;
  };
  q.order = (coluna: string, opcoes?: { ascending?: boolean }) => {
    ordem = coluna;
    ascendente = opcoes?.ascending ?? true;
    return q;
  };
  q.limit = () => q;
  q.then = (resolve: (r: { data: Linha[]; error: null }) => unknown) => {
    let linhas: Linha[] = (tabelas[tabela] ?? [])
      .map((l) => ({ organization_id: "org", ...l }))
      .filter((l) => filtros.every((f) => f(l)));
    if (ordem) {
      const col = ordem;
      linhas = [...linhas].sort((a, b) => {
        const x = a[col];
        const y = b[col];
        return (x === y ? 0 : x! < y! ? -1 : 1) * (ascendente ? 1 : -1);
      });
    }
    resolve({ data: linhas, error: null });
  };
  return {
    from(t: string) {
      tabela = t;
      filtros = [];
      ordem = null;
      ascendente = true;
      return q;
    },
  } as never;
}

const pedido = (extra: Partial<Linha> & { id: string }): Linha => ({
  organization_id: "org",
  numero: 1,
  contact_id: "c1",
  total_cents: 1000,
  status: "aprovado",
  created_at: "2026-12-01T10:00:00Z",
  ...extra,
});

const item = (extra: Partial<Linha> & { order_id: string }): Linha => ({
  produto_codigo: "P1",
  produto_nome: "Produto 1",
  quantidade: 1,
  subtotal_cents: 100,
  posicao: 1,
  organization_id: "org",
  ...extra,
});

describe("totalPagoDoContato", () => {
  it("(a) cliente sem compra não lança e devolve vazio", async () => {
    const db = fakeDb({ commercial_orders: [] });
    await expect(totalPagoDoContato(db, "org", "c1")).resolves.toEqual({
      pagoCents: 0,
      qtdTitulos: 0,
      temTitulo: false,
      saldoAbertoCents: 0,
    });
  });

  it("(b) pagamento parcial: pago < total e saldo aberto correto", async () => {
    const db = fakeDb({
      commercial_orders: [pedido({ id: "o1", total_cents: 1000 })],
      financial_receivables: [
        { id: "r1", order_id: "o1", contact_id: "c1", valor_original_cents: 1000, status: "aberto" },
      ],
      financial_payments: [{ id: "p1", receivable_id: "r1", valor_cents: 400 }],
    });
    await expect(totalPagoDoContato(db, "org", "c1")).resolves.toEqual({
      pagoCents: 400,
      qtdTitulos: 1,
      temTitulo: true,
      saldoAbertoCents: 600,
    });
  });

  it("(c) recebível sem order_id não é atribuído ao cliente", async () => {
    const db = fakeDb({
      commercial_orders: [pedido({ id: "o1" })],
      financial_receivables: [
        { id: "r1", order_id: "o1", contact_id: "c1", valor_original_cents: 1000, status: "aberto" },
        { id: "rj", order_id: null, contact_id: "c1", valor_original_cents: 9999, status: "aberto" },
      ],
      financial_payments: [
        { id: "p1", receivable_id: "r1", valor_cents: 400 },
        { id: "pj", receivable_id: "rj", valor_cents: 9999 },
      ],
    });
    const r = await totalPagoDoContato(db, "org", "c1");
    expect(r).toMatchObject({ pagoCents: 400, qtdTitulos: 1, saldoAbertoCents: 600 });
  });

  it("(e) pedido cancelado/rascunho não entra", async () => {
    const db = fakeDb({
      commercial_orders: [
        pedido({ id: "ok", total_cents: 1000 }),
        pedido({ id: "canc", status: "cancelado", total_cents: 5000 }),
        pedido({ id: "draft", status: "rascunho", total_cents: 7000 }),
      ],
      financial_receivables: [
        { id: "r1", order_id: "ok", valor_original_cents: 1000, status: "aberto" },
        { id: "r2", order_id: "canc", valor_original_cents: 5000, status: "aberto" },
      ],
      financial_payments: [
        { id: "p1", receivable_id: "r1", valor_cents: 1000 },
        { id: "p2", receivable_id: "r2", valor_cents: 5000 },
      ],
    });
    await expect(totalPagoDoContato(db, "org", "c1")).resolves.toMatchObject({
      pagoCents: 1000,
      qtdTitulos: 1,
      saldoAbertoCents: 0,
    });
  });
});

describe("produtosRecorrentes", () => {
  it("(d) produto em 1 pedido não é recorrente; em 2 pedidos é", async () => {
    const db = fakeDb({
      commercial_orders: [
        pedido({ id: "o1", created_at: "2026-12-01T10:00:00Z" }),
        pedido({ id: "o2", created_at: "2026-12-03T10:00:00Z" }),
      ],
      commercial_order_items: [
        item({ order_id: "o1", produto_codigo: "A", produto_nome: "A", subtotal_cents: 100 }),
        item({ order_id: "o2", produto_codigo: "A", produto_nome: "A", subtotal_cents: 200 }),
        item({ order_id: "o1", produto_codigo: "B", produto_nome: "B", subtotal_cents: 500 }),
      ],
    });
    const r = await produtosRecorrentes(db, "org", "c1");
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({ codigo: "A", pedidos: 2, quantidade: 2, valorCents: 300 });
  });

  it("(e) itens de pedido cancelado/rascunho não entram", async () => {
    const db = fakeDb({
      commercial_orders: [
        pedido({ id: "o1" }),
        pedido({ id: "o2" }),
        pedido({ id: "canc", status: "cancelado" }),
      ],
      commercial_order_items: [
        item({ order_id: "o1", produto_codigo: "A" }),
        item({ order_id: "o2", produto_codigo: "A" }),
        item({ order_id: "canc", produto_codigo: "A" }),
        item({ order_id: "canc", produto_codigo: "B" }),
      ],
    });
    const r = await produtosRecorrentes(db, "org", "c1");
    expect(r.map((p) => p.codigo)).toEqual(["A"]);
    expect(r[0]!.pedidos).toBe(2);
  });

  it("respeita o limite e ordena por pedidos distintos, depois valor", async () => {
    const db = fakeDb({
      commercial_orders: ["o1", "o2", "o3"].map((id) => pedido({ id })),
      commercial_order_items: [
        item({ order_id: "o1", produto_codigo: "A", subtotal_cents: 10 }),
        item({ order_id: "o2", produto_codigo: "A", subtotal_cents: 10 }),
        item({ order_id: "o1", produto_codigo: "B", subtotal_cents: 50 }),
        item({ order_id: "o2", produto_codigo: "B", subtotal_cents: 50 }),
        item({ order_id: "o3", produto_codigo: "B", subtotal_cents: 50 }),
        item({ order_id: "o1", produto_codigo: "C", subtotal_cents: 99 }),
        item({ order_id: "o2", produto_codigo: "C", subtotal_cents: 99 }),
      ],
    });
    const r = await produtosRecorrentes(db, "org", "c1", { limite: 1 });
    expect(r).toHaveLength(1);
    expect(r[0]!.codigo).toBe("B");
  });
});

describe("ultimaCompraComItens", () => {
  it("(a) cliente sem compra devolve null", async () => {
    await expect(ultimaCompraComItens(fakeDb({ commercial_orders: [] }), "org", "c1")).resolves.toBeNull();
  });

  it("(f) última compra válida traz itens na ordem do pedido", async () => {
    const db = fakeDb({
      commercial_orders: [
        pedido({ id: "antiga", numero: 10, created_at: "2026-12-01T10:00:00Z" }),
        pedido({ id: "ultima", numero: 42, total_cents: 700, created_at: "2026-12-04T10:00:00Z" }),
        pedido({ id: "cancelada", numero: 43, status: "cancelado", created_at: "2026-12-05T10:00:00Z" }),
      ],
      commercial_order_items: [
        item({ order_id: "ultima", produto_codigo: "B", produto_nome: "Segundo", posicao: 2, subtotal_cents: 200 }),
        item({ order_id: "ultima", produto_codigo: "A", produto_nome: "Primeiro", posicao: 1, subtotal_cents: 500 }),
        item({ order_id: "cancelada", produto_codigo: "X", produto_nome: "Não entra", posicao: 1 }),
      ],
    });
    const r = await ultimaCompraComItens(db, "org", "c1");
    expect(r).toMatchObject({ numero: 42, totalCents: 700 });
    expect(r?.itens.map((i) => i.nome)).toEqual(["Primeiro", "Segundo"]);
  });
});
