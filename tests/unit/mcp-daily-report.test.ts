/**
 * crm_daily_report — o relatório do dia que o agente e o envio das 18:00 usam.
 *
 * A conta mora em `lib/relatorios/diario.ts`; aqui se prende o contrato:
 * - venda pela MESMA régua da tela (fora rascunho e cancelado);
 * - cidade e forma de pagamento agrupadas sem inventar categoria;
 * - impostos do XML, com `null` e motivo quando não há XML;
 * - isolamento por organização;
 * - o dia é o comercial (virada no fuso), não o UTC do banco.
 */
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/audit", () => ({
  audit: vi.fn().mockResolvedValue(undefined),
  isServiceRoleConfigured: () => false,
}));
vi.mock("@/lib/comercial/contexto-indicadores", () => ({
  agregadosDoMes: vi.fn(async () => ({
    agregados: { vendidoMes: 99900, qtdMes: 3 },
    totalContatos: 0,
    cortado: false,
  })),
}));

import { crmDailyReport } from "@/lib/mcp/tools/relatorio-diario";
import { allTools } from "@/lib/mcp/tools";
import { TOOL_CATALOG } from "@/lib/mcp/tools/catalogo";
import { impostosDoXml, montarRelatorioDiario } from "@/lib/relatorios/diario";
import { resumoParcialDaFila } from "@/lib/venda-automatica/metricas";
import type { StatusDaFila } from "@/lib/venda-automatica/tipos";
import type { McpContext } from "@/lib/mcp/types";

const ORG = "22222222-2222-4222-8222-222222222222";
const OUTRA_ORG = "33333333-3333-4333-8333-333333333333";

type Linha = Record<string, unknown>;
type Filtro = (linha: Linha) => boolean;

function comparar(a: unknown, b: unknown): number {
  if (typeof a === "string" && typeof b === "string") {
    const da = Date.parse(a);
    const db = Date.parse(b);
    if (!Number.isNaN(da) && !Number.isNaN(db) && /^\d{4}-\d{2}-\d{2}T/.test(a)) return da - db;
    return a < b ? -1 : a > b ? 1 : 0;
  }
  const na = Number(a);
  const nb = Number(b);
  if (!Number.isNaN(na) && !Number.isNaN(nb)) return na - nb;
  return String(a).localeCompare(String(b));
}

/** Fake do PostgREST: filtros de verdade, contagem `head` e `maybeSingle`. */
function bancoFalso(tabelas: Record<string, Linha[]>, timezone = "America/Sao_Paulo") {
  const from = (tabela: string) => {
    const filtros: Filtro[] = [];
    let head = false;
    let contagem = false;
    const q: Record<string, unknown> = {};

    q.select = (_cols: string, opts?: { count?: string; head?: boolean }) => {
      head = Boolean(opts?.head);
      contagem = Boolean(opts?.count);
      return q;
    };
    q.eq = (coluna: string, valor: unknown) => {
      filtros.push((l) => l[coluna] === valor);
      return q;
    };
    q.neq = (coluna: string, valor: unknown) => {
      filtros.push((l) => l[coluna] !== valor);
      return q;
    };
    q.gte = (coluna: string, valor: unknown) => {
      filtros.push((l) => comparar(l[coluna], valor) >= 0);
      return q;
    };
    q.lt = (coluna: string, valor: unknown) => {
      filtros.push((l) => comparar(l[coluna], valor) < 0);
      return q;
    };
    q.lte = (coluna: string, valor: unknown) => {
      filtros.push((l) => comparar(l[coluna], valor) <= 0);
      return q;
    };
    q.in = (coluna: string, valores: unknown[]) => {
      filtros.push((l) => valores.includes(l[coluna]));
      return q;
    };
    q.not = (coluna: string, _op: string, valor: string) => {
      const dentro = /^\((.*)\)$/.exec(valor)?.[1]?.split(",") ?? [];
      filtros.push((l) => !dentro.includes(String(l[coluna])));
      return q;
    };
    q.order = () => q;
    q.limit = () => q;
    q.range = () => q;
    q.maybeSingle = () => {
      const linhas = (tabelas[tabela] ?? []).filter((l) => filtros.every((f) => f(l)));
      return Promise.resolve({ data: linhas[0] ?? null, error: null });
    };
    q.then = (ok: (v: unknown) => unknown) => {
      const linhas = (tabelas[tabela] ?? []).filter((l) => filtros.every((f) => f(l)));
      return Promise.resolve(
        ok({ data: head ? null : linhas, count: contagem ? linhas.length : null, error: null }),
      );
    };
    return q;
  };

  return {
    client: { from } as unknown as McpContext["supabase"],
    tabelas,
    timezone,
  };
}

function comOrg(banco: ReturnType<typeof bancoFalso>) {
  banco.tabelas.organizations = [{ id: ORG, timezone: banco.timezone }];
  return banco;
}

const XML = (icms: string, ipi: string, pis: string, cofins: string) =>
  `<nfe><infNFe><total><ICMSTot><vICMS>${icms}</vICMS><vIPI>${ipi}</vIPI><vPIS>${pis}</vPIS><vCOFINS>${cofins}</vCOFINS><vNF>100.00</vNF></ICMSTot></total></infNFe></nfe>`;

function bancoCompleto() {
  return comOrg(
    bancoFalso({
      commercial_orders: [
        { organization_id: ORG, status: "aprovado", total_cents: 10000, forma_pagamento: "pix", contact_id: "c1", created_at: "2026-12-09T15:00:00+00:00" },
        { organization_id: ORG, status: "faturado", total_cents: 20000, forma_pagamento: "boleto", contact_id: "c2", created_at: "2026-12-09T18:00:00+00:00" },
        { organization_id: ORG, status: "cancelado", total_cents: 500, forma_pagamento: null, contact_id: null, created_at: "2026-12-09T19:00:00+00:00" },
        { organization_id: ORG, status: "rascunho", total_cents: 300, forma_pagamento: null, contact_id: "c1", created_at: "2026-12-09T20:00:00+00:00" },
        { organization_id: OUTRA_ORG, status: "aprovado", total_cents: 99999, forma_pagamento: "pix", contact_id: null, created_at: "2026-12-09T15:00:00+00:00" },
      ],
      contacts: [
        { organization_id: ORG, id: "c1", cidade: "Mafra", uf: "sc", created_at: "2026-12-09T12:00:00+00:00" },
        { organization_id: ORG, id: "c2", cidade: null, uf: null, created_at: "2026-11-01T12:00:00+00:00" },
      ],
      conversations: [
        { organization_id: ORG, id: "v1", last_outbound_at: "2026-12-09T13:00:00+00:00" },
        { organization_id: ORG, id: "v2", last_outbound_at: "2026-12-09T21:00:00+00:00" },
        { organization_id: ORG, id: "v3", last_outbound_at: "2026-12-08T13:00:00+00:00" },
      ],
      invoices: [
        { organization_id: ORG, status: "autorizada", total_cents: 10000, xml: XML("10.00", "5.00", "1.00", "2.00"), created_at: "2026-12-09T16:00:00+00:00" },
        { organization_id: ORG, status: "cancelada", total_cents: 5000, xml: null, created_at: "2026-12-09T17:00:00+00:00" },
      ],
      automatic_sales_campaigns: [
        { organization_id: ORG, status: "active", cidade: "Mafra", uf: "SC" },
        { organization_id: ORG, status: "active", cidade: "Mafra", uf: "SC" },
        { organization_id: ORG, status: "paused", cidade: "Joinville", uf: "SC" },
      ],
      automatic_sales_queue: [
        { organization_id: ORG, dia: "2026-12-09", status: "contacted" },
        { organization_id: ORG, dia: "2026-12-09", status: "responded" },
        { organization_id: ORG, dia: "2026-12-09", status: "queued" },
        { organization_id: ORG, dia: "2026-12-09", status: "failed" },
        { organization_id: ORG, dia: "2026-12-08", status: "contacted" },
      ],
    }),
  );
}

function contexto(banco: ReturnType<typeof bancoFalso>): McpContext {
  return {
    organizationId: ORG,
    role: "agent",
    actor: {},
    apiTokenId: "token-de-teste",
    requestId: "req-de-teste",
    supabase: banco.client,
  } as unknown as McpContext;
}

describe("crm_daily_report — registro", () => {
  it("está no allTools e no catálogo, como leitura de agente", () => {
    expect(allTools.some((t) => t.name === "crm_daily_report")).toBe(true);
    expect(TOOL_CATALOG.some((t) => t.name === "crm_daily_report")).toBe(true);
    expect(crmDailyReport.category).toBe("read");
    expect(crmDailyReport.requiresRole).toBe("agent");
    expect(crmDailyReport.requiresScope).toBe("mcp:read");
  });
});

describe("crm_daily_report — o dia inteiro", () => {
  it("vendas, atividade, notas e campanhas batem com as linhas do dia", async () => {
    const banco = bancoCompleto();
    const r = await montarRelatorioDiario({
      supabase: banco.client,
      orgId: ORG,
      dia: "2026-12-09",
    });

    // Vendas: fora rascunho/cancelado e fora outra organização.
    expect(r.vendas.qtd).toBe(2);
    expect(r.vendas.total_cents).toBe(30000);
    expect(r.vendas.por_forma_pagamento).toEqual([
      { chave: "boleto", total_cents: 20000, qtd: 1 },
      { chave: "pix", total_cents: 10000, qtd: 1 },
    ]);
    expect(r.vendas.por_cidade).toEqual([
      { cidade: "Sem cidade", uf: null, total_cents: 20000, qtd: 1 },
      { cidade: "Mafra", uf: "SC", total_cents: 10000, qtd: 1 },
    ]);

    // Atividade.
    expect(r.atividade.pedidos_criados).toBe(4);
    expect(r.atividade.clientes_novos).toBe(1);
    expect(r.atividade.conversas_atendidas).toBe(2);
    expect(r.atividade.notas_emitidas).toBe(1);

    // Notas: só autorizada soma; impostos 10+5+1+2 = R$ 18,00.
    expect(r.notas.qtd).toBe(1);
    expect(r.notas.total_cents).toBe(10000);
    expect(r.notas.impostos_cents).toBe(1800);
    expect(r.notas.impostos_motivo).toBeUndefined();
    expect(r.notas.por_status).toEqual([
      { status: "autorizada", qtd: 1, total_cents: 10000 },
      { status: "cancelada", qtd: 1, total_cents: 5000 },
    ]);

    // Campanhas.
    expect(r.campanhas.ativas).toBe(2);
    expect(r.campanhas.por_cidade).toEqual([{ cidade: "Mafra", uf: "SC", qtd: 2 }]);
    expect(r.campanhas.contatos_abordados_hoje).toBe(2);
    expect(r.campanhas.respostas_hoje).toBe(1);

    expect(r.mes_ate_agora).toEqual({ total_cents: 99900, qtd: 3 });
    expect(r.timezone).toBe("America/Sao_Paulo");
    expect(r.data_referencia).toBe("2026-12-09");
  });

  it("conta a venda das 23h no dia comercial, não no dia UTC", async () => {
    const banco = comOrg(
      bancoFalso({
        commercial_orders: [
          { organization_id: ORG, status: "aprovado", total_cents: 4200, forma_pagamento: "pix", contact_id: null, created_at: "2026-12-10T02:30:00+00:00" },
        ],
      }),
    );

    const dia9 = await montarRelatorioDiario({ supabase: banco.client, orgId: ORG, dia: "2026-12-09" });
    const dia10 = await montarRelatorioDiario({ supabase: banco.client, orgId: ORG, dia: "2026-12-10" });

    expect(dia9.vendas.total_cents).toBe(4200);
    expect(dia9.vendas.qtd).toBe(1);
    expect(dia10.vendas.total_cents).toBe(0);
  });

  it("dia sem nada devolve zeros e impostos 0, sem inventar motivo", async () => {
    const banco = comOrg(bancoFalso({}));

    const r = await montarRelatorioDiario({ supabase: banco.client, orgId: ORG, dia: "2026-12-09" });

    expect(r.vendas).toEqual({ total_cents: 0, qtd: 0, por_cidade: [], por_forma_pagamento: [] });
    expect(r.atividade).toEqual({
      pedidos_criados: 0,
      notas_emitidas: 0,
      clientes_novos: 0,
      conversas_atendidas: 0,
    });
    expect(r.notas).toEqual({ qtd: 0, total_cents: 0, impostos_cents: 0, por_status: [] });
    expect(r.campanhas).toEqual({ ativas: 0, por_cidade: [], contatos_abordados_hoje: 0, respostas_hoje: 0 });
  });

  it("a contagem de campanha é a MESMA do painel, inclusive order e not_interested", async () => {
    // A sonda do QA: a fila tinha `order`, `not_interested` e `contacted`. O
    // relatório contava só `contacted` (1/0); o painel conta a régua de cota
    // (`STATUS_QUE_CONSUMEM_COTA`) e devolve 3/1. O teste falha se as duas
    // contas divergirem de novo.
    const fila = [
      { organization_id: ORG, dia: "2026-12-09", status: "order" },
      { organization_id: ORG, dia: "2026-12-09", status: "not_interested" },
      { organization_id: ORG, dia: "2026-12-09", status: "contacted" },
      { organization_id: ORG, dia: "2026-12-09", status: "queued" },
      { organization_id: ORG, dia: "2026-12-09", status: "failed" },
      { organization_id: OUTRA_ORG, dia: "2026-12-09", status: "order" },
      { organization_id: ORG, dia: "2026-12-08", status: "order" },
    ];
    const banco = comOrg(
      bancoFalso({
        automatic_sales_campaigns: [
          { organization_id: ORG, status: "active", cidade: "Mafra", uf: "SC" },
        ],
        automatic_sales_queue: fila,
      }),
    );

    const r = await montarRelatorioDiario({ supabase: banco.client, orgId: ORG, dia: "2026-12-09" });

    const doPainel = resumoParcialDaFila(
      fila
        .filter((l) => l.organization_id === ORG && l.dia === "2026-12-09")
        .map((l) => ({
          status: l.status as StatusDaFila,
          dia: l.dia,
          interest_level: null,
          snapshot: {},
          lead_id: null,
        })),
      "2026-12-09",
      0,
    );

    expect(doPainel.contatados).toBe(3);
    expect(doPainel.responderam).toBe(1);
    expect(r.campanhas.contatos_abordados_hoje).toBe(doPainel.contatados);
    expect(r.campanhas.respostas_hoje).toBe(doPainel.responderam);
  });

  it("nota autorizada sem XML devolve impostos null e diz por quê", async () => {
    const banco = comOrg(
      bancoFalso({
        invoices: [
          { organization_id: ORG, status: "autorizada", total_cents: 10000, xml: null, created_at: "2026-12-09T16:00:00+00:00" },
        ],
      }),
    );

    const r = await montarRelatorioDiario({ supabase: banco.client, orgId: ORG, dia: "2026-12-09" });

    expect(r.notas.impostos_cents).toBeNull();
    expect(r.notas.impostos_motivo).toMatch(/sem XML|não têm XML/);
  });

  it("XML parcial não vira zero: soma o que existe e avisa", async () => {
    const banco = comOrg(
      bancoFalso({
        invoices: [
          { organization_id: ORG, status: "autorizada", total_cents: 10000, xml: XML("10.00", "5.00", "1.00", "2.00"), created_at: "2026-12-09T16:00:00+00:00" },
          { organization_id: ORG, status: "autorizada", total_cents: 20000, xml: null, created_at: "2026-12-09T17:00:00+00:00" },
        ],
      }),
    );

    const r = await montarRelatorioDiario({ supabase: banco.client, orgId: ORG, dia: "2026-12-09" });

    expect(r.notas.qtd).toBe(2);
    expect(r.notas.impostos_cents).toBe(1800);
    expect(r.notas.impostos_motivo).toMatch(/1 de 2/);
  });
});

describe("impostosDoXml", () => {
  it("soma vICMS + vIPI + vPIS + vCOFINS", () => {
    expect(impostosDoXml(XML("10.00", "5.00", "1.00", "2.00"))).toBe(1800);
  });

  it("sem XML ou sem alguma das quatro tags é null, não zero", () => {
    expect(impostosDoXml(null)).toBeNull();
    expect(impostosDoXml("<ICMSTot><vICMS>1.00</vICMS></ICMSTot>")).toBeNull();
  });
});

describe("crm_daily_report — entrada", () => {
  it("recusa data inválida pelo schema", () => {
    expect(crmDailyReport.inputSchema.date.safeParse("2026-02-30").success).toBe(false);
    expect(crmDailyReport.inputSchema.date.safeParse("2026-12-09").success).toBe(true);
  });
});
