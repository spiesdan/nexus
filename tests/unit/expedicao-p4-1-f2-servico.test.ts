/* eslint-disable @typescript-eslint/no-explicit-any -- banco fake em memória (teste) */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { auditMock, renderRomaneioMock, renderFechamentoMock } = vi.hoisted(() => ({
  auditMock: vi.fn(async (_entry: any) => undefined),
  renderRomaneioMock: vi.fn(async (..._args: any[]) => Buffer.from("%PDF-1.4 romaneio")),
  renderFechamentoMock: vi.fn(async (..._args: any[]) => Buffer.from("%PDF-1.4 fechamento")),
}));
vi.mock("@/lib/audit", () => ({ audit: auditMock }));
vi.mock("@/lib/comercial/romaneio-pdf", () => ({ renderRomaneioPdf: renderRomaneioMock }));
vi.mock("@/lib/comercial/fechamento-pdf", () => ({ renderFechamentoPdf: renderFechamentoMock }));

import { limparCachesP4 } from "@/lib/expedicao-bff/p4-1-google";
import {
  buscarNotaParaDocumentoFiscalP4,
  carregarPedidoComercialFiscalP4,
} from "@/lib/expedicao-bff/p4-1-f2-pedido";
import {
  carregarAvisoWhatsappP4,
  carregarEnderecosCargaP4,
  carregarPublicacaoCargaP4,
  carregarTimelineCargaP4,
  conciliarCargaP4,
  gerarFechamentoPdfP4,
  gerarRomaneioPdfP4,
  gravarFechamentoCargaP4,
  publicarCargaP4,
  servirMapaCargaP4,
} from "@/lib/expedicao-bff/p4-1-f2-carga";
import {
  CargaEstadoConflitoP4Error,
  CargaIndisponivelP4Error,
  CargaNaoEncontradaP4Error,
} from "@/lib/expedicao-bff/p4-1-cargas";
import {
  GatePublicacaoP4Error,
  PedidoNaoEncontradoP4Error,
  ValidacaoP4Error,
} from "@/lib/expedicao-bff/p4-1-erros";

const ORG = "0a000000-0000-4000-8000-000000000001";
const OUTRA_ORG = "0b000000-0000-4000-8000-000000000002";
const CARGA = "11111111-1111-4111-8111-111111111111";
const CARGA_OUTRA = "99999999-9999-4999-8999-999999999999";
const USER = "e0000000-0000-4000-8000-0000000000a1";
const OA = "22222222-2222-4222-8222-222222222222";
const OB = "33333333-3333-4333-8333-333333333333";
const ITEM_A = "aaaa1111-1111-4111-8111-111111111111";
const ITEM_B = "bbbb1111-1111-4111-8111-111111111111";
const DEST = "dddd1111-1111-4111-8111-111111111111";

const LINHAS_ZERO = {
  dinheiro_em_especie_contado_cents: 0,
  comprovantes_de_pix_cents: 0,
  canhotos_de_cartao_cents: 0,
  cheques_recebidos_cents: 0,
  boletos_entregues_assinados_cents: 0,
  vale_ao_motorista_cents: 0,
  combustivel_pedagio_cents: 0,
  outras_despesas_autorizadas_viagem_cents: 0,
};

interface TabelasFake {
  shipments: Array<Record<string, any>>;
  shipment_orders: Array<Record<string, any>>;
  commercial_orders: Array<Record<string, any>>;
  shipment_notices: Array<Record<string, any>>;
  shipment_destinations: Array<Record<string, any>>;
  shipment_proofs: Array<Record<string, any>>;
  shipment_closings: Array<Record<string, any>>;
  api_audit_log: Array<Record<string, any>>;
  event_log: Array<Record<string, any>>;
  commercial_order_items: Array<Record<string, any>>;
  invoices: Array<Record<string, any>>;
  invoice_orders: Array<Record<string, any>>;
  financial_receivables: Array<Record<string, any>>;
  financial_payments: Array<Record<string, any>>;
  organizations: Array<Record<string, any>>;
  contacts: Array<Record<string, any>>;
  catalog_products: Array<Record<string, any>>;
  expedicao_correspondencia: Array<Record<string, any>>;
  [tabela: string]: Array<Record<string, any>>;
}

function bancoFake(inicial: TabelasFake) {
  const tabelas = {} as TabelasFake;
  const erros: Record<string, string> = {};
  const updatesVazios = new Set<string>();
  for (const [k, v] of Object.entries(inicial)) tabelas[k] = v.map((r) => ({ ...r }));
  let seq = 0;

  function from(tabela: string) {
    let op: "select" | "update" | "upsert" = "select";
    let payload: Record<string, any> | null = null;
    const filtros: Array<{ tipo: "eq" | "in" | "is"; col: string; val: any }> = [];
    const ordenacoes: Array<{ col: string; asc: boolean }> = [];
    let limite: number | null = null;

    const passa = (row: Record<string, any>): boolean =>
      filtros.every((f) => {
        const valor = row[f.col];
        if (f.tipo === "eq") return valor === f.val;
        if (f.tipo === "is") return f.val === null ? valor == null : valor === f.val;
        return Array.isArray(f.val) && f.val.includes(valor);
      });

    const executar = (): { data: any; error: { message: string } | null } => {
      const rows = tabelas[tabela] ?? (tabelas[tabela] = []);
      if (op === "update" && erros[tabela]) {
        return { data: null, error: { message: erros[tabela] } };
      }
      if (op === "update" && updatesVazios.has(tabela)) {
        return { data: [], error: null };
      }
      if (op === "update") {
        const alteradas: Array<Record<string, any>> = [];
        for (const row of rows) {
          if (passa(row)) {
            Object.assign(row, payload);
            alteradas.push({ ...row });
          }
        }
        return { data: alteradas, error: null };
      }
      if (op === "upsert") {
        const conflito = payload?.shipment_id
          ? rows.find(
              (r) =>
                r.shipment_id === payload?.shipment_id &&
                r.organization_id === payload?.organization_id,
            )
          : undefined;
        if (conflito) Object.assign(conflito, payload);
        else rows.push({ id: `gen-${++seq}`, ...payload });
        return { data: null, error: null };
      }
      let out = rows.filter(passa);
      for (const ord of [...ordenacoes].reverse()) {
        out = [...out].sort((a, b) => {
          const va = a[ord.col];
          const vb = b[ord.col];
          const cmp = va === vb ? 0 : va == null ? -1 : vb == null ? 1 : va < vb ? -1 : 1;
          return ord.asc ? cmp : -cmp;
        });
      }
      if (limite != null) out = out.slice(0, limite);
      return { data: out.map((r) => ({ ...r })), error: null };
    };

    const builder: any = {
      select: () => builder,
      update: (p: Record<string, any>) => {
        op = "update";
        payload = p;
        return builder;
      },
      upsert: (p: Record<string, any>) => {
        op = "upsert";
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
      order: (col: string, opts?: { ascending?: boolean }) => {
        ordenacoes.push({ col, asc: opts?.ascending !== false });
        return builder;
      },
      limit: (n: number) => {
        limite = n;
        return builder;
      },
      maybeSingle: () => {
        const r = executar();
        const data = op === "select" && Array.isArray(r.data) ? (r.data[0] ?? null) : r.data;
        return Promise.resolve({ data, error: null });
      },
      then: (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) =>
        Promise.resolve(executar()).then(res, rej),
    };
    return builder;
  }

  return { admin: { from } as any, tabelas, erros, updatesVazios };
}

function base(): TabelasFake {
  return {
    shipments: [
      {
        id: CARGA,
        organization_id: ORG,
        numero: 12,
        status: "montando",
        motorista_nome: "Motorista Sintético",
        rota_versao: 1,
        started_at: null,
        started_by: null,
        finished_at: null,
        created_at: "2026-12-31T10:00:00.000Z",
        created_by: USER,
        rota_versao_confirmada: null,
        rota_confirmada_em: null,
        placa: "ABC1D23",
        veiculo_tipo: "VUC",
      },
      {
        id: CARGA_OUTRA,
        organization_id: OUTRA_ORG,
        numero: 99,
        status: "montando",
        motorista_nome: "Outro Motorista",
        rota_versao: 0,
        started_at: null,
        started_by: null,
        finished_at: null,
        created_at: "2026-12-31T10:00:00.000Z",
        created_by: null,
      },
    ],
    shipment_orders: [
      {
        id: ITEM_A,
        organization_id: ORG,
        shipment_id: CARGA,
        order_id: OA,
        sequencia: 1,
        status: "na_carga",
        separado_em: "2026-12-31T10:30:00.000Z",
        separado_por: USER,
        reconferir_em: null,
        reconferir_motivo: null,
        entregue_em: null,
        entregue_lat: null,
        entregue_lng: null,
        motivo: null,
        destination_id: DEST,
        conferido: false,
      },
      {
        id: ITEM_B,
        organization_id: ORG,
        shipment_id: CARGA,
        order_id: OB,
        sequencia: 2,
        status: "na_carga",
        separado_em: null,
        separado_por: null,
        reconferir_em: null,
        reconferir_motivo: null,
        entregue_em: null,
        entregue_lat: null,
        entregue_lng: null,
        motivo: null,
        destination_id: DEST,
        conferido: false,
      },
    ],
    commercial_orders: [
      {
        id: OA,
        organization_id: ORG,
        numero: 1,
        cliente_nome: "Cliente Sintético A",
        total_cents: 1000,
        condicao_pagamento: "À vista",
        moeda: "BRL",
        status: "aprovado",
        endereco_entrega: "Rua Sintética, 100",
        contact_id: null,
        cliente_documento: null,
        created_at: "2026-12-31T09:00:00.000Z",
      },
      {
        id: OB,
        organization_id: ORG,
        numero: 2,
        cliente_nome: "Cliente Sintético B",
        total_cents: 2500,
        condicao_pagamento: "30 dias",
        moeda: "BRL",
        status: "aprovado",
        endereco_entrega: "Rua Sintética, 100",
        contact_id: null,
        cliente_documento: null,
        created_at: "2026-12-31T09:10:00.000Z",
      },
    ],
    shipment_notices: [] as Array<Record<string, any>>,
    shipment_destinations: [
      {
        id: DEST,
        organization_id: ORG,
        endereco: "Rua Sintética, 100 — Centro, Mafra/SC",
        latitude: -26.111,
        longitude: -49.8,
        geo_status: "ok",
        geo_fonte: "cnefe",
        geo_precisao_m: 5,
        entrada_confirmada_em: "2026-12-31T11:00:00.000Z",
        entrada_confirmada_por: USER,
      },
    ],
    shipment_proofs: [] as Array<Record<string, any>>,
    shipment_closings: [] as Array<Record<string, any>>,
    api_audit_log: [] as Array<Record<string, any>>,
    event_log: [] as Array<Record<string, any>>,
    commercial_order_items: [
      {
        id: "item-1",
        organization_id: ORG,
        order_id: OA,
        produto_nome: "Produto Sintético",
        produto_codigo: "SKU-1",
        quantidade: 2,
        subtotal_cents: 1000,
        posicao: 0,
      },
    ],
    invoices: [] as Array<Record<string, any>>,
    invoice_orders: [] as Array<Record<string, any>>,
    financial_receivables: [] as Array<Record<string, any>>,
    financial_payments: [] as Array<Record<string, any>>,
    organizations: [
      {
        id: ORG,
        display_name: "Empresa Sintética",
        legal_name: "Empresa Sintética LTDA",
      },
    ],
    contacts: [] as Array<Record<string, any>>,
    catalog_products: [] as Array<Record<string, any>>,
    expedicao_correspondencia: [] as Array<Record<string, any>>,
  };
}

function todosSeparados(db: ReturnType<typeof bancoFake>) {
  for (const item of db.tabelas.shipment_orders ?? []) {
    if (item.shipment_id === CARGA) item.separado_em = "2026-12-31T10:30:00.000Z";
  }
}

beforeEach(() => {
  auditMock.mockClear();
  renderRomaneioMock.mockClear();
  renderFechamentoMock.mockClear();
  limparCachesP4();
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe("P4.1 F2 serviço — id da carga da zona (manifest_...) via expedicao_correspondencia", () => {
  it("resolve manifest_... para o UUID Nexus em leitura, endereços e publicação; outra org → 404", async () => {
    const db = bancoFake(base());
    db.tabelas.expedicao_correspondencia.push(
      {
        id: "corr-carga-1",
        organization_id: ORG,
        entidade: "carga",
        nexus_id: CARGA,
        fleetbase_id: "manifest_zona_sint_1",
      },
      {
        id: "corr-carga-2",
        organization_id: OUTRA_ORG,
        entidade: "carga",
        nexus_id: CARGA_OUTRA,
        fleetbase_id: "manifest_zona_outra",
      },
    );
    const pub = await carregarPublicacaoCargaP4({
      organizationId: ORG,
      cargaId: "manifest_zona_sint_1",
      admin: db.admin,
    });
    expect(pub.carga.id).toBe(CARGA);
    expect(pub.publicacao.status).toBe("montando");

    const end = await carregarEnderecosCargaP4({
      organizationId: ORG,
      cargaId: "manifest_zona_sint_1",
      admin: db.admin,
      chaveGoogle: null,
      resolverNomes: async () => new Map(),
    });
    expect(end.carga.id).toBe(CARGA);
    expect(end.enderecos.total).toBe(1);
    expect(end.enderecos.itens[0]?.endereco.mapa.mapa_url).toBe(
      `/api/v1/expedicao-bff/cargas/${CARGA}/mapa`,
    );

    todosSeparados(db);
    const res = await publicarCargaP4({
      organizationId: ORG,
      usuarioId: USER,
      cargaId: "manifest_zona_sint_1",
      versao: 1,
      requestId: "req-zona",
      rota: "/rota",
      admin: db.admin,
      avisar: async () => ({ avisados: 0 }),
    });
    expect(res.carga.id).toBe(CARGA);
    expect(auditMock).toHaveBeenCalledWith(
      expect.objectContaining({ action: "shipment.rota.iniciada", resourceId: CARGA }),
    );

    await expect(
      carregarPublicacaoCargaP4({
        organizationId: ORG,
        cargaId: "manifest_zona_outra",
        admin: db.admin,
      }),
    ).rejects.toBeInstanceOf(CargaNaoEncontradaP4Error);
    await expect(
      carregarPublicacaoCargaP4({
        organizationId: ORG,
        cargaId: "manifest_inexistente",
        admin: db.admin,
      }),
    ).rejects.toBeInstanceOf(CargaNaoEncontradaP4Error);
  });

  it("F1 seleção/separacao também aceita manifest_... da zona", async () => {
    const db = bancoFake(base());
    db.tabelas.expedicao_correspondencia.push({
      id: "corr-carga-1",
      organization_id: ORG,
      entidade: "carga",
      nexus_id: CARGA,
      fleetbase_id: "manifest_zona_sint_1",
    });
    const { carregarPainelSeparacao, executarAcaoSeparacao } = await import(
      "@/lib/expedicao-bff/p4-1-cargas"
    );
    const painel = await carregarPainelSeparacao({
      organizationId: ORG,
      cargaId: "manifest_zona_sint_1",
      admin: db.admin,
    });
    expect(painel.carga.id).toBe(CARGA);
    expect(painel.painel.total).toBe(2);
    const acao = await executarAcaoSeparacao({
      organizationId: ORG,
      usuarioId: USER,
      cargaId: "manifest_zona_sint_1",
      acao: "separar_todos",
      requestId: "req-zona-sep",
      rota: "/separacao",
      admin: db.admin,
    });
    expect(acao.painel.a_separar).toBe(0);
  });
});

describe("P4.1 F2 serviço — isolamento por organização (RLS/tenant)", () => {
  it("carga de outra organização e inexistente → CargaNaoEncontrada (404 uniforme no handler)", async () => {
    const db = bancoFake(base());
    await expect(
      carregarAvisoWhatsappP4({ organizationId: ORG, cargaId: CARGA_OUTRA, admin: db.admin }),
    ).rejects.toBeInstanceOf(CargaNaoEncontradaP4Error);
    await expect(
      carregarAvisoWhatsappP4({
        organizationId: ORG,
        cargaId: "00000000-0000-4000-8000-000000000000",
        admin: db.admin,
      }),
    ).rejects.toBeInstanceOf(CargaNaoEncontradaP4Error);
    await expect(
      carregarPublicacaoCargaP4({ organizationId: ORG, cargaId: CARGA_OUTRA, admin: db.admin }),
    ).rejects.toBeInstanceOf(CargaNaoEncontradaP4Error);
    await expect(
      carregarEnderecosCargaP4({
        organizationId: ORG,
        cargaId: CARGA_OUTRA,
        admin: db.admin,
        chaveGoogle: null,
      }),
    ).rejects.toBeInstanceOf(CargaNaoEncontradaP4Error);
    await expect(
      carregarTimelineCargaP4({ organizationId: ORG, cargaId: CARGA_OUTRA, admin: db.admin }),
    ).rejects.toBeInstanceOf(CargaNaoEncontradaP4Error);
    await expect(
      carregarPedidoComercialFiscalP4({ organizationId: ORG, orderId: OA, admin: db.admin }),
    ).resolves.toBeTruthy();
    await expect(
      carregarPedidoComercialFiscalP4({ organizationId: OUTRA_ORG, orderId: OA, admin: db.admin }),
    ).rejects.toBeInstanceOf(PedidoNaoEncontradoP4Error);
  });
});

describe("P4.1 F2 serviço — aviso WhatsApp e publicação da carga", () => {
  it("sem notices o aviso é null; com falha prevalece o motivo sem PII", async () => {
    const db = bancoFake(base());
    const vazio = await carregarAvisoWhatsappP4({
      organizationId: ORG,
      cargaId: CARGA,
      admin: db.admin,
    });
    expect(vazio.aviso).toBeNull();

    db.tabelas.shipment_notices.push(
      {
        id: "n1",
        organization_id: ORG,
        shipment_id: CARGA,
        order_id: OA,
        status: "enviado",
        last_error: null,
        sent_at: "2026-12-31T12:00:00.000Z",
        created_at: "2026-12-31T11:59:00.000Z",
        updated_at: "2026-12-31T12:00:00.000Z",
      },
      {
        id: "n2",
        organization_id: ORG,
        shipment_id: CARGA,
        order_id: OB,
        status: "falhou",
        last_error: "pedido_sem_contato",
        sent_at: null,
        created_at: "2026-12-31T11:59:00.000Z",
        updated_at: "2026-12-31T12:01:00.000Z",
      },
    );
    const comFalha = await carregarAvisoWhatsappP4({
      organizationId: ORG,
      cargaId: CARGA,
      admin: db.admin,
    });
    expect(comFalha.aviso).toEqual({
      primeira_publicacao: true,
      estado: "falhou",
      motivo: "Pedido sem contato",
    });
  });

  it("aviso com last_error contendo PII fica redigido (nunca expõe telefone/e-mail/CPF)", async () => {
    const db = bancoFake(base());
    db.tabelas.shipment_notices.push({
      id: "n-pii",
      organization_id: ORG,
      shipment_id: CARGA,
      order_id: OA,
      status: "falhou",
      last_error:
        "timeout ao enviar para (11) 99999-8888 / cliente@example.com CPF 123.456.789-01",
      sent_at: null,
      created_at: "2026-12-31T11:59:00.000Z",
      updated_at: "2026-12-31T12:01:00.000Z",
    });
    const { aviso } = await carregarAvisoWhatsappP4({
      organizationId: ORG,
      cargaId: CARGA,
      admin: db.admin,
    });
    const texto = JSON.stringify(aviso);
    for (const proibido of ["99999-8888", "cliente@example.com", "123.456.789-01"]) {
      expect(texto).not.toContain(proibido);
    }
    expect(aviso?.estado).toBe("falhou");
    expect(aviso?.motivo).toBe("Falha no envio do aviso.");
  });

  it("gate lê separação/equipe/versão e nunca checagem Google", async () => {
    const db = bancoFake(base());
    const { publicacao } = await carregarPublicacaoCargaP4({
      organizationId: ORG,
      cargaId: CARGA,
      admin: db.admin,
    });
    expect(publicacao.primeira_publicacao).toBe(true);
    expect(publicacao.versao).toBe(1);
    expect(publicacao.gate.liberado).toBe(false);
    expect(publicacao.gate.pendencias).toEqual([
      expect.objectContaining({ regra: "separacao", recurso: OB }),
    ]);
    expect(publicacao.gate.pendencias.some((p) => p.regra === "equipe")).toBe(false);

    db.tabelas.shipments[0]!.motorista_nome = "";
    const semMotorista = await carregarPublicacaoCargaP4({
      organizationId: ORG,
      cargaId: CARGA,
      admin: db.admin,
    });
    expect(semMotorista.publicacao.gate.pendencias.some((p) => p.regra === "equipe")).toBe(true);
    expect(
      semMotorista.publicacao.gate.pendencias.some((p) => /google/i.test(p.regra)),
    ).toBe(false);
  });

  it("publicar: bloqueia por separação sem tocar estado, e publica quando gate libera", async () => {
    const db = bancoFake(base());
    const avisar = vi.fn(async () => ({ avisados: 1 }));
    await expect(
      publicarCargaP4({
        organizationId: ORG,
        usuarioId: USER,
        cargaId: CARGA,
        versao: 1,
        requestId: "req-1",
        rota: "/api/v1/expedicao-bff/cargas/x/publicar",
        admin: db.admin,
        avisar,
      }),
    ).rejects.toBeInstanceOf(GatePublicacaoP4Error);
    expect(db.tabelas.shipments[0]!.status).toBe("montando");
    expect(avisar).not.toHaveBeenCalled();

    todosSeparados(db);
    const res = await publicarCargaP4({
      organizationId: ORG,
      usuarioId: USER,
      cargaId: CARGA,
      versao: 1,
      requestId: "req-2",
      rota: "/api/v1/expedicao-bff/cargas/x/publicar",
      admin: db.admin,
      avisar,
    });
    expect(res.publicacao.status).toBe("em_rota");
    expect(res.publicacao.primeira_publicacao).toBe(false);
    expect(res.avisados).toBe(1);
    expect(avisar).toHaveBeenCalledTimes(1);
    expect(db.tabelas.shipments[0]).toMatchObject({
      status: "em_rota",
      started_by: USER,
    });
    expect(db.tabelas.shipment_orders.every((i: any) => i.status === "em_rota")).toBe(true);
    expect(auditMock).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "shipment.rota.iniciada",
        organizationId: ORG,
        actorUserId: USER,
        resourceId: CARGA,
      }),
    );
  });

  it("publicar: versão divergente vira conflito (pendencias de versao) e status errado 409 antes do gate", async () => {
    const db = bancoFake(base());
    todosSeparados(db);
    await expect(
      publicarCargaP4({
        organizationId: ORG,
        usuarioId: USER,
        cargaId: CARGA,
        versao: 0,
        requestId: "req-3",
        rota: "/rota",
        admin: db.admin,
        avisar: async () => ({ avisados: 0 }),
      }),
    ).rejects.toMatchObject({
      name: "CargaEstadoConflitoP4Error",
      pendencias: [expect.objectContaining({ regra: "versao" })],
    });
    db.tabelas.shipments[0]!.status = "em_rota";
    await expect(
      publicarCargaP4({
        organizationId: ORG,
        usuarioId: USER,
        cargaId: CARGA,
        versao: 1,
        requestId: "req-4",
        rota: "/rota",
        admin: db.admin,
        avisar: async () => ({ avisados: 0 }),
      }),
    ).rejects.toBeInstanceOf(CargaEstadoConflitoP4Error);
  });

  it("B-08: falha ao virar itens compensa a carga (não fica em_rota com itens na_carga)", async () => {
    const db = bancoFake(base());
    todosSeparados(db);
    db.erros.shipment_orders = "boom";
    await expect(
      publicarCargaP4({
        organizationId: ORG,
        usuarioId: USER,
        cargaId: CARGA,
        versao: 1,
        requestId: "req-5",
        rota: "/rota",
        admin: db.admin,
        avisar: async () => ({ avisados: 0 }),
      }),
    ).rejects.toBeInstanceOf(CargaIndisponivelP4Error);
    expect(db.tabelas.shipments[0]).toMatchObject({
      status: "montando",
      started_at: null,
      started_by: null,
    });
    expect(db.tabelas.shipment_orders.every((i: any) => i.status === "na_carga")).toBe(true);
    expect(auditMock).not.toHaveBeenCalled();
  });

  it("B-15(i): corrida de rota_versao entre leitura e UPDATE (0 linhas) → 409 sem auditar/avisar", async () => {
    const db = bancoFake(base());
    todosSeparados(db);
    db.updatesVazios.add("shipments");
    const avisar = vi.fn(async () => ({ avisados: 1 }));
    await expect(
      publicarCargaP4({
        organizationId: ORG,
        usuarioId: USER,
        cargaId: CARGA,
        versao: 1,
        requestId: "req-6",
        rota: "/rota",
        admin: db.admin,
        avisar,
      }),
    ).rejects.toBeInstanceOf(CargaEstadoConflitoP4Error);
    expect(auditMock).not.toHaveBeenCalled();
    expect(avisar).not.toHaveBeenCalled();
    expect(db.tabelas.shipments[0]!.status).toBe("montando");
  });

  it("B-07: após publicada, aviso e publicacao concordam em primeira_publicacao=false", async () => {
    const db = bancoFake(base());
    db.tabelas.shipments[0]!.status = "em_rota";
    db.tabelas.shipments[0]!.started_at = "2026-12-31T12:00:00.000Z";
    db.tabelas.shipment_notices.push({
      id: "n1",
      organization_id: ORG,
      shipment_id: CARGA,
      order_id: OA,
      status: "pendente",
      last_error: null,
      sent_at: null,
      created_at: "2026-12-31T12:00:01.000Z",
      updated_at: "2026-12-31T12:00:01.000Z",
    });
    todosSeparados(db);
    const pub = await carregarPublicacaoCargaP4({
      organizationId: ORG,
      cargaId: CARGA,
      admin: db.admin,
    });
    expect(pub.publicacao.primeira_publicacao).toBe(false);
    expect(pub.publicacao.aviso_whatsapp?.primeira_publicacao).toBe(false);
    const aviso = await carregarAvisoWhatsappP4({
      organizationId: ORG,
      cargaId: CARGA,
      admin: db.admin,
    });
    expect(aviso.aviso?.primeira_publicacao).toBe(false);
  });
});

describe("P4.1 F2 serviço — endereços/mapa e timeline", () => {
  it("endereços: fonte/precisão/é aqui do servidor, fallback OSM sem chave e Google só server-side", async () => {
    const db = bancoFake(base());
    const semChave = await carregarEnderecosCargaP4({
      organizationId: ORG,
      cargaId: CARGA,
      admin: db.admin,
      chaveGoogle: null,
      resolverNomes: async () => new Map([[USER, "Motorista Sintético"]]),
    });
    expect(semChave.enderecos.total).toBe(1);
    const parada = semChave.enderecos.itens[0]!;
    expect(parada.order_ids).toEqual([OA, OB]);
    expect(parada.endereco).toMatchObject({
      fonte: "cnefe",
      precisao: "pino_confirmado",
      latitude: -26.111,
      entrada_confirmada_por: "Motorista Sintético",
      mapa: {
        provedor: "osm",
        degradado: true,
        motivo_degradacao: "Chave Google ausente",
      },
    });
    expect(parada.endereco.mapa.mapa_url).toBe(
      `/api/v1/expedicao-bff/cargas/${CARGA}/mapa`,
    );
    expect(parada.endereco.mapa.atribuicao).toContain("OpenStreetMap");

    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(new Uint8Array([1, 2, 3]), {
        status: 200,
        headers: { "content-type": "image/png" },
      })),
    );
    const comChave = await carregarEnderecosCargaP4({
      organizationId: ORG,
      cargaId: CARGA,
      admin: db.admin,
      chaveGoogle: "chave-fake",
      resolverNomes: async () => new Map([[USER, "Motorista Sintético"]]),
    });
    expect(comChave.enderecos.itens[0]?.endereco.mapa.provedor).toBe("google");
    expect(comChave.enderecos.itens[0]?.endereco.mapa.degradado).toBe(false);
    expect(JSON.stringify(comChave)).not.toContain("chave-fake");
  });

  it("SEG-02: 2º GET usa cache (não regeocodifica nem rebaixa Static Maps) e /enderecos bate com /mapa", async () => {
    const db = bancoFake(base());
    const destino = db.tabelas.shipment_destinations[0]!;
    destino.latitude = null;
    destino.longitude = null;
    destino.geo_status = "pendente";
    destino.entrada_confirmada_em = null;
    destino.entrada_confirmada_por = null;
    let geocodeCalls = 0;
    let staticCalls = 0;
    const urls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: unknown) => {
        const u = String(url);
        urls.push(u);
        if (u.includes("/geocode/json")) {
          geocodeCalls += 1;
          return new Response(
            JSON.stringify({
              status: "OK",
              results: [
                {
                  geometry: { location: { lat: -26.2, lng: -49.9 }, location_type: "ROOFTOP" },
                  types: ["street_address"],
                },
              ],
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          );
        }
        if (u.includes("/staticmap")) {
          staticCalls += 1;
          return new Response(new Uint8Array([9, 9]), {
            status: 200,
            headers: { "content-type": "image/png" },
          });
        }
        return new Response("", { status: 404 });
      }),
    );
    const input = {
      organizationId: ORG,
      cargaId: CARGA,
      admin: db.admin,
      chaveGoogle: "chave-fake",
      resolverNomes: async () => new Map(),
    };
    const um = await carregarEnderecosCargaP4(input);
    const dois = await carregarEnderecosCargaP4(input);
    expect(geocodeCalls).toBe(1);
    expect(staticCalls).toBe(1);
    expect(um.enderecos.itens[0]?.endereco.latitude).toBe(-26.2);
    expect(um.enderecos.itens[0]?.endereco.fonte).toBe("google_maps");
    expect(dois.enderecos).toEqual(um.enderecos);
    expect(um.enderecos.itens[0]?.endereco.mapa.provedor).toBe("google");

    const mapa = await servirMapaCargaP4(input);
    expect(mapa.mapa.provedor).toBe("google");
    expect(mapa.mapa.degradado).toBe(false);
    expect(staticCalls).toBe(1);
    // B-13: o Static Maps baixado por /enderecos já leva o rótulo numerado e o
    // /mapa seguinte reutiliza os mesmos bytes sem rebaixar com label:•.
    const urlStatic = urls.find((u) => u.includes("/staticmap")) ?? "";
    expect(urlStatic).toContain("label:1");
    expect(urlStatic).not.toContain("%E2%80%A2");
  });

  function quatroParadas(db: ReturnType<typeof bancoFake>) {
    const D1 = "d1111111-1111-4111-8111-111111111111";
    const D2 = "d2222222-2222-4222-8222-222222222222";
    const D3 = "d3333333-3333-4333-8333-333333333333";
    const D4 = "d4444444-4444-4444-8444-444444444444";
    const O3 = "c3333333-3333-4333-8333-333333333333";
    const O4 = "c4444444-4444-4444-8444-444444444444";
    const baseOrdem = {
      organization_id: ORG,
      shipment_id: CARGA,
      status: "na_carga",
      separado_em: null,
      separado_por: null,
      reconferir_em: null,
      reconferir_motivo: null,
      entregue_em: null,
      entregue_lat: null,
      entregue_lng: null,
      motivo: null,
      conferido: false,
    };
    db.tabelas.shipment_orders = [
      { ...baseOrdem, id: "it-1", order_id: OA, sequencia: 1, destination_id: D1 },
      { ...baseOrdem, id: "it-2", order_id: OB, sequencia: 2, destination_id: D2 },
      { ...baseOrdem, id: "it-3", order_id: O3, sequencia: 3, destination_id: D3 },
      { ...baseOrdem, id: "it-4", order_id: O4, sequencia: 4, destination_id: D4 },
    ];
    db.tabelas.commercial_orders.push(
      {
        id: O3,
        organization_id: ORG,
        numero: 3,
        cliente_nome: "Cliente Sintético C",
        total_cents: 300,
        condicao_pagamento: "À vista",
        moeda: "BRL",
        status: "aprovado",
        endereco_entrega: "Rua Sintética, 300",
        contact_id: null,
        cliente_documento: null,
        created_at: "2026-12-31T09:20:00.000Z",
      },
      {
        id: O4,
        organization_id: ORG,
        numero: 4,
        cliente_nome: "Cliente Sintético D",
        total_cents: 400,
        condicao_pagamento: "À vista",
        moeda: "BRL",
        status: "aprovado",
        endereco_entrega: "Rua Sintética, 400",
        contact_id: null,
        cliente_documento: null,
        created_at: "2026-12-31T09:30:00.000Z",
      },
    );
    const destinoBase = {
      organization_id: ORG,
      geo_fonte: "cnefe",
      geo_precisao_m: 5,
      entrada_confirmada_em: null,
      entrada_confirmada_por: null,
    };
    db.tabelas.shipment_destinations = [
      { ...destinoBase, id: D1, endereco: "Rua 1, 10", latitude: -26.1, longitude: -49.1, geo_status: "ok" },
      { ...destinoBase, id: D2, endereco: "Rua 2, 20", latitude: null, longitude: null, geo_status: "pendente", geo_fonte: null, geo_precisao_m: null },
      { ...destinoBase, id: D3, endereco: "Rua 3, 30", latitude: -26.3, longitude: -49.3, geo_status: "ok" },
      { ...destinoBase, id: D4, endereco: "Rua 4, 40", latitude: null, longitude: null, geo_status: "pendente", geo_fonte: null, geo_precisao_m: null },
    ];
    return { D1, D2, D3, D4 };
  }

  it("numeração pino ↔ parada preserva lacunas: paradas 2 e 4 sem coord → pinos 1 e 3 em /enderecos e /mapa", async () => {
    const db = bancoFake(base());
    const { D1, D2, D3, D4 } = quatroParadas(db);
    const end = await carregarEnderecosCargaP4({
      organizationId: ORG,
      cargaId: CARGA,
      admin: db.admin,
      chaveGoogle: null,
      resolverNomes: async () => new Map(),
    });
    expect(end.enderecos.itens.map((i) => i.destination_id)).toEqual([D1, D2, D3, D4]);
    expect(end.enderecos.itens.map((i) => i.endereco.latitude)).toEqual([-26.1, null, -26.3, null]);
    expect(end.enderecos.itens.map((i) => i.endereco.longitude)).toEqual([-49.1, null, -49.3, null]);

    const mapa = await servirMapaCargaP4({
      organizationId: ORG,
      cargaId: CARGA,
      admin: db.admin,
      chaveGoogle: null,
    });
    expect(mapa.mapa.provedor).toBe("osm");
    expect(mapa.mapa.provedor).toBe(end.enderecos.itens[0]?.endereco.mapa.provedor);
    expect(mapa.mapa.degradado).toBe(end.enderecos.itens[0]?.endereco.mapa.degradado);
    const svg = new TextDecoder().decode(mapa.mapa.bytes);
    expect(svg).toContain(">1</text>");
    expect(svg).toContain(">3</text>");
    expect(svg).not.toContain(">2</text>");
    expect(svg).not.toContain(">4</text>");
    expect((svg.match(/<circle /g) ?? []).length).toBe(2);
  });

  it("Static Maps server-side usa pinos 1 e 3 (não 2/4) e path= da rota salva; chave não sai na resposta", async () => {
    const db = bancoFake(base());
    quatroParadas(db);
    db.tabelas.shipments[0]!.rota_geojson = {
      geometria: [
        [-49.1, -26.1],
        [-49.25, -26.2],
        [-49.3, -26.3],
      ],
      provedor: "osm",
    };
    const urls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: unknown) => {
        const u = String(url);
        urls.push(u);
        if (u.includes("/geocode/json")) {
          return new Response(JSON.stringify({ status: "ZERO_RESULTS", results: [] }), {
            status: 200,
            headers: { "content-type": "application/json" },
          });
        }
        if (u.includes("/staticmap")) {
          return new Response(new Uint8Array([7]), {
            status: 200,
            headers: { "content-type": "image/png" },
          });
        }
        return new Response("", { status: 404 });
      }),
    );
    const end = await carregarEnderecosCargaP4({
      organizationId: ORG,
      cargaId: CARGA,
      admin: db.admin,
      chaveGoogle: "chave-fake",
      resolverNomes: async () => new Map(),
    });
    const mapa = await servirMapaCargaP4({
      organizationId: ORG,
      cargaId: CARGA,
      admin: db.admin,
      chaveGoogle: "chave-fake",
    });
    expect(mapa.mapa.provedor).toBe("google");
    expect(end.enderecos.itens[0]?.endereco.mapa.provedor).toBe("google");
    const urlStatic = urls.find((u) => u.includes("/staticmap")) ?? "";
    expect(urlStatic).toContain("label:1");
    expect(urlStatic).toContain("label:3");
    expect(urlStatic).not.toContain("label:2");
    expect(urlStatic).not.toContain("label:4");
    expect(urlStatic).toContain("path=color:");
    expect(urlStatic).toContain("-26.100000,-49.100000");
    expect(urlStatic).toContain("-26.300000,-49.300000");
    expect(JSON.stringify(end)).not.toContain("chave-fake");
  });

  it("mapa desenha a polyline da rota salva no SVG e omite sem rota ou com geometria inválida (sempre 200)", async () => {
    const db = bancoFake(base());
    const semRota = await servirMapaCargaP4({
      organizationId: ORG,
      cargaId: CARGA,
      admin: db.admin,
      chaveGoogle: null,
    });
    const svgSem = new TextDecoder().decode(semRota.mapa.bytes);
    expect(svgSem).not.toContain("data-rota");
    expect(svgSem).toContain("<circle");

    db.tabelas.shipments[0]!.rota_geojson = {
      geometria: [
        [-49.1, -26.1],
        [-49.25, -26.2],
        [-49.3, -26.3],
      ],
    };
    const comRota = await servirMapaCargaP4({
      organizationId: ORG,
      cargaId: CARGA,
      admin: db.admin,
      chaveGoogle: null,
    });
    expect(comRota.mapa.provedor).toBe("osm");
    const svgCom = new TextDecoder().decode(comRota.mapa.bytes);
    expect(svgCom).toContain('data-rota="1"');
    const d = /data-rota="1"[^>]*d="([^"]+)"/.exec(svgCom)?.[1] ?? "";
    expect(d.match(/[ML]/g)).toHaveLength(3);

    // Sem coordenadas de parada, mas com rota salva: traça a rota e não diz "Sem posições".
    const destino = db.tabelas.shipment_destinations[0]!;
    destino.latitude = null;
    destino.longitude = null;
    const soRota = await servirMapaCargaP4({
      organizationId: ORG,
      cargaId: CARGA,
      admin: db.admin,
      chaveGoogle: null,
    });
    const svgSoRota = new TextDecoder().decode(soRota.mapa.bytes);
    expect(svgSoRota).toContain('data-rota="1"');
    expect(svgSoRota).not.toContain("Sem posições recebidas");

    // Geometria inválida (1 ponto só) → mapa sem polyline, 200, sem quebrar.
    db.tabelas.shipments[0]!.rota_geojson = { geometria: [[1, 2]] };
    const invalida = await servirMapaCargaP4({
      organizationId: ORG,
      cargaId: CARGA,
      admin: db.admin,
      chaveGoogle: null,
    });
    expect(invalida.mapa.provedor).toBe("osm");
    const svgInvalida = new TextDecoder().decode(invalida.mapa.bytes);
    expect(svgInvalida).not.toContain("data-rota");
    expect(svgInvalida).toContain("Sem posições recebidas");
  });

  it("B-06: chave presente mas Static Maps falhando → /enderecos e /mapa dizem OSM degradado", async () => {
    const db = bancoFake(base());
    const fetchMock = vi.fn(async (url: unknown) => {
      const u = String(url);
      if (u.includes("/staticmap")) return new Response("erro", { status: 500 });
      return new Response("", { status: 404 });
    });
    vi.stubGlobal("fetch", fetchMock);
    const end = await carregarEnderecosCargaP4({
      organizationId: ORG,
      cargaId: CARGA,
      admin: db.admin,
      chaveGoogle: "chave-fake",
      resolverNomes: async () => new Map(),
    });
    const mapa = await servirMapaCargaP4({
      organizationId: ORG,
      cargaId: CARGA,
      admin: db.admin,
      chaveGoogle: "chave-fake",
    });
    expect(end.enderecos.itens[0]?.endereco.mapa).toMatchObject({
      provedor: "osm",
      degradado: true,
      motivo_degradacao: "Falha na API Google; usando mapa alternativo",
    });
    expect(mapa.mapa.provedor).toBe("osm");
    expect(mapa.mapa.degradado).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("timeline: eventos dos complementos com rótulo humano, ator resolvido e aviso falhou", async () => {
    const db = bancoFake(base());
    db.tabelas.api_audit_log.push(
      {
        id: "a1",
        organization_id: ORG,
        actor_user_id: USER,
        action: "shipment_order.separado",
        resource_type: "shipment_orders",
        resource_id: ITEM_A,
        metadata: { order_id: OA },
        created_at: "2026-12-31T10:30:00.000Z",
      },
      {
        id: "a2",
        organization_id: ORG,
        actor_user_id: USER,
        action: "shipment.fechamento_salvo",
        resource_type: "shipments",
        resource_id: CARGA,
        metadata: { shipment_id: CARGA, diferenca_cents: 0 },
        created_at: "2026-12-31T12:30:00.000Z",
      },
      {
        id: "a3",
        organization_id: OUTRA_ORG,
        actor_user_id: USER,
        action: "shipment.created",
        resource_type: "shipments",
        resource_id: CARGA,
        metadata: {},
        created_at: "2026-12-31T12:40:00.000Z",
      },
    );
    db.tabelas.shipment_notices.push({
      id: "n1",
      organization_id: ORG,
      shipment_id: CARGA,
      order_id: OA,
      status: "falhou",
      last_error: "pedido_sem_contato",
      sent_at: null,
      created_at: "2026-12-31T11:59:00.000Z",
      updated_at: "2026-12-31T12:01:00.000Z",
    });
    const { eventos } = await carregarTimelineCargaP4({
      organizationId: ORG,
      cargaId: CARGA,
      admin: db.admin,
      resolverNomes: async () => new Map([[USER, "Operador Sintético"]]),
    });
    const rotulos = eventos.map((e) => e.rotulo);
    expect(rotulos).toContain("Pedido separado");
    expect(rotulos).toContain("Fechamento gravado");
    expect(rotulos).toContain("Aviso WhatsApp enfileirado");
    expect(rotulos).toContain("Falha no aviso WhatsApp: Pedido sem contato");
    expect(eventos.some((e) => e.rotulo === "Carga criada" && /Outra/.test(e.rotulo))).toBe(false);
    const separado = eventos.find((e) => e.rotulo === "Pedido separado");
    expect(separado?.ator).toEqual({ nome: "Operador Sintético", papel: "Expedição" });
    expect(separado?.resumo_depois).toBe("Separado");
    expect(JSON.stringify(eventos)).not.toContain("telefone");
  });

  it("timeline também redige PII vinda de last_error livre do aviso", async () => {
    const db = bancoFake(base());
    db.tabelas.shipment_notices.push({
      id: "n-pii",
      organization_id: ORG,
      shipment_id: CARGA,
      order_id: OA,
      status: "falhou",
      last_error:
        "falhou para (11) 99999-8888 / cliente@example.com CPF 123.456.789-01",
      sent_at: null,
      created_at: "2026-12-31T11:59:00.000Z",
      updated_at: "2026-12-31T12:01:00.000Z",
    });
    const { eventos } = await carregarTimelineCargaP4({
      organizationId: ORG,
      cargaId: CARGA,
      admin: db.admin,
      resolverNomes: async () => new Map(),
    });
    const falha = eventos.find((e) => e.tipo === "aviso_whatsapp_falhou");
    expect(falha?.rotulo).toContain("Falha no aviso WhatsApp");
    const texto = JSON.stringify(eventos);
    for (const proibido of ["99999-8888", "cliente@example.com", "123.456.789-01"]) {
      expect(texto).not.toContain(proibido);
    }
  });
});

describe("P4.1 F2 serviço — pedido comercial/fiscal, fechamento e conciliação", () => {
  it("pedido comercial/fiscal: itens/valor/fiscal/reconferir e documento only when XML", async () => {
    const db = bancoFake(base());
    db.tabelas.shipment_orders[0]!.reconferir_em = "2026-12-31T11:00:00.000Z";
    db.tabelas.shipment_orders[0]!.reconferir_motivo = "Pedido alterado no Mercos";
    const semNota = await carregarPedidoComercialFiscalP4({
      organizationId: ORG,
      orderId: OA,
      admin: db.admin,
    });
    expect(semNota).toMatchObject({
      numero: "PED-0001",
      total_cents: 1000,
      moeda: "BRL",
      condicao_pagamento: "À vista",
      situacao_fiscal: null,
      documento_fiscal_url: null,
      pedido_url: `/app/pedidos/${OA}`,
      reconferir: { motivo: "Pedido alterado no Mercos" },
    });
    expect(semNota.itens).toEqual([
      { descricao: "Produto Sintético", quantidade: 2, total_cents: 1000 },
    ]);

    db.tabelas.invoices.push({
      id: "inv-1",
      organization_id: ORG,
      order_id: OA,
      serie: "1",
      numero: 10,
      xml: "<NFe/>",
      status: "autorizada",
      created_at: "2026-12-31T11:30:00.000Z",
    });
    const comNota = await carregarPedidoComercialFiscalP4({
      organizationId: ORG,
      orderId: OA,
      admin: db.admin,
    });
    expect(comNota.situacao_fiscal).toBe("Nota autorizada");
    expect(comNota.documento_fiscal_url).toBe(
      `/api/v1/expedicao-bff/orders/${OA}/documento-fiscal`,
    );

    const vazio = await carregarPedidoComercialFiscalP4({
      organizationId: ORG,
      orderId: OB,
      admin: db.admin,
    });
    expect(vazio.itens).toEqual([]);
  });

  it("documento fiscal: pedido existente sem nota/XML → 422; pedido de outra org → 404; XML → devolve nota", async () => {
    const db = bancoFake(base());
    await expect(
      buscarNotaParaDocumentoFiscalP4({ organizationId: ORG, orderId: OA, admin: db.admin }),
    ).rejects.toBeInstanceOf(ValidacaoP4Error);

    db.tabelas.invoices.push({
      id: "inv-sem-xml",
      organization_id: ORG,
      order_id: OA,
      serie: "1",
      numero: null,
      xml: null,
      status: "pendente",
      created_at: "2026-12-31T11:30:00.000Z",
    });
    await expect(
      buscarNotaParaDocumentoFiscalP4({ organizationId: ORG, orderId: OA, admin: db.admin }),
    ).rejects.toBeInstanceOf(ValidacaoP4Error);

    db.tabelas.invoices[0]!.xml = "   ";
    await expect(
      buscarNotaParaDocumentoFiscalP4({ organizationId: ORG, orderId: OA, admin: db.admin }),
    ).rejects.toBeInstanceOf(ValidacaoP4Error);

    db.tabelas.invoices[0]!.xml = "<NFe/>";
    db.tabelas.invoices[0]!.numero = 10;
    const nota = await buscarNotaParaDocumentoFiscalP4({
      organizationId: ORG,
      orderId: OA,
      admin: db.admin,
    });
    expect(nota).toEqual({ serie: "1", numero: 10, xml: "<NFe/>" });

    await expect(
      buscarNotaParaDocumentoFiscalP4({
        organizationId: OUTRA_ORG,
        orderId: OA,
        admin: db.admin,
      }),
    ).rejects.toBeInstanceOf(PedidoNaoEncontradoP4Error);
    await expect(
      buscarNotaParaDocumentoFiscalP4({
        organizationId: ORG,
        orderId: "44444444-4444-4444-8444-444444444444",
        admin: db.admin,
      }),
    ).rejects.toBeInstanceOf(PedidoNaoEncontradoP4Error);
  });

  it("documento fiscal: acha nota vinculada por invoice_orders quando invoices.order_id é nulo", async () => {
    const db = bancoFake(base());
    db.tabelas.invoices.push({
      id: "inv-vinculada",
      organization_id: ORG,
      order_id: null,
      serie: "2",
      numero: 55,
      xml: "<NFe-vinculada/>",
      status: "autorizada",
      created_at: "2026-12-31T11:30:00.000Z",
    });
    db.tabelas.invoice_orders.push({
      invoice_id: "inv-vinculada",
      order_id: OA,
      organization_id: ORG,
    });
    const nota = await buscarNotaParaDocumentoFiscalP4({
      organizationId: ORG,
      orderId: OA,
      admin: db.admin,
    });
    expect(nota).toEqual({ serie: "2", numero: 55, xml: "<NFe-vinculada/>" });
  });

  it("B-09: fechamento sem nenhum conferido é 422 mesmo em carga sem paradas e não grava", async () => {
    const db = bancoFake(base());
    db.tabelas.shipment_orders = [];
    await expect(
      gravarFechamentoCargaP4({
        organizationId: ORG,
        usuarioId: USER,
        cargaId: CARGA,
        linhas: LINHAS_ZERO,
        conferidos: [],
        requestId: "req-f0",
        rota: "/fechamento",
        admin: db.admin,
      }),
    ).rejects.toBeInstanceOf(ValidacaoP4Error);
    expect(db.tabelas.shipment_closings).toHaveLength(0);
    expect(auditMock).not.toHaveBeenCalled();
  });

  it("gravar fechamento recusa pedido de fora da carga antes de montar/gravar", async () => {
    const db = bancoFake(base());
    await expect(
      gravarFechamentoCargaP4({
        organizationId: ORG,
        usuarioId: USER,
        cargaId: CARGA,
        linhas: LINHAS_ZERO,
        conferidos: ["44444444-4444-4444-8444-444444444444"],
        requestId: "req-f",
        rota: "/fechamento",
        admin: db.admin,
      }),
    ).rejects.toBeInstanceOf(ValidacaoP4Error);
    expect(db.tabelas.shipment_closings).toHaveLength(0);
    await expect(
      gravarFechamentoCargaP4({
        organizationId: ORG,
        usuarioId: USER,
        cargaId: CARGA_OUTRA,
        linhas: LINHAS_ZERO,
        conferidos: [OA],
        requestId: "req-f",
        rota: "/fechamento",
        admin: db.admin,
      }),
    ).rejects.toBeInstanceOf(CargaNaoEncontradaP4Error);
  });

  it("conciliar: só carga concluida (senão 409) e baixa apenas o confirmado (pedido a pedido)", async () => {
    const db = bancoFake(base());
    const registrarPagamentoFn = vi.fn(async () => ({ ok: true })) as any;
    await expect(
      conciliarCargaP4({
        organizationId: ORG,
        usuarioId: USER,
        cargaId: CARGA,
        confirmacoes: [{ order_id: OA, pago: true, valor_recebido_cents: 1000 }],
        requestId: "req-c",
        rota: "/conciliar",
        admin: db.admin,
        registrarPagamentoFn,
      }),
    ).rejects.toBeInstanceOf(CargaEstadoConflitoP4Error);

    db.tabelas.shipments[0]!.status = "concluida";
    auditMock.mockClear();
    await expect(
      conciliarCargaP4({
        organizationId: ORG,
        usuarioId: USER,
        cargaId: CARGA,
        confirmacoes: [],
        requestId: "req-c0",
        rota: "/conciliar",
        admin: db.admin,
        registrarPagamentoFn,
      }),
    ).rejects.toBeInstanceOf(ValidacaoP4Error);
    expect(auditMock).not.toHaveBeenCalled();
    const semBaixa = await conciliarCargaP4({
      organizationId: ORG,
      usuarioId: USER,
      cargaId: CARGA,
      confirmacoes: [{ order_id: OA, pago: false }],
      requestId: "req-c1",
      rota: "/conciliar",
      admin: db.admin,
      registrarPagamentoFn,
    });
    expect(semBaixa.conciliacao.baixados).toBe(0);
    expect(auditMock).not.toHaveBeenCalled();
    db.tabelas.financial_receivables.push({
      id: "r1",
      organization_id: ORG,
      order_id: OA,
      valor_original_cents: 1000,
      status: "aberto",
    });
    const res = await conciliarCargaP4({
      organizationId: ORG,
      usuarioId: USER,
      cargaId: CARGA,
      confirmacoes: [{ order_id: OA, pago: true, valor_recebido_cents: 1000 }],
      requestId: "req-c",
      rota: "/conciliar",
      admin: db.admin,
      registrarPagamentoFn,
    });
    expect(registrarPagamentoFn).toHaveBeenCalledTimes(1);
    expect(registrarPagamentoFn.mock.calls[0]?.[1]).toMatchObject({
      orgId: ORG,
      receivableId: "r1",
      valorCents: 1000,
      chave: `carga:${CARGA}:pedido:${OA}`,
    });
    expect(res.conciliacao).toMatchObject({
      ja_conciliada: false,
      baixados: 1,
      em_aberto: 1,
      total_baixado_cents: 1000,
    });
    expect(res.conciliacao.linhas.find((l) => l.order_id === OA)?.resultado).toBe("baixado");
    expect(res.conciliacao.linhas.find((l) => l.order_id === OB)?.resultado).toBe("em_aberto");
    expect(auditMock).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "shipment.conciliado",
        organizationId: ORG,
        resourceId: CARGA,
      }),
    );

    await expect(
      conciliarCargaP4({
        organizationId: ORG,
        usuarioId: USER,
        cargaId: CARGA,
        confirmacoes: [{ order_id: "44444444-4444-4444-8444-444444444444", pago: true }],
        requestId: "req-c2",
        rota: "/conciliar",
        admin: db.admin,
        registrarPagamentoFn,
      }),
    ).rejects.toBeInstanceOf(ValidacaoP4Error);
  });

  it("aceita order_... da zona via expedicao_correspondencia (pedido_comercial) em comercial-fiscal e documento-fiscal", async () => {
    const db = bancoFake(base());
    db.tabelas.expedicao_correspondencia.push({
      id: "corr-1",
      organization_id: ORG,
      entidade: "pedido_comercial",
      nexus_id: OA,
      fleetbase_id: "order_zona_sint_1",
    });
    db.tabelas.invoices.push({
      id: "inv-1",
      organization_id: ORG,
      order_id: OA,
      serie: "1",
      numero: 10,
      xml: "<NFe/>",
      status: "autorizada",
      created_at: "2026-12-31T11:30:00.000Z",
    });
    const pedido = await carregarPedidoComercialFiscalP4({
      organizationId: ORG,
      orderId: "order_zona_sint_1",
      admin: db.admin,
    });
    expect(pedido.numero).toBe("PED-0001");
    expect(pedido.pedido_url).toBe(`/app/pedidos/${OA}`);
    expect(pedido.documento_fiscal_url).toBe(
      `/api/v1/expedicao-bff/orders/${OA}/documento-fiscal`,
    );
    const nota = await buscarNotaParaDocumentoFiscalP4({
      organizationId: ORG,
      orderId: "order_zona_sint_1",
      admin: db.admin,
    });
    expect(nota.xml).toBe("<NFe/>");
    await expect(
      carregarPedidoComercialFiscalP4({
        organizationId: ORG,
        orderId: "order_zona_desconhecida",
        admin: db.admin,
      }),
    ).rejects.toBeInstanceOf(PedidoNaoEncontradoP4Error);
    // Correspondência de outra org não resolve (404 uniforme).
    db.tabelas.expedicao_correspondencia.push({
      id: "corr-2",
      organization_id: OUTRA_ORG,
      entidade: "pedido_comercial",
      nexus_id: OB,
      fleetbase_id: "order_zona_outra",
    });
    await expect(
      carregarPedidoComercialFiscalP4({
        organizationId: ORG,
        orderId: "order_zona_outra",
        admin: db.admin,
      }),
    ).rejects.toBeInstanceOf(PedidoNaoEncontradoP4Error);
  });

  it("enderecos inclui o id da zona em order_ids quando há correspondência pedido_comercial", async () => {
    const db = bancoFake(base());
    db.tabelas.expedicao_correspondencia.push({
      id: "corr-1",
      organization_id: ORG,
      entidade: "pedido_comercial",
      nexus_id: OA,
      fleetbase_id: "order_zona_sint_1",
    });
    const r = await carregarEnderecosCargaP4({
      organizationId: ORG,
      cargaId: CARGA,
      admin: db.admin,
      chaveGoogle: null,
      resolverNomes: async () => new Map(),
    });
    expect(r.enderecos.itens[0]?.order_ids).toEqual([OA, OB, "order_zona_sint_1"]);
  });

  it("B-11: romaneio e fechamento PDF são gerados pelo serviço com marca do tenant e auditoria", async () => {
    const db = bancoFake(base());
    const romaneio = await gerarRomaneioPdfP4({
      organizationId: ORG,
      usuarioId: USER,
      cargaId: CARGA,
      requestId: "req-pdf-1",
      rota: "/romaneio",
      admin: db.admin,
    });
    expect(romaneio.buffer.toString("utf8")).toContain("%PDF-1.4 romaneio");
    expect(romaneio.nome).toMatch(/^romaneio-.*\.pdf$/);
    expect(renderRomaneioMock).toHaveBeenCalledTimes(1);
    const argsRom = renderRomaneioMock.mock.calls[0] as unknown[];
    expect(argsRom[0]).toEqual({ nome: "Empresa Sintética LTDA" });
    expect((argsRom[1] as any).paradas).toHaveLength(2);
    expect((argsRom[1] as any).paradas[0]).toMatchObject({
      numero: 1,
      status: "na_carga",
      endereco_entrega: "Rua Sintética, 100",
    });
    expect(auditMock).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "shipment.romaneio_gerado",
        organizationId: ORG,
        resourceId: CARGA,
      }),
    );

    auditMock.mockClear();
    const fech = await gerarFechamentoPdfP4({
      organizationId: ORG,
      usuarioId: USER,
      cargaId: CARGA,
      requestId: "req-pdf-2",
      rota: "/fechamento/pdf",
      admin: db.admin,
    });
    expect(fech.buffer.toString("utf8")).toContain("%PDF-1.4 fechamento");
    expect(fech.nome).toMatch(/^fechamento-.*\.pdf$/);
    expect(renderFechamentoMock).toHaveBeenCalledTimes(1);
    expect((renderFechamentoMock.mock.calls[0] as unknown[])[0]).toEqual({
      nome: "Empresa Sintética LTDA",
    });
    expect(auditMock).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "shipment.fechamento_pdf_gerado",
        organizationId: ORG,
        resourceId: CARGA,
      }),
    );

    await expect(
      gerarRomaneioPdfP4({
        organizationId: ORG,
        usuarioId: USER,
        cargaId: CARGA_OUTRA,
        requestId: "req-pdf-3",
        rota: "/romaneio",
        admin: db.admin,
      }),
    ).rejects.toBeInstanceOf(CargaNaoEncontradaP4Error);
    await expect(
      gerarFechamentoPdfP4({
        organizationId: ORG,
        usuarioId: USER,
        cargaId: CARGA_OUTRA,
        requestId: "req-pdf-4",
        rota: "/fechamento/pdf",
        admin: db.admin,
      }),
    ).rejects.toBeInstanceOf(CargaNaoEncontradaP4Error);
  });
});
