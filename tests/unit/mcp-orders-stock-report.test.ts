import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/audit", () => ({
  audit: vi.fn().mockResolvedValue(undefined),
  isServiceRoleConfigured: () => false,
}));

import { crmDailyReport, crmListOrders, crmStockSummary } from "@/lib/mcp/tools/comercio";
import { allTools } from "@/lib/mcp/tools";
import { TOOL_CATALOG } from "@/lib/mcp/tools/catalogo";
import type { McpContext } from "@/lib/mcp/types";

const ORG = "22222222-2222-4222-8222-222222222222";
const OUTRA = "33333333-3333-4333-8333-333333333333";

type Linha = Record<string, unknown>;

interface Chamada {
  tabela: string;
  coluna: string;
  valor: unknown;
}

function banco(tabelas: Record<string, Linha[]>, timezone = "America/Sao_Paulo") {
  const chamadas: Chamada[] = [];
  const from = (tabela: string) => {
    const filtros: ((l: Linha) => boolean)[] = [];
    const ordens: { coluna: string; asc: boolean }[] = [];
    let limite = Number.POSITIVE_INFINITY;
    let contagem = false;
    let cabecalho = false;
    const q: Record<string, unknown> = {};
    q.select = (_cols: string, opts?: { count?: string; head?: boolean }) => {
      if (opts?.count) contagem = true;
      if (opts?.head) cabecalho = true;
      return q;
    };
    q.eq = (coluna: string, valor: unknown) => {
      chamadas.push({ tabela, coluna, valor });
      filtros.push((l) => l[coluna] === valor);
      return q;
    };
    q.gte = (coluna: string, valor: unknown) => {
      filtros.push((l) => String(l[coluna] ?? "") >= String(valor));
      return q;
    };
    q.lt = (coluna: string, valor: unknown) => {
      filtros.push((l) => String(l[coluna] ?? "") < String(valor));
      return q;
    };
    q.not = () => q;
    q.in = (coluna: string, valores: unknown[]) => {
      const set = new Set(valores);
      filtros.push((l) => set.has(l[coluna]));
      return q;
    };
    q.is = (coluna: string, valor: unknown) => {
      filtros.push((l) => l[coluna] === valor || (valor === null && l[coluna] == null));
      return q;
    };
    q.or = (expressao: string) => {
      const menor = /ordered_at\.lt\.([^,]+),and\(ordered_at\.eq\.([^,]+),id\.lt\.([^)]+)\)/.exec(expressao);
      if (menor) {
        const [, t1, t2, id] = menor;
        filtros.push(
          (l) => String(l.ordered_at) < String(t1) || (String(l.ordered_at) === String(t2) && String(l.id) < String(id)),
        );
      }
      return q;
    };
    q.order = (coluna: string, opts?: { ascending?: boolean }) => {
      ordens.push({ coluna, asc: opts?.ascending ?? true });
      return q;
    };
    q.limit = (n: number) => {
      limite = n;
      return q;
    };
    q.range = () => q;
    q.maybeSingle = () => {
      if (tabela === "organizations") return Promise.resolve({ data: { timezone }, error: null });
      const linhas = (tabelas[tabela] ?? []).filter((l) => filtros.every((f) => f(l)));
      return Promise.resolve({ data: linhas[0] ?? null, error: null });
    };
    q.then = (ok: (v: unknown) => unknown) => {
      let linhas: Linha[] = (tabelas[tabela] ?? []).map((l) => ({ organization_id: ORG, ...l })).filter((l) => filtros.every((f) => f(l)));
      if (ordens.length) {
        linhas = [...linhas].sort((a, b) => {
          for (const o of ordens) {
            const x = a[o.coluna];
            const y = b[o.coluna];
            if (x === y) continue;
            return (x! < y! ? -1 : 1) * (o.asc ? 1 : -1);
          }
          return 0;
        });
      }
      linhas = linhas.slice(0, limite);
      const count = contagem ? linhas.length : null;
      return Promise.resolve({ data: cabecalho ? null : linhas, error: null, count }).then(ok);
    };
    return q;
  };
  return { from, chamadas };
}

function ctx(b: ReturnType<typeof banco>): McpContext {
  return {
    organizationId: ORG,
    role: "agent",
    actor: { type: "ai_agent", id: "run_1", role: "agent", api_token_id: "tok" },
    apiTokenId: "tok",
    requestId: "req",
    supabase: b as never,
  };
}

const contato = { id: "55555555-5555-4555-8555-555555555555", display_name: "Mercado A", name: "Mercado A", cidade: "Mafra", uf: "SC" };

describe("crm_list_orders", () => {
  it("está no runtime e no catálogo, é read e não aceita organização", () => {
    expect(allTools.some((t) => t.name === "crm_list_orders")).toBe(true);
    expect(TOOL_CATALOG.some((t) => t.name === "crm_list_orders")).toBe(true);
    expect(crmListOrders.requiresScope).toBe("mcp:read");
    expect(crmListOrders.requiresRole).toBe("agent");
    expect(Object.keys(crmListOrders.inputSchema)).not.toContain("organization_id");
  });

  it("pagina, resume e devolve contato, filtrando pela org do contexto", async () => {
    const b = banco({
      orders: [
        { id: "11111111-1111-4111-8111-111111111111", ordered_at: "2026-12-09T12:00:00Z", status: "pago", total_cents: 1000, payment_method: "pix", fulfillment_status: "entregue", contact_id: contato.id, contacts: contato },
        { id: "22222222-2222-4222-8222-222222222222", ordered_at: "2026-12-08T12:00:00Z", status: "pago", total_cents: 2000, payment_method: "boleto", fulfillment_status: null, contact_id: null, contacts: null },
        { id: "33333333-3333-4333-8333-333333333333", ordered_at: "2026-12-07T12:00:00Z", status: "cancelado", total_cents: 3000, payment_method: null, fulfillment_status: null, contact_id: null, contacts: null },
        { id: "44444444-4444-4444-8444-444444444444", ordered_at: "2026-12-08T06:00:00Z", status: "pago", total_cents: 500, payment_method: null, fulfillment_status: null, contact_id: null, contacts: null },
      ],
    });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const r = (await crmListOrders.handler({ from: "2026-12-08", to: "2026-12-09", limit: 2 }, ctx(b))) as Record<string, any>;
    expect(r.resumo).toEqual({ qtd: 2, total_cents: 3000 });
    expect(r.pedidos[0].contato).toEqual({ id: contato.id, nome: "Mercado A" });
    expect(r.next_cursor).toBeTruthy();
    expect(b.chamadas.filter((c) => c.tabela === "orders" && c.coluna === "organization_id" && c.valor === ORG).length).toBeGreaterThan(0);
  });

  it("período vazio devolve zeros e sem cursor", async () => {
    const b = banco({ orders: [] });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const r = (await crmListOrders.handler({ from: "2026-12-09", to: "2026-12-09" }, ctx(b))) as Record<string, any>;
    expect(r.pedidos).toEqual([]);
    expect(r.resumo).toEqual({ qtd: 0, total_cents: 0 });
    expect(r.next_cursor).toBeNull();
  });

  it("usa o dia de São Paulo: 23h ainda é hoje e 00h do dia seguinte já é amanhã", async () => {
    const b = banco({
      orders: [
        // 23:30 de 09/12 em São Paulo (02:30 UTC de 10/12): entra no dia 9.
        { id: "a", ordered_at: "2026-12-10T02:30:00Z", status: "pago", total_cents: 100, payment_method: null, fulfillment_status: null, contact_id: null, contacts: null },
        // 00:30 de 10/12 em São Paulo (03:30 UTC de 10/12): já é dia 10.
        { id: "b", ordered_at: "2026-12-10T03:30:00Z", status: "pago", total_cents: 200, payment_method: null, fulfillment_status: null, contact_id: null, contacts: null },
      ],
    });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const r = (await crmListOrders.handler({ from: "2026-12-09", to: "2026-12-09" }, ctx(b))) as Record<string, any>;
    expect(r.pedidos.map((p: { id: string }) => p.id)).toEqual(["a"]);
    expect(r.resumo).toEqual({ qtd: 1, total_cents: 100 });
    expect(r.janela).toMatchObject({
      from: "2026-12-09",
      to: "2026-12-09",
      timezone: "America/Sao_Paulo",
    });
  });

  it("status entra na query", async () => {
    const b = banco({ orders: [] });
    await crmListOrders.handler({ from: "2026-12-09", to: "2026-12-09", status: "pago" }, ctx(b));
    expect(b.chamadas.some((c) => c.coluna === "status" && c.valor === "pago")).toBe(true);
  });
});

describe("crm_stock_summary", () => {
  it("resume controlados, unidades, zerados e abaixo do limiar sem custo", async () => {
    const b = banco({
      catalog_products: [
        { codigo: "A", nome: "A", quantidade: 0, estoque_minimo: 5, controla_estoque: true, ativo: true },
        { codigo: "B", nome: "B", quantidade: 2, estoque_minimo: 3, controla_estoque: true, ativo: true },
        { codigo: "C", nome: "C", quantidade: 10, estoque_minimo: 1, controla_estoque: true, ativo: true },
      ],
    });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const r = (await crmStockSummary.handler({ low_only: true, limiar: 5, limit: 10 }, ctx(b))) as Record<string, any>;
    expect(r).toMatchObject({ skus_controlados: 3, unidades_total: 12, zerados: 1, abaixo_do_limiar: 2 });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    expect(r.itens.map((i: any) => i.codigo)).toEqual(["A", "B"]);
    expect(JSON.stringify(r)).not.toContain("custo");
  });

  it("estoque zerado continua contando, e lista vazia devolve zeros", async () => {
    const vazio = banco({ catalog_products: [] });
    await expect(crmStockSummary.handler({ low_only: false, limiar: 5, limit: 10 }, ctx(vazio))).resolves.toMatchObject({
      skus_controlados: 0,
      unidades_total: 0,
      zerados: 0,
      itens: [],
    });
  });
});

describe("crm_daily_report", () => {
  it("monta atividade, vendas, mês, notas e campanhas com fonte/janela", async () => {
    const xmlCompleto =
      "<ICMSTot><vICMS>10.00</vICMS><vIPI>1.00</vIPI><vPIS>0.65</vPIS><vCOFINS>3.00</vCOFINS></ICMSTot>";
    const xmlIncompleto = "<ICMSTot><vICMS>10.00</vICMS></ICMSTot>";
    const b = banco({
      orders: [
        { id: "o1", ordered_at: "2026-12-09T10:00:00Z", total_cents: 1000, payment_method: "pix", contact_id: contato.id, contacts: { cidade: "Mafra", uf: "SC" } },
        { id: "o2", ordered_at: "2026-12-09T11:00:00Z", total_cents: 500, payment_method: null, contact_id: null, contacts: null },
      ],
      contacts: [{ id: "c1", created_at: "2026-12-09T10:00:00Z" }, { id: "c2", created_at: "2026-12-09T11:00:00Z" }],
      conversations: [{ id: "v1", last_outbound_at: "2026-12-09T11:00:00Z" }],
      invoices: [
        { status: "autorizada", created_at: "2026-12-09T10:00:00Z", total_cents: 1000, xml: xmlCompleto },
        { status: "pendente", created_at: "2026-12-09T10:30:00Z", total_cents: 500, xml: xmlIncompleto },
      ],
      automatic_sales_campaigns: [
        { cidade: "Mafra", uf: "SC", status: "active" },
        { cidade: "Mafra", uf: "SC", status: "active" },
        { cidade: "Lapa", uf: "PR", status: "pausada" },
      ],
      automatic_sales_queue: [{ contact_id: "c1", dia: "2026-12-09" }, { contact_id: "c2", dia: "2026-12-09" }, { contact_id: null, dia: "2026-12-09" }],
      commercial_orders: [
        { created_at: "2026-12-09T10:00:00Z", total_cents: 1000, status: "faturado" },
        { created_at: "2026-12-09T11:00:00Z", total_cents: 500, status: "aprovado" },
        { created_at: "2026-12-09T12:00:00Z", total_cents: 900, status: "cancelado" },
      ],
    });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const r = (await crmDailyReport.handler({ data: "2026-12-09" }, ctx(b))) as Record<string, any>;
    expect(r.atividade).toMatchObject({ pedidos_criados: 2, notas_emitidas: 2, clientes_novos: 2, conversas_atendidas: 1 });
    expect(r.vendas.total_cents).toBe(1500);
    expect(r.vendas.por_cidade).toEqual([
      { cidade: "Mafra", total_cents: 1000, qtd: 1 },
      { cidade: "Sem cidade", total_cents: 500, qtd: 1 },
    ]);
    expect(r.vendas.por_forma_pagamento[0]).toEqual({ forma: "pix", total_cents: 1000, qtd: 1 });
    expect(r.mes_ate_agora).toEqual({ total_cents: 1500, qtd: 2 });
    expect(r.notas.impostos_cents).toBeNull();
    expect(r.notas.impostos_motivo).toMatch(/xml_sem_/);
    expect(r.campanhas.ativas).toBe(2);
    expect(r.campanhas.contatos_abordados_hoje).toBe(2);
    expect(r.fonte.vendas).toBe("orders");
    expect(r.janela).toMatchObject({ data: "2026-12-09", timezone: "America/Sao_Paulo" });
    expect(b.chamadas.filter((c) => c.coluna === "organization_id" && c.valor === ORG).length).toBeGreaterThanOrEqual(7);
  });

  it("soma impostos do ICMSTot quando o XML está completo", async () => {
    const b = banco({
      invoices: [
        {
          status: "autorizada",
          created_at: "2026-12-09T10:00:00Z",
          total_cents: 1000,
          xml: "<ICMSTot><vICMS>10.00</vICMS><vIPI>1.00</vIPI><vPIS>0.65</vPIS><vCOFINS>3.00</vCOFINS></ICMSTot>",
        },
      ],
    });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const r = (await crmDailyReport.handler({ data: "2026-12-09" }, ctx(b))) as Record<string, any>;
    expect(r.notas).toMatchObject({ qtd: 1, total_cents: 1000, impostos_cents: 1465, impostos_motivo: null });
  });

  it("conta o pedido das 02:03 UTC no dia anterior de São Paulo", async () => {
    const b = banco({
      orders: [
        // 23:03 de 09/12 em São Paulo; em UTC já é 10/12.
        { id: "o-noite", ordered_at: "2026-12-10T02:03:00Z", total_cents: 700, payment_method: "pix", contact_id: null, contacts: null },
      ],
    });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const r = (await crmDailyReport.handler({ data: "2026-12-09" }, ctx(b))) as Record<string, any>;
    expect(r.vendas).toMatchObject({ total_cents: 700, qtd: 1 });
    expect(r.janela).toMatchObject({ inicio: "2026-12-09T03:00:00.000Z", fim: "2026-12-10T03:00:00.000Z" });
  });

  it("dia vazio devolve zeros e impostos 0, sem inventar", async () => {
    const b = banco({});
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const r = (await crmDailyReport.handler({ data: "2026-12-09" }, ctx(b))) as Record<string, any>;
    expect(r.atividade).toEqual({ pedidos_criados: 0, notas_emitidas: 0, clientes_novos: 0, conversas_atendidas: 0 });
    expect(r.vendas.total_cents).toBe(0);
    expect(r.notas).toMatchObject({ qtd: 0, total_cents: 0, impostos_cents: 0, impostos_motivo: null });
    expect(r.campanhas.ativos ?? r.campanhas.ativas).toBe(0);
  });

  it("não lê linha de outra organização", async () => {
    const b = banco({ orders: [{ organization_id: OUTRA, id: "x", total_cents: 999 }] });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const r = (await crmDailyReport.handler({ data: "2026-12-09" }, ctx(b))) as Record<string, any>;
    expect(r.vendas.total_cents).toBe(0);
  });
});
