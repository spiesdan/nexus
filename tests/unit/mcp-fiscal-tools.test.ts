/**
 * Tools FISCAIS de leitura — a nota emitida, sem inventar.
 *
 * O que este arquivo prende: fonte `invoices` (não `fiscal_documents`), itens
 * do XML autorizado, impostos do ICMSTot com motivo quando incompleto, status
 * normalizado com motivo de rejeição, total do intervalo inteiro (não só da
 * página), dia no fuso da organização e isolamento por `organization_id`.
 */
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/audit", () => ({
  audit: vi.fn().mockResolvedValue(undefined),
  isServiceRoleConfigured: () => false,
}));

import { crmGetInvoice, crmLastInvoice, crmListInvoices } from "@/lib/mcp/tools/fiscal";
import { allTools } from "@/lib/mcp/tools";
import { TOOL_CATALOG } from "@/lib/mcp/tools/catalogo";
import type { McpContext } from "@/lib/mcp/types";

const ORG = "22222222-2222-4222-8222-222222222222";
const OUTRA = "33333333-3333-4333-8333-333333333333";

type Linha = Record<string, unknown>;

function banco(tabelas: Record<string, Linha[]>, timezone = "America/Sao_Paulo") {
  const chamadas: { tabela: string; metodo: string; coluna?: string; valor?: unknown }[] = [];
  const from = (tabela: string) => {
    const filtros: ((l: Linha) => boolean)[] = [];
    const ordens: { coluna: string; asc: boolean }[] = [];
    let limite = Number.POSITIVE_INFINITY;
    let de = 0;
    let ate = Number.POSITIVE_INFINITY;
    const q: Record<string, unknown> = {};
    q.select = () => q;
    q.eq = (coluna: string, valor: unknown) => {
      chamadas.push({ tabela, metodo: "eq", coluna, valor });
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
    q.in = (coluna: string, valores: unknown[]) => {
      chamadas.push({ tabela, metodo: "in", coluna, valor: valores });
      const set = new Set(valores);
      filtros.push((l) => set.has(l[coluna]));
      return q;
    };
    q.or = (expressao: string) => {
      const m = /created_at\.lt\.([^,]+),and\(created_at\.eq\.([^,]+),id\.lt\.([^)]+)\)/.exec(expressao);
      if (m) {
        const [, t1, t2, id] = m;
        filtros.push(
          (l) => String(l.created_at) < String(t1) || (String(l.created_at) === String(t2) && String(l.id) < String(id)),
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
    q.range = (a: number, b: number) => {
      de = a;
      ate = b;
      return q;
    };
    q.maybeSingle = () => {
      if (tabela === "organizations") return Promise.resolve({ data: { timezone }, error: null });
      const linhas = (tabelas[tabela] ?? []).filter((l) => filtros.every((f) => f(l)));
      return Promise.resolve({ data: linhas[0] ?? null, error: null });
    };
    q.then = (ok: (v: unknown) => unknown) => {
      let linhas: Linha[] = (tabelas[tabela] ?? [])
        .map((l) => ({ organization_id: ORG, ...l }))
        .filter((l) => filtros.every((f) => f(l)));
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
      linhas = linhas.slice(de, ate === Number.POSITIVE_INFINITY ? undefined : ate + 1).slice(0, limite);
      return Promise.resolve({ data: linhas, error: null }).then(ok);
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

const contato = {
  display_name: "Mercado A",
  name: "Mercado A",
  phone_number: "+5547999990000",
};

const XML = [
  '<infNFe Id="NFe42261234567890123456789012345678901234567890"><ide>',
  "<mod>55</mod><serie>1</serie><nNF>42</nNF>",
  "<dhEmi>2026-12-09T23:30:00-03:00</dhEmi>",
  "</ide>",
  '<det nItem="1"><prod><cProd>P1</cProd><xProd>Café 500g</xProd><NCM>09012100</NCM>',
  "<CFOP>5102</CFOP><uCom>UN</uCom><qCom>2.5000</qCom><vProd>25.00</vProd></prod></det>",
  '<det nItem="2"><prod><cProd>P2</cProd><xProd>Caneca</xProd><NCM>69120000</NCM>',
  "<CFOP>5102</CFOP><uCom>UN</uCom><qCom>1.0000</qCom><vProd>10.00</vProd></prod></det>",
  "<ICMSTot><vICMS>10.00</vICMS><vIPI>1.00</vIPI><vPIS>0.65</vPIS><vCOFINS>3.00</vCOFINS></ICMSTot>",
  "</infNFe>",
].join("");

function nota(over: Linha = {}): Linha {
  return {
    id: "11111111-1111-4111-8111-111111111111",
    numero: 42,
    serie: "1",
    status: "autorizada",
    total_cents: 3500,
    xml: XML,
    sefaz_xmotivo: null,
    erro: null,
    protocolo: "123456789",
    chave_acesso: "42261234567890123456789012345678901234567890",
    created_at: "2026-12-10T02:30:00Z",
    order_id: "pedido-1",
    commercial_orders: { contact_id: "contato-1", contacts: contato },
    ...over,
  };
}

describe("registro das tools fiscais", () => {
  it("estão no runtime e no catálogo, são read e não aceitam organização", () => {
    for (const tool of [crmLastInvoice, crmGetInvoice, crmListInvoices]) {
      expect(allTools.some((t) => t.name === tool.name)).toBe(true);
      expect(TOOL_CATALOG.some((t) => t.name === tool.name)).toBe(true);
      expect(tool.requiresScope).toBe("mcp:read");
      expect(tool.requiresRole).toBe("agent");
      expect(Object.keys(tool.inputSchema)).not.toContain("organization_id");
    }
  });
});

describe("crm_last_invoice", () => {
  it("traz número, modelo, impostos do XML, cliente e dia de São Paulo", async () => {
    const b = banco({ invoices: [nota()] });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const r = (await crmLastInvoice.handler({}, ctx(b))) as Record<string, any>;
    expect(r.nota).toMatchObject({
      numero: 42,
      serie: "1",
      modelo: "55",
      status: "autorizada",
      status_origem: "autorizada",
      total_cents: 3500,
      impostos_cents: 1465,
      impostos_motivo: null,
      data_emissao: "2026-12-09",
      cliente: { id: "contato-1", nome: "Mercado A" },
    });
    expect(b.chamadas.some((c) => c.tabela === "invoices" && c.coluna === "organization_id" && c.valor === ORG)).toBe(true);
  });

  it("nota rejeitada devolve o motivo da SEFAZ", async () => {
    const b = banco({
      invoices: [nota({ status: "erro", numero: 43, sefaz_xmotivo: "Rejeição 610: total divergente" })],
    });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const r = (await crmLastInvoice.handler({}, ctx(b))) as Record<string, any>;
    expect(r.nota).toMatchObject({
      status: "rejeitada",
      status_origem: "erro",
      motivo_rejeicao: "Rejeição 610: total divergente",
    });
  });

  it("organização sem nota diz que não tem, em vez de estimar", async () => {
    const b = banco({ invoices: [] });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const r = (await crmLastInvoice.handler({}, ctx(b))) as Record<string, any>;
    expect(r).toEqual({ nota: null, motivo: "sem_nota", timezone: "America/Sao_Paulo" });
  });

  it("XML sem ICMSTot devolve impostos null com motivo", async () => {
    const b = banco({ invoices: [nota({ xml: "<infNFe><ide><mod>55</mod></ide></infNFe>" })] });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const r = (await crmLastInvoice.handler({}, ctx(b))) as Record<string, any>;
    expect(r.nota).toMatchObject({ impostos_cents: null, impostos_motivo: "xml_sem_ICMSTot" });
  });
});

describe("crm_get_invoice", () => {
  it("abre por número e devolve itens do XML e os eventos fiscais", async () => {
    const b = banco({
      invoices: [nota()],
      fiscal_events: [
        { invoice_id: nota().id, tipo: "autorizacao", status: "100", mensagem: "Autorizado", protocolo: "1", created_at: "2026-12-10T02:31:00Z" },
        { invoice_id: nota().id, tipo: "envio", status: "enviada", mensagem: null, protocolo: null, created_at: "2026-12-10T02:30:00Z" },
      ],
    });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const r = (await crmGetInvoice.handler({ numero: 42, serie: "1" }, ctx(b))) as Record<string, any>;
    expect(r.itens).toHaveLength(2);
    expect(r.itens[0]).toMatchObject({
      numero_item: 1,
      codigo: "P1",
      descricao: "Café 500g",
      ncm: "09012100",
      cfop: "5102",
      unidade: "UN",
      quantidade: 2.5,
      valor_total_cents: 2500,
    });
    expect(r.itens_motivo).toBeNull();
    expect(r.eventos).toHaveLength(2);
    expect(r.eventos[0]).toMatchObject({ tipo: "autorizacao", mensagem: "Autorizado" });
  });

  it("nota sem XML diz o motivo e não inventa item", async () => {
    const b = banco({ invoices: [nota({ xml: null })] });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const r = (await crmGetInvoice.handler({ id: nota().id as string }, ctx(b))) as Record<string, any>;
    expect(r.itens).toEqual([]);
    expect(r.itens_motivo).toBe("xml_ausente");
  });

  it("sem identificador recusa em vez de varrer o banco", async () => {
    const b = banco({ invoices: [nota()] });
    await expect(crmGetInvoice.handler({}, ctx(b))).rejects.toThrow(/id ou numero/);
  });
});

describe("crm_list_invoices", () => {
  it("pagina por cursor e soma o intervalo inteiro, não só a página", async () => {
    const b = banco({
      invoices: [
        nota({ id: "n1", numero: 1, created_at: "2026-12-09T12:00:00Z", total_cents: 1000 }),
        nota({ id: "n2", numero: 2, created_at: "2026-12-09T13:00:00Z", total_cents: 2000 }),
        nota({ id: "n3", numero: 3, created_at: "2026-12-09T14:00:00Z", total_cents: 3000 }),
      ],
    });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const r = (await crmListInvoices.handler({ from: "2026-12-09", to: "2026-12-09", limit: 2 }, ctx(b))) as Record<string, any>;
    expect(r.notas.map((n: { id: string }) => n.id)).toEqual(["n3", "n2"]);
    expect(r.total_intervalo_cents).toBe(6000);
    expect(r.qtd_intervalo).toBe(3);
    expect(r.total_parcial).toBe(false);
    expect(r.next_cursor).toBeTruthy();
  });

  it("filtra rejeitadas pelos status brutos do banco", async () => {
    const b = banco({ invoices: [nota({ status: "denegada", sefaz_xmotivo: "denegada" })] });
    await crmListInvoices.handler({ from: "2026-12-09", to: "2026-12-09", status: "rejeitada" }, ctx(b));
    const filtro = b.chamadas.find((c) => c.tabela === "invoices" && c.metodo === "in" && c.coluna === "status");
    expect(filtro?.valor).toEqual(["denegada", "erro", "rejeitada"]);
  });

  it("usa o dia de São Paulo: 23h entra no dia 9 e 00h do dia 10 não", async () => {
    const b = banco({
      invoices: [
        nota({ id: "noite", created_at: "2026-12-10T02:30:00Z" }),
        nota({ id: "madrugada", created_at: "2026-12-10T03:30:00Z" }),
      ],
    });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const r = (await crmListInvoices.handler({ from: "2026-12-09", to: "2026-12-09" }, ctx(b))) as Record<string, any>;
    expect(r.notas.map((n: { id: string }) => n.id)).toEqual(["noite"]);
  });

  it("período vazio devolve zero", async () => {
    const b = banco({ invoices: [] });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const r = (await crmListInvoices.handler({ from: "2026-12-09", to: "2026-12-09" }, ctx(b))) as Record<string, any>;
    expect(r.notas).toEqual([]);
    expect(r.total_intervalo_cents).toBe(0);
    expect(r.qtd_intervalo).toBe(0);
    expect(r.next_cursor).toBeNull();
  });

  it("não lê nota de outra organização", async () => {
    const b = banco({ invoices: [nota({ id: "alheia", organization_id: OUTRA })] });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const r = (await crmListInvoices.handler({ from: "2026-12-09", to: "2026-12-09" }, ctx(b))) as Record<string, any>;
    expect(r.notas).toEqual([]);
    expect(r.total_intervalo_cents).toBe(0);
  });
});
