/**
 * crm_sales_summary — o resumo de vendas que o agente de WhatsApp usa.
 *
 * A tool NÃO refaz a conta: chama a mesma `agregadosDoMes` do /api/v1/home/mes.
 * O que este arquivo prende é o contrato da tool: dia/mês, zeros sem venda,
 * fuso da organização e isolamento por `ctx.organizationId`.
 */
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/audit", () => ({
  audit: vi.fn().mockResolvedValue(undefined),
  isServiceRoleConfigured: () => false,
}));

import { crmSalesSummary } from "@/lib/mcp/tools/comercio";
import { allTools } from "@/lib/mcp/tools";
import { TOOL_CATALOG } from "@/lib/mcp/tools/catalogo";
import type { McpContext } from "@/lib/mcp/types";

const ORG = "22222222-2222-4222-8222-222222222222";
const OUTRA_ORG = "33333333-3333-4333-8333-333333333333";

interface Filtro {
  tabela: string;
  coluna: string;
  valor: unknown;
}

interface Pedido {
  id: string;
  total_cents: number;
  status: string;
  origem: string;
  vendedor_user_id: string | null;
  contact_id: string | null;
  created_at: string;
}

/**
 * Banco falso mínimo para as queries de `agregadosDoMes`.
 *
 * `range` é respeitado porque `carregarJanelaDeVendas` dispara 5 páginas em
 * paralelo; devolver a lista inteira em todas duplicaria as linhas.
 */
function banco(pedidos: Pedido[], timezone = "America/Sao_Paulo") {
  const filtros: Filtro[] = [];
  const from = (tabela: string) => {
    let inicio = 0;
    let fim = Number.POSITIVE_INFINITY;
    let contagem = false;
    const q: Record<string, unknown> = {};
    q.select = (_cols: string, opts?: { count?: string }) => {
      if (opts?.count) contagem = true;
      return q;
    };
    q.eq = (coluna: string, valor: unknown) => {
      filtros.push({ tabela, coluna, valor });
      return q;
    };
    q.not = () => q;
    q.gte = () => q;
    q.lt = () => q;
    q.in = () => q;
    q.order = () => q;
    q.limit = () => q;
    q.range = (de: number, ate: number) => {
      inicio = de;
      fim = ate;
      return q;
    };
    q.maybeSingle = () =>
      Promise.resolve(
        tabela === "organizations"
          ? { data: { timezone }, error: null }
          : { data: null, error: null },
      );
    q.then = (ok: (v: unknown) => unknown) => {
      let data: unknown = [];
      let count: number | null = null;
      if (tabela === "commercial_orders") {
        data = pedidos.slice(inicio, fim === Number.POSITIVE_INFINITY ? undefined : fim + 1);
      }
      if (tabela === "contacts" && contagem) {
        data = null;
        count = 0;
      }
      return Promise.resolve({ data, error: null, count }).then(ok);
    };
    return q;
  };
  return { from, filtros };
}

function ctx(bancoFalso: ReturnType<typeof banco>): McpContext {
  return {
    organizationId: ORG,
    role: "agent",
    actor: { type: "ai_agent", id: "run_1", role: "agent", api_token_id: "tok" },
    apiTokenId: "tok",
    requestId: "req",
    supabase: bancoFalso as never,
  };
}

function pedido(over: Partial<Pedido> = {}): Pedido {
  return {
    id: "11111111-1111-4111-8111-111111111111",
    total_cents: 10_000,
    status: "faturado",
    origem: "mercos",
    vendedor_user_id: null,
    contact_id: "55555555-5555-4555-8555-555555555555",
    created_at: "2026-12-09T15:00:00Z",
    ...over,
  };
}

describe("crm_sales_summary", () => {
  it("está registrada no runtime e no catálogo", () => {
    expect(allTools.some((t) => t.name === "crm_sales_summary")).toBe(true);
    expect(TOOL_CATALOG.some((t) => t.name === "crm_sales_summary")).toBe(true);
  });

  it("o input não aceita organização — ela vem do contexto", () => {
    expect(Object.keys(crmSalesSummary.inputSchema)).toEqual(["period", "date"]);
    expect(crmSalesSummary.requiresScope).toBe("mcp:read");
    expect(crmSalesSummary.requiresRole).toBe("agent");
  });

  it("dia com venda devolve total, quantidade, ticket e o mês", async () => {
    const b = banco([
      pedido({ total_cents: 10_000 }),
      pedido({ id: "22222222-2222-4222-8222-222222222222", total_cents: 5_000 }),
    ]);
    const r = (await crmSalesSummary.handler(
      { period: "day", date: "2026-12-09" },
      ctx(b),
    )) as Record<string, unknown>;

    expect(r).toEqual({
      vendido_cents: 15_000,
      qtd_pedidos: 2,
      ticket_medio_cents: 7_500,
      vendido_mes_cents: 15_000,
      qtd_mes: 2,
      data_referencia: "2026-12-09",
      timezone: "America/Sao_Paulo",
    });
  });

  it("dia vazio devolve zeros, mesmo com venda em outro dia do mês", async () => {
    const b = banco([pedido({ created_at: "2026-12-09T15:00:00Z" })]);
    const r = (await crmSalesSummary.handler(
      { period: "day", date: "2026-12-08" },
      ctx(b),
    )) as Record<string, unknown>;

    expect(r.vendido_cents).toBe(0);
    expect(r.qtd_pedidos).toBe(0);
    expect(r.ticket_medio_cents).toBe(0);
    expect(r.vendido_mes_cents).toBe(10_000);
    expect(r.qtd_mes).toBe(1);
  });

  it("mês soma o mês inteiro, não só o dia de referência", async () => {
    const b = banco([
      pedido({ total_cents: 10_000, created_at: "2026-12-01T15:00:00Z" }),
      pedido({
        id: "22222222-2222-4222-8222-222222222222",
        total_cents: 20_000,
        created_at: "2026-12-09T15:00:00Z",
      }),
    ]);
    const r = (await crmSalesSummary.handler(
      { period: "month", date: "2026-12-09" },
      ctx(b),
    )) as Record<string, unknown>;

    expect(r.vendido_cents).toBe(30_000);
    expect(r.qtd_pedidos).toBe(2);
    expect(r.vendido_mes_cents).toBe(30_000);
    expect(r.qtd_mes).toBe(2);
  });

  it("usa o fuso da organização na virada do dia", async () => {
    // 02:00 UTC de 10/12 é 23:00 de 09/12 em São Paulo.
    const b = banco([pedido({ created_at: "2026-12-10T02:00:00Z" })]);
    const r = await crmSalesSummary.handler(
      { period: "day", date: "2026-12-09" },
      ctx(b),
    );
    expect((r as { qtd_pedidos: number }).qtd_pedidos).toBe(1);

    const outro = await crmSalesSummary.handler(
      { period: "day", date: "2026-12-10" },
      ctx(b),
    );
    expect((outro as { qtd_pedidos: number }).qtd_pedidos).toBe(0);
  });

  it("toda leitura filtra organization_id do contexto", async () => {
    const b = banco([pedido()]);
    await crmSalesSummary.handler({ period: "day", date: "2026-12-09" }, ctx(b));

    const orgs = b.filtros
      .filter((f) => f.coluna === "organization_id")
      .map((f) => f.valor);
    expect(orgs.length).toBeGreaterThan(0);
    expect(orgs.every((v) => v === ORG)).toBe(true);
    expect(orgs).not.toContain(OUTRA_ORG);
  });

  it("date inexistente é recusada no schema, não vira mês inventado", () => {
    const parsed = crmSalesSummary.inputSchema.date.safeParse("2026-02-31");
    expect(parsed.success).toBe(false);
  });
});
