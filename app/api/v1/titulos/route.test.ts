/**
 * GET /api/v1/titulos — lista + meta aditivo (KPIs no servidor, totais reais e
 * corte >2.000).
 *
 * O que não pode mudar: `data: Titulo[]`, a busca por número (exato) ou nome
 * (ilike), a situação inválida em 422 antes de consultar, e a ordem por
 * emissão. O que este arquivo acrescenta: `meta.kpis` sobre TODOS os pedidos
 * elegíveis da org (até 2.000 na varredura estável por id), `total_pedidos_org`,
 * `kpis_incompletos`, `total_pedidos`/`pedidos_carregados`/`truncado` da lista
 * e leitura de baixas por fatias de 100 (`porFatias`).
 */
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { requireRole } from "@/lib/auth/require-role";
import { createClient } from "@/lib/supabase/server";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/logger", () => ({
  logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() },
}));

const ORG_ID = "22222222-2222-4222-8222-222222222222";

interface Pedido {
  id: string;
  organization_id: string;
  numero: number;
  cliente_nome: string;
  total_cents: number;
  condicao_pagamento: string | null;
  created_at: string;
  status: string;
}

interface Baixa {
  organization_id: string;
  order_id: string;
  parcela_n: number;
  baixado_em: string;
}

interface Consulta {
  tabela: string;
  colunas?: string;
  opts?: Record<string, unknown>;
  eqs: [string, unknown][];
  ins: [string, unknown[]][];
  ilikes: [string, string][];
  ordens: [string, { ascending?: boolean } | undefined][];
  limite?: number;
  range?: [number, number];
  ordemDaExecucao: number;
  falhar?: boolean;
}

interface Dados {
  pedidos: Pedido[];
  baixas?: Baixa[];
  falhar?: (c: Consulta) => boolean;
}

function likeParaRegex(padrao: string): RegExp {
  let corpo = "";
  for (const ch of padrao) {
    if (ch === "%") corpo += ".*";
    else if (ch === "_") corpo += ".";
    else corpo += ch.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }
  return new RegExp(`^${corpo}$`, "i");
}

function erroSimulado(c: Consulta): boolean {
  return c.tabela === "commercial_titulo_baixas";
}

function criarBanco(dados: Dados) {
  const consultas: Consulta[] = [];

  const executar = (c: Consulta) => {
    if (c.falhar ?? false) {
      return { data: null, count: null, error: { message: "falha simulada" } };
    }
    const fonte = c.tabela === "commercial_orders" ? dados.pedidos : (dados.baixas ?? []);
    let linhas = fonte.filter((l) => {
      const reg = l as unknown as Record<string, unknown>;
      if (!c.eqs.every(([col, val]) => reg[col] === val)) return false;
      if (!c.ins.every(([col, vals]) => vals.includes(reg[col]))) return false;
      if (
        !c.ilikes.every(([col, pat]) => {
          const v = reg[col];
          return typeof v === "string" && likeParaRegex(pat).test(v);
        })
      ) {
        return false;
      }
      return true;
    });
    if (c.opts?.head === true) {
      return { data: null, count: linhas.length, error: null };
    }
    linhas = [...linhas].sort((a, b) => {
      for (const [col, opts] of c.ordens) {
        const va = (a as unknown as Record<string, unknown>)[col];
        const vb = (b as unknown as Record<string, unknown>)[col];
        let cmp: number;
        if (typeof va === "number" && typeof vb === "number") cmp = va - vb;
        else cmp = String(va ?? "").localeCompare(String(vb ?? ""), "pt-BR");
        if (cmp !== 0) return opts?.ascending === false ? -cmp : cmp;
      }
      return 0;
    });
    if (c.range) {
      const [de, ate] = c.range;
      linhas = linhas.slice(de, ate + 1);
    } else if (c.limite !== undefined) {
      linhas = linhas.slice(0, c.limite);
    }
    return { data: linhas, count: null, error: null };
  };

  const from = vi.fn((tabela: string) => {
    const c: Consulta = {
      tabela,
      eqs: [],
      ins: [],
      ilikes: [],
      ordens: [],
      ordemDaExecucao: 0,
    };
    const q: Record<string, unknown> = {};
    q.select = (colunas?: string, opts?: Record<string, unknown>) => {
      c.colunas = colunas;
      c.opts = opts;
      return q;
    };
    q.eq = (col: string, val: unknown) => {
      c.eqs.push([col, val]);
      return q;
    };
    q.in = (col: string, vals: unknown[]) => {
      c.ins.push([col, vals]);
      return q;
    };
    q.ilike = (col: string, pat: string) => {
      c.ilikes.push([col, pat]);
      return q;
    };
    q.order = (col: string, opts?: { ascending?: boolean }) => {
      c.ordens.push([col, opts]);
      return q;
    };
    q.limit = (n: number) => {
      c.limite = n;
      return q;
    };
    q.range = (de: number, ate: number) => {
      c.range = [de, ate];
      return q;
    };
    q.then = (onOk: unknown, onErr: unknown) => {
      c.ordemDaExecucao = consultas.length;
      c.falhar = dados.falhar?.(c) ?? false;
      consultas.push(c);
      return Promise.resolve(executar(c)).then(onOk as never, onErr as never);
    };
    return q;
  });

  vi.mocked(createClient).mockResolvedValue({ from } as never);
  return { consultas, from };
}

function pedidoBase(over: Partial<Pedido> & { id: string; numero: number }): Pedido {
  return {
    organization_id: ORG_ID,
    cliente_nome: `Cliente ${over.numero}`,
    total_cents: 10000,
    condicao_pagamento: null,
    created_at: "2099-01-10T12:00:00.000Z",
    status: "faturado",
    ...over,
  };
}

function dadosBase() {
  const pedidos: Pedido[] = [
    pedidoBase({
      id: "p-1",
      numero: 101,
      cliente_nome: "Ana",
      total_cents: 10000,
      created_at: "2020-01-10T12:00:00.000Z",
      status: "faturado",
    }),
    pedidoBase({
      id: "p-2",
      numero: 102,
      cliente_nome: "Bruno",
      total_cents: 20000,
      created_at: "2099-01-10T12:00:00.000Z",
      status: "expedido",
    }),
    pedidoBase({
      id: "p-3",
      numero: 103,
      cliente_nome: "Carla",
      total_cents: 10001,
      condicao_pagamento: "30/60",
      created_at: "2026-01-01T12:00:00.000Z",
      status: "entregue",
    }),
  ];
  const baixas: Baixa[] = [
    {
      organization_id: ORG_ID,
      order_id: "p-3",
      parcela_n: 1,
      baixado_em: "2026-12-18T12:00:00.000Z",
    },
  ];
  return { pedidos, baixas };
}

function request(query = ""): NextRequest {
  return new NextRequest(`http://localhost/api/v1/titulos${query}`);
}

interface Corpo {
  data: Array<{
    order_id: string;
    parcela: number;
    baixado_em: string | null;
    situacao: string;
    valor_cents: number;
  }>;
  meta: {
    total_pedidos: number;
    pedidos_carregados: number;
    truncado: boolean;
    total_pedidos_org: number;
    kpis_incompletos: boolean;
    kpis: { vencido_cents: number; a_vencer_cents: number; recebido_cents: number };
    kpis_escopo: string;
  };
}

async function chamar(query = ""): Promise<Corpo> {
  const { GET } = await import("./route");
  const res = await GET(request(query));
  expect(res.status).toBe(200);
  return (await res.json()) as Corpo;
}

const KPIS_BASE = { vencido_cents: 10000, a_vencer_cents: 25001, recebido_cents: 5000 };

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(requireRole).mockResolvedValue({
    ok: true,
    user: { id: "u1" },
    org: { orgId: ORG_ID },
  } as never);
});

describe("GET /api/v1/titulos — contrato atual preservado", () => {
  it("termo só com dígitos é número de pedido, exato", async () => {
    const banco = criarBanco({ pedidos: [] });
    const corpo = await chamar("?busca=1237");
    expect(corpo.data).toEqual([]);
    expect(
      banco.consultas.some((c) =>
        c.eqs.some(([col, val]) => col === "numero" && val === 1237),
      ),
    ).toBe(true);
    expect(banco.consultas.every((c) => c.ilikes.length === 0)).toBe(true);
  });

  it("termo com letra casa o cliente, sem quebrar com vírgula", async () => {
    const banco = criarBanco({ pedidos: [] });
    await chamar("?busca=Silva,");
    expect(
      banco.consultas.some((c) =>
        c.ilikes.some(([col, pat]) => col === "cliente_nome" && pat === "%Silva,%"),
      ),
    ).toBe(true);
    expect(
      banco.consultas.some((c) => c.eqs.some(([col]) => col === "numero")),
    ).toBe(false);
  });

  it("sem busca a lista é a de sempre: org, status e ordem intactos", async () => {
    const banco = criarBanco({ pedidos: [] });
    await chamar();
    const pag = banco.consultas.find(
      (c) =>
        c.tabela === "commercial_orders" &&
        c.colunas?.includes("cliente_nome") === true &&
        c.limite === 2000,
    );
    expect(pag).toBeDefined();
    expect(pag!.eqs).toContainEqual(["organization_id", ORG_ID]);
    expect(pag!.ins).toContainEqual([
      "status",
      expect.arrayContaining(["faturado", "expedido", "entregue"]),
    ]);
    expect(pag!.ordens).toContainEqual(["created_at", { ascending: false }]);
    expect(pag!.ilikes).toHaveLength(0);
  });

  it("situação inválida continua sendo 422 antes de qualquer consulta", async () => {
    const banco = criarBanco({ pedidos: [] });
    const { GET } = await import("./route");
    const response = await GET(request("?situacao=pago"));
    expect(response.status).toBe(422);
    expect(banco.from).not.toHaveBeenCalled();
  });
});

describe("GET /api/v1/titulos — meta, KPIs e fórmulas", () => {
  it("devolve data e meta com os três KPIs (à vista vencido/a vencer + parcelado com baixa)", async () => {
    const banco = criarBanco(dadosBase());
    const corpo = await chamar();
    expect(corpo.data).toHaveLength(4);
    expect(corpo.meta).toEqual({
      total_pedidos: 3,
      pedidos_carregados: 3,
      truncado: false,
      total_pedidos_org: 3,
      kpis_incompletos: false,
      kpis: KPIS_BASE,
      kpis_escopo: "todos",
    });
    // A baixa de p-3/1 aparece na linha; a parcela 2 não tem baixa.
    expect(corpo.data.find((t) => t.order_id === "p-3" && t.parcela === 1)?.baixado_em).toBe(
      "2026-12-18T12:00:00.000Z",
    );
    expect(corpo.data.find((t) => t.order_id === "p-3" && t.parcela === 2)?.baixado_em).toBeNull();
    // p-1 vencido (2020), p-2 a vencer (2099).
    expect(corpo.data.find((t) => t.order_id === "p-1")?.situacao).toBe("vencido");
    expect(corpo.data.find((t) => t.order_id === "p-2")?.situacao).toBe("a_vencer");
    // Dois counts exactos: lista (com busca) e base org (sem busca/situação).
    const counts = banco.consultas.filter(
      (c) =>
        c.tabela === "commercial_orders" &&
        c.opts?.count === "exact" &&
        c.opts?.head === true,
    );
    expect(counts).toHaveLength(2);
    expect(counts.every((c) => c.eqs.some(([col, v]) => col === "organization_id" && v === ORG_ID))).toBe(true);
    expect(counts.every((c) => c.ins.some(([col]) => col === "status"))).toBe(true);
    expect(counts.some((c) => c.eqs.some(([col]) => col === "numero") || c.ilikes.length > 0)).toBe(false);
  });

  it("KPIs ignoram busca e situação; totais da lista seguem a busca atual", async () => {
    criarBanco(dadosBase());

    const soVencido = await chamar("?situacao=vencido");
    expect(soVencido.data.map((t) => t.order_id)).toEqual(["p-1"]);
    expect(soVencido.meta.kpis).toEqual(KPIS_BASE);
    expect(soVencido.meta.total_pedidos).toBe(3);

    const soAVencer = await chamar("?situacao=a_vencer");
    expect(soAVencer.meta.kpis).toEqual(KPIS_BASE);

    const buscaAna = await chamar("?busca=Ana");
    expect(buscaAna.data.map((t) => t.order_id)).toEqual(["p-1"]);
    expect(buscaAna.meta.kpis).toEqual(KPIS_BASE);
    expect(buscaAna.meta.total_pedidos).toBe(1);
    expect(buscaAna.meta.pedidos_carregados).toBe(1);
    expect(buscaAna.meta.truncado).toBe(false);
    expect(buscaAna.meta.total_pedidos_org).toBe(3);

    const buscaNumero = await chamar("?busca=102");
    expect(buscaNumero.data.map((t) => t.order_id)).toEqual(["p-2"]);
    expect(buscaNumero.meta.total_pedidos).toBe(1);

    const vazia = await chamar("?busca=naoexiste");
    expect(vazia.data).toEqual([]);
    expect(vazia.meta.total_pedidos).toBe(0);
    expect(vazia.meta.pedidos_carregados).toBe(0);
    expect(vazia.meta.kpis).toEqual(KPIS_BASE);
  });

  it("base de 2.500: lista trunca em 2.000, total org real e kpis_incompletos true sobre os primeiros 2.000 ids", async () => {
    const pedidos = Array.from({ length: 2500 }, (_, i) =>
      pedidoBase({
        id: `p-${String(i).padStart(4, "0")}`,
        numero: 1000 + i,
        total_cents: 100,
      }),
    );
    const banco = criarBanco({ pedidos });
    const corpo = await chamar();
    expect(corpo.meta).toEqual({
      total_pedidos: 2500,
      pedidos_carregados: 2000,
      truncado: true,
      total_pedidos_org: 2500,
      kpis_incompletos: true,
      kpis: { vencido_cents: 0, a_vencer_cents: 2000 * 100, recebido_cents: 0 },
      kpis_escopo: "todos",
    });
    const varredura = banco.consultas.filter(
      (c) =>
        c.tabela === "commercial_orders" &&
        c.range !== undefined &&
        c.ordens.some(([col, o]) => col === "id" && o?.ascending === true),
    );
    expect(varredura.map((c) => c.range)).toEqual([
      [0, 999],
      [1000, 1999],
    ]);
  });

  it("base exatamente 2.000: kpis_incompletos false e lista não truncada", async () => {
    const pedidos = Array.from({ length: 2000 }, (_, i) =>
      pedidoBase({
        id: `p-${String(i).padStart(4, "0")}`,
        numero: 2000 + i,
        total_cents: 100,
      }),
    );
    criarBanco({ pedidos });
    const corpo = await chamar();
    expect(corpo.meta.total_pedidos).toBe(2000);
    expect(corpo.meta.pedidos_carregados).toBe(2000);
    expect(corpo.meta.truncado).toBe(false);
    expect(corpo.meta.total_pedidos_org).toBe(2000);
    expect(corpo.meta.kpis_incompletos).toBe(false);
    expect(corpo.meta.kpis.a_vencer_cents).toBe(200000);
  });

  it("mais de 100 ids: baixas são lidas em fatias de 100 (porFatias), sem .in gigante", async () => {
    const pedidos = Array.from({ length: 150 }, (_, i) =>
      pedidoBase({
        id: `p-${String(i).padStart(4, "0")}`,
        numero: 3000 + i,
        total_cents: 100,
      }),
    );
    const baixas: Baixa[] = [
      {
        organization_id: ORG_ID,
        order_id: "p-0101",
        parcela_n: 1,
        baixado_em: "2026-12-18T12:00:00.000Z",
      },
    ];
    const banco = criarBanco({ pedidos, baixas });
    const corpo = await chamar();
    expect(corpo.meta.kpis).toEqual({
      vencido_cents: 0,
      a_vencer_cents: 149 * 100,
      recebido_cents: 100,
    });
    expect(corpo.data.find((t) => t.order_id === "p-0101")?.baixado_em).toBe(
      "2026-12-18T12:00:00.000Z",
    );
    const consultasBaixas = banco.consultas.filter(
      (c) => c.tabela === "commercial_titulo_baixas",
    );
    expect(consultasBaixas).toHaveLength(2);
    const tamanhos = consultasBaixas.map((c) => {
      const inOrder = c.ins.find(([col]) => col === "order_id");
      expect(inOrder).toBeDefined();
      return inOrder![1].length;
    });
    expect(tamanhos.sort((a, b) => a - b)).toEqual([50, 100]);
    expect(
      consultasBaixas.every((c) =>
        c.eqs.some(([col, v]) => col === "organization_id" && v === ORG_ID),
      ),
    ).toBe(true);
  });

  it("erro em leitura de baixa → 500 internal_error, sem KPI parcial", async () => {
    criarBanco({
      pedidos: dadosBase().pedidos,
      baixas: dadosBase().baixas,
      falhar: erroSimulado,
    });
    const { GET } = await import("./route");
    const res = await GET(request());
    expect(res.status).toBe(500);
    const corpo = (await res.json()) as {
      error?: { code: string };
      data?: unknown;
      meta?: unknown;
    };
    expect(corpo.error?.code).toBe("internal_error");
    expect(corpo.data).toBeUndefined();
    expect(corpo.meta).toBeUndefined();
  });
});
