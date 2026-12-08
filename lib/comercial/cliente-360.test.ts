import { describe, expect, it } from "vitest";

import {
  comprasValidasDoContato,
  normalizarPaginaDeCompras,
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
  let pedeCount = false;
  let faixa: [number, number] | null = null;
  const q: Record<string, unknown> = {};
  q.select = (_colunas: string, opcoes?: { count?: string }) => {
    pedeCount = opcoes?.count === "exact";
    return q;
  };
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
  q.range = (de: number, ate: number) => {
    faixa = [de, ate];
    return q;
  };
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
    const total = linhas.length;
    if (faixa) linhas = linhas.slice(faixa[0], faixa[1] + 1);
    resolve({ data: linhas, error: null, ...(pedeCount ? { count: total } : {}) });
  };
  return {
    from(t: string) {
      tabela = t;
      filtros = [];
      ordem = null;
      ascendente = true;
      pedeCount = false;
      faixa = null;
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
        pedido({ id: "o1", created_at: "2026-12-01T10:00:00Z" }),
        pedido({ id: "o2", created_at: "2026-12-02T10:00:00Z" }),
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
      commercial_orders: ["o1", "o2", "o3"].map((id, i) =>
        pedido({ id, created_at: `2026-12-0${i + 1}T10:00:00Z` }),
      ),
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

describe("produtosRecorrentes — intervalo mediano de recompra", () => {
  it("mediana dos dias entre ocasiões distintas do mesmo produto", async () => {
    const db = fakeDb({
      commercial_orders: [
        pedido({ id: "o1", created_at: "2026-01-01T10:00:00Z" }),
        pedido({ id: "o2", created_at: "2026-01-22T10:00:00Z" }),
        pedido({ id: "o3", created_at: "2026-02-12T10:00:00Z" }),
      ],
      commercial_order_items: [
        item({ order_id: "o1" }),
        item({ order_id: "o2" }),
        item({ order_id: "o3" }),
      ],
    });

    const [p] = await produtosRecorrentes(db as never, "org", "c1");
    // 01/01 → 01/22 = 21; 01/22 → 02/12 = 21; mediana 21.
    expect(p?.intervaloMedianoDias).toBe(21);
  });

  it("7 pedidos no MESMO dia NÃO são recorrência (não entra na lista)", async () => {
    const db = fakeDb({
      commercial_orders: Array.from({ length: 7 }, (_, i) =>
        pedido({
          id: `o${i + 1}`,
          created_at: `2026-01-01T${String(9 + i).padStart(2, "0")}:00:00Z`,
        }),
      ),
      commercial_order_items: Array.from({ length: 7 }, (_, i) =>
        item({ order_id: `o${i + 1}` }),
      ),
    });

    // Recorrente é DIA distinto, não pedido: 7 no mesmo dia não fazem ciclo.
    await expect(produtosRecorrentes(db as never, "org", "c1")).resolves.toEqual([]);
  });

  it("4 no dia A + 1 no dia B: recorrente, mediana entre os dois dias", async () => {
    const db = fakeDb({
      commercial_orders: [
        pedido({ id: "a1", created_at: "2026-01-01T09:00:00Z" }),
        pedido({ id: "a2", created_at: "2026-01-01T11:00:00Z" }),
        pedido({ id: "a3", created_at: "2026-01-01T15:00:00Z" }),
        pedido({ id: "a4", created_at: "2026-01-01T18:00:00Z" }),
        pedido({ id: "b1", created_at: "2026-01-22T10:00:00Z" }),
      ],
      commercial_order_items: ["a1", "a2", "a3", "a4", "b1"].map((order_id) =>
        item({ order_id }),
      ),
    });

    const [p] = await produtosRecorrentes(db as never, "org", "c1");
    expect(p?.pedidos).toBe(5);
    expect(p?.intervaloMedianoDias).toBe(21);
  });
});

describe("comprasValidasDoContato — a tabela do Cliente 360", () => {
  it("pagina 5, conta o total exato e exclui rascunho e cancelado", async () => {
    const validos = [1, 2, 3, 4, 5, 6, 7].map((n) =>
      pedido({
        id: `o${n}`,
        numero: 100 + n,
        total_cents: n * 1000,
        created_at: `2026-12-0${n}T10:00:00Z`,
      }),
    );
    const db = fakeDb({
      commercial_orders: [
        ...validos,
        pedido({ id: "orc", numero: 200, status: "rascunho" }),
        pedido({ id: "canc", numero: 201, status: "cancelado" }),
      ],
      commercial_order_items: [
        item({ order_id: "o7" }),
        item({ order_id: "o7", produto_codigo: "P2" }),
        item({ order_id: "o6" }),
      ],
    });

    const p1 = await comprasValidasDoContato(db as never, "org", "c1", { pagina: 1, limite: 5 });
    expect(p1.total).toBe(7);
    expect(p1.compras).toHaveLength(5);
    expect(p1.compras.map((c) => c.numero)).toEqual([107, 106, 105, 104, 103]);
    expect(p1.compras[0]).toMatchObject({ id: "o7", status: "aprovado", itens: 2, totalCents: 7000 });
    expect(p1.compras[1]).toMatchObject({ id: "o6", itens: 1 });
    // Pedido sem item detalhado: "—" na tela, não 0.
    expect(p1.compras[2]).toMatchObject({ id: "o5", itens: null });

    const p2 = await comprasValidasDoContato(db as never, "org", "c1", { pagina: 2, limite: 5 });
    expect(p2.total).toBe(7);
    expect(p2.compras.map((c) => c.numero)).toEqual([102, 101]);
    expect(p2.compras.map((c) => c.id)).not.toContain("orc");
    expect(p2.compras.map((c) => c.id)).not.toContain("canc");
  });
});


describe("normalizarPaginaDeCompras — nunca 'Página 3 de 2'", () => {
  const total = 7;
  const limite = 5; // 2 páginas

  it("página 3 cai na última válida (2)", () => {
    expect(normalizarPaginaDeCompras({ pagina: 3, total, limite })).toBe(2);
  });

  it("página 99 cai na última válida (2)", () => {
    expect(normalizarPaginaDeCompras({ pagina: 99, total, limite })).toBe(2);
  });

  it("página 0 cai na 1", () => {
    expect(normalizarPaginaDeCompras({ pagina: 0, total, limite })).toBe(1);
  });

  it("sem compras (total 0) a única página é a 1", () => {
    expect(normalizarPaginaDeCompras({ pagina: 9, total: 0, limite })).toBe(1);
  });

  it("total null (count indisponível) não vira página fora do range", () => {
    expect(normalizarPaginaDeCompras({ pagina: 9, total: null, limite })).toBe(1);
  });
});
