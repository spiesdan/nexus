/**
 * C1-D — A PÁGINA DE RELATÓRIOS USA O MESMO CONJUNTO NOS TRÊS BLOCOS.
 *
 * Roda a página de verdade (server component) com um Supabase dublado:
 * rascunho/cancelado não entram na consulta de itens de “Por produto / Curva
 * ABC”; o corte de 1.000 ids vale sobre os ids válidos; a contagem de itens
 * vai em fatias de 100 com `head: true`; e os totais reais chegam ao cliente.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Resposta = { data: unknown; error: null; count?: number | null };
type OpcoesDeSelect = { count?: string; head?: boolean };
type Filtro = { metodo: string; args: unknown[] };
type Consulta = {
  tabela: string;
  colunas: string;
  opcoes?: OpcoesDeSelect;
  filtros: Filtro[];
  ordem?: unknown[];
  limite?: number;
};

const estadoDoTeste = {
  pedidos: [] as Array<Record<string, unknown>>,
  totalReportaveis: 0,
  itensPorPedido: {} as Record<string, number>,
  itensData: [] as Array<Record<string, unknown>>,
  consultas: [] as Consulta[],
};

function responder(consulta: Consulta): Resposta {
  estadoDoTeste.consultas.push({
    ...consulta,
    filtros: consulta.filtros.map((f) => ({ ...f, args: [...f.args] })),
  });
  if (consulta.tabela === "commercial_orders") {
    if (consulta.opcoes?.head) {
      return { data: null, error: null, count: estadoDoTeste.totalReportaveis };
    }
    return { data: estadoDoTeste.pedidos, error: null };
  }
  if (consulta.tabela === "commercial_order_items") {
    const filtroIn = consulta.filtros.find((f) => f.metodo === "in" && f.args[0] === "order_id");
    const ids = (filtroIn?.args[1] as string[] | undefined) ?? [];
    if (consulta.opcoes?.head) {
      const total = ids.reduce((soma, id) => soma + (estadoDoTeste.itensPorPedido[id] ?? 0), 0);
      return { data: null, error: null, count: total };
    }
    return {
      data: estadoDoTeste.itensData.filter((i) => ids.includes(String(i.order_id))),
      error: null,
    };
  }
  return { data: null, error: null };
}

function criarConstrutor(tabela: string): Record<string, unknown> {
  const consulta: Consulta = { tabela, colunas: "", filtros: [] };
  const construtor = {
    select(colunas: string, opcoes?: OpcoesDeSelect) {
      consulta.colunas = colunas;
      consulta.opcoes = opcoes;
      return construtor;
    },
    eq(...args: unknown[]) {
      consulta.filtros.push({ metodo: "eq", args });
      return construtor;
    },
    gte(...args: unknown[]) {
      consulta.filtros.push({ metodo: "gte", args });
      return construtor;
    },
    not(...args: unknown[]) {
      consulta.filtros.push({ metodo: "not", args });
      return construtor;
    },
    in(...args: unknown[]) {
      const valores = Array.isArray(args[1]) ? [...(args[1] as string[])] : args[1];
      consulta.filtros.push({ metodo: "in", args: [args[0], valores] });
      return construtor;
    },
    order(...args: unknown[]) {
      consulta.ordem = args;
      return construtor;
    },
    limit(n: number) {
      consulta.limite = n;
      return construtor;
    },
    then(
      onfulfilled?: (valor: Resposta) => unknown,
      onrejected?: (motivo: unknown) => unknown,
    ) {
      return Promise.resolve()
        .then(() => responder(consulta))
        .then(onfulfilled, onrejected);
    },
  };
  return construtor;
}

vi.mock("next/navigation", () => ({ redirect: vi.fn() }));
vi.mock("@/lib/i18n/dicionario", () => ({ traduzir: (texto: string) => texto }));
vi.mock("@/lib/auth/server", () => ({
  requireAuth: vi.fn(async () => ({
    id: "usuario-1",
    idioma: "pt-BR",
    is_platform_admin: false,
  })),
  resolveActiveOrg: vi.fn(async () => ({ orgId: "org-1", role: "manager" })),
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: vi.fn(async () => ({
    from: (tabela: string) => criarConstrutor(tabela),
  })),
}));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: vi.fn(() => ({
    auth: {
      admin: {
        getUserById: vi.fn(async () => ({
          data: { user: { user_metadata: { full_name: "Vendedor Exemplo" } } },
        })),
      },
    },
  })),
}));

import RelatoriosPage from "@/app/app/relatorios/page";

const AGORA = "2026-12-18T12:00:00.000Z";
const CRIADO_EM = "2026-12-17T12:00:00.000Z";

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(AGORA));
  estadoDoTeste.consultas = [];
  estadoDoTeste.itensPorPedido = {};
});

afterEach(() => {
  vi.useRealTimers();
});

function montarCenario() {
  const pedidos: Array<Record<string, unknown>> = [
    {
      id: "ped-rascunho",
      total_cents: 999999,
      status: "rascunho",
      created_at: CRIADO_EM,
      vendedor_user_id: null,
      contact_id: null,
      cliente_nome: "Rascunho (exemplo)",
    },
    {
      id: "ped-cancelado",
      total_cents: 888888,
      status: "cancelado",
      created_at: CRIADO_EM,
      vendedor_user_id: null,
      contact_id: null,
      cliente_nome: "Cancelado (exemplo)",
    },
  ];
  for (let i = 1; i <= 1005; i++) {
    const id = `ped-v${String(i).padStart(4, "0")}`;
    pedidos.push({
      id,
      total_cents: 1000,
      status: i === 1 ? "aprovado" : i === 2 ? "entregue" : "faturado",
      created_at: CRIADO_EM,
      vendedor_user_id: "vendedor-1",
      contact_id: "contato-1",
      cliente_nome: "Cliente Exemplo Ltda",
    });
    estadoDoTeste.itensPorPedido[id] = 10;
  }
  estadoDoTeste.pedidos = pedidos;
  estadoDoTeste.totalReportaveis = 2500;
  estadoDoTeste.itensData = [
    {
      order_id: "ped-rascunho",
      produto_nome: "Produto Rascunho (exemplo)",
      quantidade: 1,
      subtotal_cents: 999999,
    },
    {
      order_id: "ped-cancelado",
      produto_nome: "Produto Cancelado (exemplo)",
      quantidade: 1,
      subtotal_cents: 888888,
    },
    {
      order_id: "ped-v0001",
      produto_nome: "Produto A (exemplo)",
      quantidade: 2,
      subtotal_cents: 2000,
    },
    {
      order_id: "ped-v1001",
      produto_nome: "Produto Além do Corte (exemplo)",
      quantidade: 1,
      subtotal_cents: 5000,
    },
  ];
}

type PropsDoCliente = {
  dias: number;
  porVendedor: Array<{ rotulo: string }>;
  abcClientes: Array<{ rotulo: string }>;
  abcProdutos: Array<{ rotulo: string; classe: string }>;
  recorteProdutos: {
    pedidosMostrados: number;
    totalPedidos: number | null;
    idsValidos: number;
    itensMostrados: number;
    totalItens: number | null;
  };
  textos: Record<string, string>;
};

describe("Relatórios — página com conjunto único e totais reais (C1-D)", () => {
  it("itens vêm só de pedidos que contam, cortam em 1.000 ids válidos e contam por fatias", async () => {
    montarCenario();
    const elemento = await RelatoriosPage({
      searchParams: Promise.resolve({ dias: "30" }),
    });
    const props = elemento.props as unknown as PropsDoCliente;

    // Produto de rascunho/cancelado e o pedido válido além do corte não entram.
    expect(props.abcProdutos.map((p) => p.rotulo)).toEqual(["Produto A (exemplo)"]);
    // Regra existente da curva: um único produto concentra 100% (acima de 95) → C.
    expect(props.abcProdutos[0]?.classe).toBe("C");
    // Vendedor/cliente continuam com o mesmo conjunto (só os válidos).
    expect(props.porVendedor).toEqual([
      expect.objectContaining({ rotulo: "Vendedor Exemplo", qtd: 1005 }),
    ]);
    expect(props.abcClientes.map((c) => c.rotulo)).toEqual(["Cliente Exemplo Ltda"]);

    expect(props.recorteProdutos).toEqual({
      pedidosMostrados: 1000,
      totalPedidos: 2500,
      idsValidos: 1005,
      itensMostrados: 1,
      totalItens: 10050,
    });
    expect(props.dias).toBe(30);

    const pedidos = estadoDoTeste.consultas.filter((c) => c.tabela === "commercial_orders");
    const buscaPedidos = pedidos.find((c) => !c.opcoes?.head);
    const totalPedidos = pedidos.find((c) => c.opcoes?.head === true);
    expect(buscaPedidos?.limite).toBe(5000);
    expect(buscaPedidos?.filtros).toContainEqual({
      metodo: "gte",
      args: ["created_at", "2026-11-18T12:00:00.000Z"],
    });
    expect(totalPedidos?.opcoes?.count).toBe("exact");
    expect(totalPedidos?.filtros).toContainEqual({
      metodo: "gte",
      args: ["created_at", "2026-11-18T12:00:00.000Z"],
    });
    expect(totalPedidos?.filtros).toContainEqual({
      metodo: "not",
      args: ["status", "in", "(rascunho,cancelado)"],
    });

    const consultasDeItens = estadoDoTeste.consultas.filter(
      (c) => c.tabela === "commercial_order_items",
    );
    const dadosDosItens = consultasDeItens.find((c) => !c.opcoes?.head);
    const idsDoDados = (dadosDosItens?.filtros.find((f) => f.metodo === "in")?.args[1] ??
      []) as string[];
    expect(dadosDosItens?.limite).toBe(10000);
    expect(idsDoDados).toHaveLength(1000);
    expect(idsDoDados[0]).toBe("ped-v0001");
    expect(idsDoDados[999]).toBe("ped-v1000");
    expect(idsDoDados).not.toContain("ped-rascunho");
    expect(idsDoDados).not.toContain("ped-cancelado");
    expect(idsDoDados).not.toContain("ped-v1001");

    const contagens = consultasDeItens.filter((c) => c.opcoes?.head === true);
    expect(contagens).toHaveLength(Math.ceil(1005 / 100));
    let totalDeIdsContados = 0;
    for (const contagem of contagens) {
      expect(contagem.opcoes?.count).toBe("exact");
      const idsDaFatia = (contagem.filtros.find((f) => f.metodo === "in")?.args[1] ??
        []) as string[];
      expect(idsDaFatia.length).toBeLessThanOrEqual(100);
      totalDeIdsContados += idsDaFatia.length;
      expect(idsDaFatia).not.toContain("ped-rascunho");
      expect(idsDaFatia).not.toContain("ped-cancelado");
    }
    expect(totalDeIdsContados).toBe(1005);
  });

  it("sem teto atuando, o recorte fica zerado e não inventa aviso", async () => {
    estadoDoTeste.pedidos = [
      {
        id: "ped-1",
        total_cents: 1000,
        status: "entregue",
        created_at: CRIADO_EM,
        vendedor_user_id: null,
        contact_id: null,
        cliente_nome: "Cliente Exemplo Ltda",
      },
    ];
    estadoDoTeste.totalReportaveis = 1;
    estadoDoTeste.itensPorPedido = { "ped-1": 1 };
    estadoDoTeste.itensData = [
      {
        order_id: "ped-1",
        produto_nome: "Produto A (exemplo)",
        quantidade: 1,
        subtotal_cents: 1000,
      },
    ];

    const elemento = await RelatoriosPage({
      searchParams: Promise.resolve({ dias: "999" }),
    });
    const props = elemento.props as unknown as PropsDoCliente;

    expect(props.dias).toBe(365);
    expect(props.recorteProdutos).toEqual({
      pedidosMostrados: 1,
      totalPedidos: 1,
      idsValidos: 1,
      itensMostrados: 1,
      totalItens: 1,
    });
  });
});
