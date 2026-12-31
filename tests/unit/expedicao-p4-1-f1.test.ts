/* eslint-disable @typescript-eslint/no-explicit-any -- banco fake em memória (teste) */
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  LIMITE_SELECAO_PEDIDOS,
  painelSeparacaoSchema,
  selecaoPedidosSchema,
} from "@/lib/expedicao-bff/contrato-p4-1";
import {
  CargaEstadoConflitoP4Error,
  CargaNaoEncontradaP4Error,
  carregarPainelSeparacao,
  carregarSelecaoDaCarga,
  executarAcaoSeparacao,
} from "@/lib/expedicao-bff/p4-1-cargas";
import {
  LimiteSelecaoExcedidoError,
  montarGatePublicacaoP4_1,
  montarPainelSeparacao,
  montarPendenciasSeparacao,
  montarSelecaoPedidos,
  montarSelecaoPorContagem,
} from "@/lib/expedicao-bff/p4-1-separacao";
import { LIMITE_PEDIDOS_POR_CARGA } from "@/lib/schemas/expedicao";

vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));

const ORG = "0a000000-0000-4000-8000-000000000001";
const OUTRA_ORG = "0b000000-0000-4000-8000-000000000002";
const CARGA = "11111111-1111-4111-8111-111111111111";
const USER = "e0000000-0000-4000-8000-0000000000a1";
const OA = "22222222-2222-4222-8222-222222222222";
const OB = "33333333-3333-4333-8333-333333333333";
const OC = "44444444-4444-4444-8444-444444444444";

type Tabela =
  | "shipments"
  | "shipment_orders"
  | "commercial_orders"
  | "expedicao_correspondencia";

function bancoFake(inicial: {
  shipments?: Array<Record<string, any>>;
  shipment_orders?: Array<Record<string, any>>;
  commercial_orders?: Array<Record<string, any>>;
  expedicao_correspondencia?: Array<Record<string, any>>;
}) {
  const tabelas: Record<Tabela, Array<Record<string, any>>> = {
    shipments: inicial.shipments ?? [],
    shipment_orders: inicial.shipment_orders ?? [],
    commercial_orders: inicial.commercial_orders ?? [],
    expedicao_correspondencia: inicial.expedicao_correspondencia ?? [],
  };

  const admin = {
    from(tabela: Tabela) {
      let op: "select" | "update" = "select";
      let payload: Record<string, any> | null = null;
      const filtros: Array<{ tipo: "eq" | "is" | "in"; col: string; val: any }> = [];

      const passa = (row: Record<string, any>): boolean =>
        filtros.every((f) => {
          const valor = row[f.col];
          if (f.tipo === "eq") return valor === f.val;
          if (f.tipo === "is") return f.val === null ? valor == null : valor === f.val;
          return Array.isArray(f.val) && f.val.includes(valor);
        });

      const executar = (): { data: any; error: null } => {
        const rows = tabelas[tabela];
        if (op === "update") {
          const alteradas: Array<Record<string, any>> = [];
          for (const row of rows) {
            if (passa(row)) {
              Object.assign(row, payload);
              alteradas.push({ id: row.id });
            }
          }
          return { data: alteradas, error: null };
        }
        return { data: rows.filter(passa).map((r) => ({ ...r })), error: null };
      };

      const builder: any = {
        select: () => builder,
        update: (p: Record<string, any>) => {
          op = "update";
          payload = p;
          return builder;
        },
        eq: (col: string, val: any) => {
          filtros.push({ tipo: "eq", col, val });
          return builder;
        },
        is: (col: string, val: any) => {
          filtros.push({ tipo: "is", col, val });
          return builder;
        },
        in: (col: string, val: any) => {
          filtros.push({ tipo: "in", col, val });
          return builder;
        },
        order: () => builder,
        maybeSingle: () => {
          const r = executar();
          return Promise.resolve({ data: Array.isArray(r.data) ? (r.data[0] ?? null) : r.data, error: null });
        },
        then: (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) =>
          Promise.resolve(executar()).then(res, rej),
      };
      return builder;
    },
  };

  return { admin: admin as any, tabelas };
}

function baseBanco() {
  return {
    shipments: [
      { id: CARGA, organization_id: ORG, numero: 12, status: "montando" },
      { id: "99999999-9999-4999-8999-999999999999", organization_id: OUTRA_ORG, numero: 99, status: "montando" },
    ],
    shipment_orders: [
      {
        id: "aaaa1111-1111-4111-8111-111111111111",
        organization_id: ORG,
        shipment_id: CARGA,
        order_id: OA,
        sequencia: 1,
        status: "na_carga",
        separado_em: null,
        reconferir_em: null,
        reconferir_motivo: null,
      },
      {
        id: "bbbb1111-1111-4111-8111-111111111111",
        organization_id: ORG,
        shipment_id: CARGA,
        order_id: OB,
        sequencia: 2,
        status: "na_carga",
        separado_em: "2026-12-31T10:00:00.000Z",
        reconferir_em: "2026-12-31T11:00:00.000Z",
        reconferir_motivo: "Pedido mudou no Mercos depois de entrar na carga.",
      },
    ],
    commercial_orders: [
      { id: OA, organization_id: ORG, numero: 1, total_cents: 1000 },
      { id: OB, organization_id: ORG, numero: 42, total_cents: 2500 },
      { id: OC, organization_id: ORG, numero: 300, total_cents: null },
    ],
  };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("P4.1 F1 — seleção explícita e limite 200 (AD-P4.1-02)", () => {
  it("o limite do contrato e o do domínio de montagem são o mesmo (200)", () => {
    expect(LIMITE_SELECAO_PEDIDOS).toBe(200);
    expect(LIMITE_SELECAO_PEDIDOS).toBe(LIMITE_PEDIDOS_POR_CARGA);
  });

  it("deduplica IDs e aceita 0 e 200; 201 estoura o teto", () => {
    expect(montarSelecaoPedidos([])).toEqual({ selecionados: 0, limite: 200 });
    expect(montarSelecaoPedidos(["a", "a", "b"])).toEqual({ selecionados: 2, limite: 200 });
    expect(montarSelecaoPorContagem(200)).toEqual({ selecionados: 200, limite: 200 });
    expect(() => montarSelecaoPorContagem(201)).toThrow(LimiteSelecaoExcedidoError);
    expect(() => montarSelecaoPorContagem(-1)).toThrow(RangeError);
    expect(selecaoPedidosSchema.safeParse({ selecionados: 201, limite: 200 }).success).toBe(false);
  });
});

describe("P4.1 F1 — painel de separação e gate (AD-P4.1-03)", () => {
  it("status, contagens, reconferência e total vêm do servidor", () => {
    const painel = montarPainelSeparacao([
      {
        order_id: OA,
        numero: "PED-0001",
        separado_em: null,
        reconferir_em: null,
        reconferir_motivo: null,
        total_cents: 1000,
      },
      {
        order_id: OB,
        numero: "PED-0042",
        separado_em: "2026-12-31T10:00:00.000Z",
        reconferir_em: "2026-12-31T11:00:00.000Z",
        reconferir_motivo: "Pedido mudou no Mercos.",
        total_cents: 2500,
      },
    ]);
    expect(painelSeparacaoSchema.parse(painel)).toEqual(painel);
    expect(painel.total).toBe(2);
    expect(painel.conferidos).toBe(1);
    expect(painel.a_separar).toBe(1);
    expect(painel.itens[0]).toMatchObject({ status: "a_separar", reconferir: false, motivo: null });
    expect(painel.itens[1]).toMatchObject({
      status: "separado",
      reconferir: true,
      motivo: "Pedido mudou no Mercos.",
      total_cents: 2500,
    });
  });

  it("gate lista uma pendência de separação por pedido a separar e nunca checagem Google", () => {
    const painel = montarPainelSeparacao([
      {
        order_id: OA,
        numero: "PED-0001",
        separado_em: null,
        reconferir_em: null,
        reconferir_motivo: null,
        total_cents: 1000,
      },
      {
        order_id: OB,
        numero: "PED-0042",
        separado_em: "2026-12-31T10:00:00.000Z",
        reconferir_em: null,
        reconferir_motivo: null,
        total_cents: 2500,
      },
    ]);
    const pendencias = montarPendenciasSeparacao(painel);
    expect(pendencias).toHaveLength(1);
    expect(pendencias[0]).toMatchObject({ regra: "separacao", recurso: OA });
    const gate = montarGatePublicacaoP4_1({
      painel,
      selecao: { selecionados: 2, limite: 200 },
    });
    expect(gate.liberado).toBe(false);
    expect(gate.pendencias.map((p) => p.regra)).toEqual(["separacao"]);
    expect(JSON.stringify(gate)).not.toMatch(/google/i);

    const tudoConferido = montarPainelSeparacao([
      {
        order_id: OA,
        numero: "PED-0001",
        separado_em: "2026-12-31T10:00:00.000Z",
        reconferir_em: null,
        reconferir_motivo: null,
        total_cents: 1000,
      },
    ]);
    expect(
      montarGatePublicacaoP4_1({
        painel: tudoConferido,
        selecao: { selecionados: 1, limite: 200 },
      }),
    ).toEqual({ liberado: true, pendencias: [] });
  });
});

describe("P4.1 F1 — serviço de carga com banco fake", () => {
  it("lê painel da própria org com número formatado e contagens", async () => {
    const { admin } = bancoFake(baseBanco());
    const { carga, painel } = await carregarPainelSeparacao({
      organizationId: ORG,
      cargaId: CARGA,
      admin,
    });
    expect(carga).toEqual({ id: CARGA, numero: 12, status: "montando" });
    expect(painel.total).toBe(2);
    expect(painel.itens.map((i) => i.numero)).toEqual(["PED-0001", "PED-0042"]);
    expect(painel.itens.map((i) => i.status)).toEqual(["a_separar", "separado"]);
    expect(painel.itens[1]).toMatchObject({ reconferir: true, motivo: expect.any(String) });
  });

  it("carga de outra org/inexistente/id inválido → não encontrada uniforme", async () => {
    const { admin } = bancoFake(baseBanco());
    await expect(
      carregarPainelSeparacao({
        organizationId: ORG,
        cargaId: "99999999-9999-4999-8999-999999999999",
        admin,
      }),
    ).rejects.toBeInstanceOf(CargaNaoEncontradaP4Error);
    await expect(
      carregarPainelSeparacao({ organizationId: ORG, cargaId: "nao-e-uuid", admin }),
    ).rejects.toBeInstanceOf(CargaNaoEncontradaP4Error);
  });

  it("seleção devolve { selecionados, limite: 200 } calculado do banco", async () => {
    const { admin } = bancoFake(baseBanco());
    const { selecao } = await carregarSelecaoDaCarga({
      organizationId: ORG,
      cargaId: CARGA,
      admin,
    });
    expect(selecao).toEqual({ selecionados: 2, limite: 200 });
  });

  it("separar marca só o pedido pendente, audita e relê o painel; repetir é idempotente", async () => {
    const { admin, tabelas } = bancoFake(baseBanco());
    const audit = vi.mocked((await import("@/lib/audit")).audit);
    const r1 = await executarAcaoSeparacao({
      organizationId: ORG,
      usuarioId: USER,
      cargaId: CARGA,
      acao: "separar",
      orderId: OA,
      requestId: "req-1",
      rota: `/api/v1/expedicao-bff/cargas/${CARGA}/separacao`,
      admin,
    });
    expect(r1.afetados).toBe(1);
    expect(r1.painel.conferidos).toBe(2);
    expect(r1.painel.a_separar).toBe(0);
    expect(tabelas.shipment_orders[0]).toMatchObject({ separado_por: USER });
    expect(tabelas.shipment_orders[0]!.separado_em).toEqual(expect.any(String));
    expect(audit).toHaveBeenCalledTimes(1);
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "shipment_order.separado",
        organizationId: ORG,
        actorUserId: USER,
        resourceType: "shipment_orders",
        resourceId: "aaaa1111-1111-4111-8111-111111111111",
      }),
    );

    const r2 = await executarAcaoSeparacao({
      organizationId: ORG,
      usuarioId: USER,
      cargaId: CARGA,
      acao: "separar",
      orderId: OA,
      requestId: "req-2",
      rota: "/x",
      admin,
    });
    expect(r2.afetados).toBe(0);
    expect(audit).toHaveBeenCalledTimes(1);
  });

  it("separar fora de montando → conflito de estado sem escrita", async () => {
    const dados = baseBanco();
    dados.shipments[0]!.status = "em_rota";
    const { admin, tabelas } = bancoFake(dados);
    await expect(
      executarAcaoSeparacao({
        organizationId: ORG,
        usuarioId: USER,
        cargaId: CARGA,
        acao: "separar",
        orderId: OA,
        requestId: "req-3",
        rota: "/x",
        admin,
      }),
    ).rejects.toBeInstanceOf(CargaEstadoConflitoP4Error);
    expect(tabelas.shipment_orders[0]!.separado_em).toBeNull();
  });

  it("pedido que não está na carga → não encontrado uniforme", async () => {
    const { admin } = bancoFake(baseBanco());
    await expect(
      executarAcaoSeparacao({
        organizationId: ORG,
        usuarioId: USER,
        cargaId: CARGA,
        acao: "separar",
        orderId: OC,
        requestId: "req-4",
        rota: "/x",
        admin,
      }),
    ).rejects.toBeInstanceOf(CargaNaoEncontradaP4Error);
  });

  it("separar_todos marca pendentes numa ação, audita lote e segunda chamada não altera", async () => {
    const dados = baseBanco();
    dados.shipment_orders.push({
      id: "cccc1111-1111-4111-8111-111111111111",
      organization_id: ORG,
      shipment_id: CARGA,
      order_id: OC,
      sequencia: 3,
      status: "na_carga",
      separado_em: null,
      reconferir_em: null,
      reconferir_motivo: null,
    });
    const { admin, tabelas } = bancoFake(dados);
    const audit = vi.mocked((await import("@/lib/audit")).audit);
    const r1 = await executarAcaoSeparacao({
      organizationId: ORG,
      usuarioId: USER,
      cargaId: CARGA,
      acao: "separar_todos",
      requestId: "req-5",
      rota: "/sep",
      admin,
    });
    expect(r1.afetados).toBe(2);
    expect(r1.painel.conferidos).toBe(3);
    for (const item of tabelas.shipment_orders) expect(item.separado_em).toEqual(expect.any(String));
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "shipment.separacao_lote",
        resourceType: "shipments",
        resourceId: CARGA,
        metadata: expect.objectContaining({ marcados: 2, total: 3, ja_separados: 1 }),
      }),
    );
    const carimbos = tabelas.shipment_orders.map((i) => i.separado_em);

    const r2 = await executarAcaoSeparacao({
      organizationId: ORG,
      usuarioId: USER,
      cargaId: CARGA,
      acao: "separar_todos",
      requestId: "req-6",
      rota: "/sep",
      admin,
    });
    expect(r2.afetados).toBe(0);
    expect(tabelas.shipment_orders.map((i) => i.separado_em)).toEqual(carimbos);
    expect(audit).toHaveBeenLastCalledWith(
      expect.objectContaining({
        action: "shipment.separacao_lote",
        metadata: expect.objectContaining({ marcados: 0 }),
      }),
    );
  });

  it("reconferir limpa o aviso do Mercos, audita e repetir é no-op", async () => {
    const { admin, tabelas } = bancoFake(baseBanco());
    const audit = vi.mocked((await import("@/lib/audit")).audit);
    const r1 = await executarAcaoSeparacao({
      organizationId: ORG,
      usuarioId: USER,
      cargaId: CARGA,
      acao: "reconferir",
      orderId: OB,
      requestId: "req-7",
      rota: "/sep",
      admin,
    });
    expect(r1.afetados).toBe(1);
    expect(r1.painel.itens[1]!.reconferir).toBe(false);
    expect(r1.painel.itens[1]!.motivo).toBeNull();
    expect(tabelas.shipment_orders[1]).toMatchObject({ reconferir_em: null, reconferir_motivo: null });
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "shipment_order.reconferido",
        resourceType: "shipment_orders",
        resourceId: "bbbb1111-1111-4111-8111-111111111111",
      }),
    );
    const r2 = await executarAcaoSeparacao({
      organizationId: ORG,
      usuarioId: USER,
      cargaId: CARGA,
      acao: "reconferir",
      orderId: OB,
      requestId: "req-8",
      rota: "/sep",
      admin,
    });
    expect(r2.afetados).toBe(0);
    expect(audit).toHaveBeenCalledTimes(1);
  });
});
