/* eslint-disable @typescript-eslint/no-explicit-any -- fake PostgREST/serviço (teste) */
import { beforeEach, describe, expect, it, vi } from "vitest";

import { audit } from "@/lib/audit";
import { carregarGateGoogleDaCarga } from "@/lib/expedicao/google-checks";
import { garantirDestinosDosPedidos } from "@/lib/rotas/destinos-do-banco";
import {
  adicionarPedidosCargaEscrita,
  atualizarCargaEscrita,
  CargaEscritaError,
  cargaCreateEscritaSchema,
  criarCargaEscrita,
  listarPedidosElegiveisCargaEscrita,
  removerPedidoCargaEscrita,
} from "@/lib/expedicao-bff/cargas-escrita";

vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/lib/rotas/destinos-do-banco", () => ({ garantirDestinosDosPedidos: vi.fn() }));
vi.mock("@/lib/rotas/geocodificacao-fila", () => ({
  enfileirarGeocodificacaoDeDestinos: vi.fn(async () => ({
    enfileirados: 0,
    ignorados: 0,
    incompletos: [],
    erros: 0,
  })),
}));
vi.mock("@/lib/expedicao/google-checks", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  carregarGateGoogleDaCarga: vi.fn(async () => ({
    gate: { liberado: true, pendencias: [], bloqueios: [] },
    destinos: [],
    checks: [],
  })),
}));
vi.mock("@/lib/expedicao/endereco-da-entrega", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  carregarContatosDaEntrega: vi.fn(async () => new Map()),
}));

const ORG_A = "0a000000-0000-4000-8000-000000000001";
const ORG_B = "0b000000-0000-4000-8000-000000000002";
const USER = "e0000000-0000-4000-8000-0000000000a1";
const CARGA = "c1000000-0000-4000-8000-000000000001";
const ORDER_A = "d1000000-0000-4000-8000-000000000001";
const ORDER_B = "d2000000-0000-4000-8000-000000000002";
const DESTINO = "f1000000-0000-4000-8000-000000000001";
const REQ = "req-teste";

type Row = Record<string, any>;

/** Tabelas tenant-aware: o fake REJEITA consulta sem filtro de organização. */
const TENANT = new Set([
  "shipments",
  "shipment_orders",
  "commercial_orders",
  "shipment_destinations",
  "contacts",
  "expedicao_correspondencia",
]);

class FakeDb {
  readonly tabelas = new Map<string, Row[]>();
  readonly rpcCalls: Array<{ nome: string; args: unknown }> = [];
  rpcResp: Record<string, unknown> = { fn_proximo_numero_carga: 7 };
  seq = 0;

  constructor(iniciais: Record<string, Row[]> = {}) {
    for (const [nome, linhas] of Object.entries(iniciais)) {
      this.tabelas.set(nome, linhas.map((l) => ({ ...l })));
    }
  }

  linhas(nome: string): Row[] {
    if (!this.tabelas.has(nome)) this.tabelas.set(nome, []);
    return this.tabelas.get(nome)!;
  }

  rpc(nome: string, args: unknown) {
    this.rpcCalls.push({ nome, args });
    const resp = this.rpcResp[nome];
    return Promise.resolve({
      data: typeof resp === "function" ? (resp as (a: unknown) => unknown)(args) : resp ?? null,
      error: null,
    });
  }

  from(nome: string) {
    // eslint-disable-next-line @typescript-eslint/no-this-alias
    const db = this;
    const q = {
      tabela: nome,
      op: "select" as "select" | "insert" | "update" | "delete",
      filtros: [] as Array<(r: Row) => boolean>,
      eqOrg: false,
      ordem: [] as Array<{ col: string; asc: boolean }>,
      limite: null as number | null,
      range: null as [number, number] | null,
      payload: null as Row | Row[] | null,
      count: false,
      head: false,
    };

    function aplicar(r: Row): boolean {
      return q.filtros.every((f) => f(r));
    }

    function executar(): { data: any; error: any; count?: number } {
      if (
        TENANT.has(nome) &&
        q.op !== "insert" &&
        !q.eqOrg
      ) {
        throw new Error(`organization_id ausente em ${nome}:${q.op}`);
      }
      const linhas = db.linhas(nome);
      if (q.op === "insert") {
        const itens = Array.isArray(q.payload) ? q.payload : [q.payload!];
        for (const item of itens) {
          if (TENANT.has(nome) && !item.organization_id) {
            throw new Error(`insert sem organization_id em ${nome}`);
          }
        }
        const criados = itens.map((item) => {
          db.seq += 1;
          const id =
            item.id ??
            `10000000-0000-4000-8000-${String(db.seq).padStart(12, "0")}`;
          return { ...item, id };
        });
        linhas.push(...criados);
        return { data: criados, error: null };
      }
      if (q.op === "update") {
        const alteradas = linhas.filter(aplicar);
        for (const r of alteradas) Object.assign(r, q.payload as Row);
        return { data: alteradas, error: null };
      }
      if (q.op === "delete") {
        const removidas = linhas.filter(aplicar);
        db.tabelas.set(
          nome,
          linhas.filter((r) => !aplicar(r)),
        );
        return { data: removidas, error: null };
      }
      let out = linhas.filter(aplicar);
      for (const ord of [...q.ordem].reverse()) {
        out = [...out].sort((a, b) => {
          const va = a[ord.col];
          const vb = b[ord.col];
          const cmp = va === vb ? 0 : va > vb ? 1 : -1;
          return ord.asc ? cmp : -cmp;
        });
      }
      if (q.range) out = out.slice(q.range[0], q.range[1] + 1);
      if (q.limite != null) out = out.slice(0, q.limite);
      return {
        data: q.head ? null : out,
        error: null,
        count: q.count ? out.length : undefined,
      };
    }

    const b: Record<string, any> = {};
    b.select = (_cols?: unknown, opts?: { count?: string; head?: boolean }) => {
      if (opts?.count === "exact") q.count = true;
      if (opts?.head === true) q.head = true;
      return b;
    };
    b.insert = (payload: Row | Row[]) => {
      q.op = "insert";
      q.payload = payload;
      return b;
    };
    b.update = (payload: Row) => {
      q.op = "update";
      q.payload = payload;
      return b;
    };
    b.delete = () => {
      q.op = "delete";
      return b;
    };
    b.eq = (col: string, valor: unknown) => {
      if (col === "organization_id") q.eqOrg = true;
      q.filtros.push((r) => (valor === null ? r[col] == null : r[col] === valor));
      return b;
    };
    b.in = (col: string, valores: unknown[]) => {
      q.filtros.push((r) => valores.includes(r[col]));
      return b;
    };
    b.is = (col: string, valor: unknown) => {
      q.filtros.push((r) => (valor === null ? r[col] == null : r[col] === valor));
      return b;
    };
    b.not = (col: string, _op: string, expr: string) => {
      const vals = expr.replace(/^\(|\)$/g, "").split(",");
      q.filtros.push((r) => !vals.includes(String(r[col])));
      return b;
    };
    b.or = (expr: string) => {
      const conds = expr.split(",").map((parte) => {
        const [campo = "", operador = "", ...resto] = parte.split(".");
        const valor = resto.join(".");
        if (operador === "ilike") {
          const alvo = valor.replace(/%/g, "").toLowerCase();
          return (r: Row) => String(r[campo] ?? "").toLowerCase().includes(alvo);
        }
        return (r: Row) => String(r[campo] ?? "") === String(valor);
      });
      q.filtros.push((r) => conds.some((f) => f(r)));
      return b;
    };
    b.order = (col: string, opts?: { ascending?: boolean }) => {
      q.ordem.push({ col, asc: opts?.ascending !== false });
      return b;
    };
    b.limit = (n: number) => {
      q.limite = n;
      return b;
    };
    b.range = (de: number, ate: number) => {
      q.range = [de, ate];
      return b;
    };
    b.maybeSingle = () => {
      const r = executar();
      return Promise.resolve({ data: Array.isArray(r.data) ? (r.data[0] ?? null) : r.data, error: r.error, count: r.count });
    };
    b.single = () => {
      const r = executar();
      return Promise.resolve({ data: Array.isArray(r.data) ? (r.data[0] ?? null) : r.data, error: r.error, count: r.count });
    };
    b.then = (resolve: (v: unknown) => unknown, reject?: (e: unknown) => unknown) =>
      Promise.resolve().then(() => executar()).then(resolve, reject);
    return b;
  }
}

function bancoBase(): FakeDb {
  return new FakeDb({
    shipments: [
      {
        id: CARGA,
        organization_id: ORG_A,
        numero: 3,
        placa: "ABC1D23",
        veiculo_tipo: "VUC",
        motorista_nome: "Motorista Teste",
        status: "montando",
        created_at: "2027-01-02T10:00:00.000Z",
        updated_at: "2027-01-02T10:00:00.000Z",
      },
    ],
    shipment_orders: [
      {
        id: "it-1",
        organization_id: ORG_A,
        shipment_id: CARGA,
        order_id: ORDER_A,
        sequencia: 1,
        status: "na_carga",
        separado_em: "2027-01-02T10:10:00.000Z",
        separado_por: USER,
        reconferir_em: null,
        reconferir_motivo: null,
        destination_id: DESTINO,
        status_comercial_ao_embarcar: "faturado",
        created_at: "2027-01-02T10:00:00.000Z",
      },
    ],
    commercial_orders: [
      {
        id: ORDER_A,
        organization_id: ORG_A,
        numero: 10,
        numero_mercos: null,
        cliente_nome: "Cliente A",
        cliente_documento: null,
        contact_id: null,
        endereco_entrega: "Rua Um, 10",
        total_cents: 1000,
        status: "aprovado",
        mercos_ultima_mudanca: null,
        created_at: "2027-01-01T10:00:00.000Z",
      },
      {
        id: ORDER_B,
        organization_id: ORG_A,
        numero: 11,
        numero_mercos: null,
        cliente_nome: "Cliente B",
        cliente_documento: null,
        contact_id: null,
        endereco_entrega: "Rua Dois, 20",
        total_cents: 2000,
        status: "aprovado",
        mercos_ultima_mudanca: null,
        created_at: "2027-01-01T11:00:00.000Z",
      },
    ],
  });
}

function erroDe(promessa: Promise<unknown>): Promise<CargaEscritaError> {
  return promessa.then(
    () => {
      throw new Error("esperava erro");
    },
    (e: unknown) => {
      expect(e).toBeInstanceOf(CargaEscritaError);
      return e as CargaEscritaError;
    },
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(garantirDestinosDosPedidos).mockResolvedValue({
    destinos: new Map(),
    erro: null,
    incompletos: [],
  });
  vi.mocked(carregarGateGoogleDaCarga).mockResolvedValue({
    gate: { liberado: true, pendencias: [], bloqueios: [] },
    destinos: [],
    checks: [],
  } as never);
});

describe("POST /cargas — criarCargaEscrita (mesmas regras do POST /shipments)", () => {
  it("cria com pedido embarcável: numeração, item com status comercial, destino, fila, expedido e auditoria", async () => {
    const db = bancoBase();
    db.rpcResp.fn_proximo_numero_carga = 8;
    vi.mocked(garantirDestinosDosPedidos).mockResolvedValue({
      destinos: new Map([[ORDER_B, DESTINO]]),
      erro: null,
      incompletos: [],
    });
    const r = await criarCargaEscrita({
      organizationId: ORG_A,
      usuarioId: USER,
      entrada: cargaCreateEscritaSchema.parse({ order_ids: [ORDER_B], placa: "abc1d23" }),
      requestId: REQ,
      rota: "/api/v1/expedicao-bff/cargas",
      admin: db as never,
    });
    expect(r.numero).toBe(8);
    expect((r.placa as string)?.toUpperCase()).toBe("ABC1D23");
    expect(Array.isArray(r.avisos)).toBe(false);
    const shipment = db.linhas("shipments").find((s) => s.numero === 8)!;
    expect(shipment).toMatchObject({
      organization_id: ORG_A,
      status: "montando",
      created_by: USER,
      placa: "ABC1D23",
    });
    expect(db.rpcCalls[0]).toEqual({ nome: "fn_proximo_numero_carga", args: { p_org: ORG_A } });
    const itens = db.linhas("shipment_orders").filter((i) => i.shipment_id === shipment.id);
    expect(itens).toHaveLength(1);
    expect(itens[0]).toMatchObject({
      organization_id: ORG_A,
      order_id: ORDER_B,
      sequencia: 1,
      status: "na_carga",
      status_comercial_ao_embarcar: "aprovado",
      destination_id: DESTINO,
    });
    expect(db.linhas("commercial_orders").find((o) => o.id === ORDER_B)?.status).toBe("expedido");
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "shipment.created",
        organizationId: ORG_A,
        actorUserId: USER,
        resourceId: shipment.id,
      }),
    );
  });

  it("pedido sem endereço cria a carga e devolve avisos informativos", async () => {
    const db = bancoBase();
    vi.mocked(garantirDestinosDosPedidos).mockResolvedValue({
      destinos: new Map([[ORDER_B, DESTINO]]),
      erro: null,
      incompletos: [
        {
          order_id: ORDER_B,
          numero: 11,
          campos_faltando: ["logradouro"],
          motivo: "Endereço incompleto: falta logradouro (rua).",
        },
      ],
    });
    const r = await criarCargaEscrita({
      organizationId: ORG_A,
      usuarioId: USER,
      entrada: { order_ids: [ORDER_B] },
      requestId: REQ,
      rota: "/x",
      admin: db as never,
    });
    expect((r.avisos as any[])[0].order_id).toBe(ORDER_B);
  });

  it("sem pedidos cria carga vazia (201) sem chamar destinos", async () => {
    const db = bancoBase();
    const r = await criarCargaEscrita({
      organizationId: ORG_A,
      usuarioId: USER,
      entrada: { order_ids: [] },
      requestId: REQ,
      rota: "/x",
      admin: db as never,
    });
    expect(r.numero).toBe(7);
    expect(garantirDestinosDosPedidos).not.toHaveBeenCalled();
    expect(db.linhas("shipment_orders").filter((i) => i.shipment_id === r.id)).toHaveLength(0);
  });

  it("recusa pedido inexistente, de outra org e não embarcável com 422", async () => {
    const db = bancoBase();
    db.linhas("commercial_orders")[0]!.status = "rascunho";
    const e1 = await erroDe(
      criarCargaEscrita({
        organizationId: ORG_A,
        usuarioId: USER,
        entrada: { order_ids: [ORDER_A] },
        requestId: REQ,
        rota: "/x",
        admin: db as never,
      }),
    );
    expect(e1).toMatchObject({ status: 422, codigo: "validation_failed" });
    expect(e1.message).toContain("PED-0010");

    const db2 = bancoBase();
    db2.linhas("commercial_orders")[0]!.organization_id = ORG_B;
    const e2 = await erroDe(
      criarCargaEscrita({
        organizationId: ORG_A,
        usuarioId: USER,
        entrada: { order_ids: [ORDER_A] },
        requestId: REQ,
        rota: "/x",
        admin: db2 as never,
      }),
    );
    expect(e2).toMatchObject({ status: 422, codigo: "validation_failed" });
  });

  it("recusa pedido já em outra carga ativa com 409 sem criar shipment", async () => {
    const db = bancoBase();
    db.linhas("shipment_orders").push({
      id: "it-outra",
      organization_id: ORG_A,
      shipment_id: "outra-carga",
      order_id: ORDER_B,
      sequencia: 1,
      status: "na_carga",
    });
    const antes = db.linhas("shipments").length;
    const e = await erroDe(
      criarCargaEscrita({
        organizationId: ORG_A,
        usuarioId: USER,
        entrada: { order_ids: [ORDER_B] },
        requestId: REQ,
        rota: "/x",
        admin: db as never,
      }),
    );
    expect(e).toMatchObject({ status: 409, codigo: "validation_failed" });
    expect(db.linhas("shipments")).toHaveLength(antes);
    expect(db.rpcCalls).toHaveLength(0);
  });

  it("devolve mudancas do Mercos quando o pedido revisado embarca", async () => {
    const db = bancoBase();
    db.linhas("commercial_orders")[1]!.mercos_ultima_mudanca = {
      em: "2027-01-02T09:00:00.000Z",
      campos: [{ campo: "nome", de: "A", para: "B" }],
    };
    const r = await criarCargaEscrita({
      organizationId: ORG_A,
      usuarioId: USER,
      entrada: { order_ids: [ORDER_B] },
      requestId: REQ,
      rota: "/x",
      admin: db as never,
    });
    expect((r.mudancas as any[])[0]).toMatchObject({ numero: 11 });
  });
});

describe("PATCH /cargas/:id — atualizarCargaEscrita", () => {
  it("montando → em_rota exige motorista e separação; com tudo ok atualiza carga e itens", async () => {
    const db = bancoBase();
    db.linhas("shipments")[0]!.motorista_nome = null;
    const e1 = await erroDe(
      atualizarCargaEscrita({
        organizationId: ORG_A,
        usuarioId: USER,
        gerente: false,
        cargaId: CARGA,
        dados: { status: "em_rota" },
        requestId: REQ,
        rota: "/x",
        admin: db as never,
      }),
    );
    expect(e1).toMatchObject({ status: 422, codigo: "validation_failed" });

    db.linhas("shipments")[0]!.motorista_nome = "Motorista Teste";
    db.linhas("shipment_orders")[0]!.separado_em = null;
    const e2 = await erroDe(
      atualizarCargaEscrita({
        organizationId: ORG_A,
        usuarioId: USER,
        gerente: false,
        cargaId: CARGA,
        dados: { status: "em_rota" },
        requestId: REQ,
        rota: "/x",
        admin: db as never,
      }),
    );
    expect(e2.message).toContain("sem separação");

    db.linhas("shipment_orders")[0]!.separado_em = "2027-01-02T10:10:00.000Z";
    const r = await atualizarCargaEscrita({
      organizationId: ORG_A,
      usuarioId: USER,
      gerente: false,
      cargaId: CARGA,
      dados: { status: "em_rota" },
      requestId: REQ,
      rota: "/x",
      admin: db as never,
    });
    expect(r.status).toBe("em_rota");
    expect(db.linhas("shipment_orders")[0]!.status).toBe("em_rota");
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "shipment.updated",
        metadata: expect.objectContaining({ status_antes: "montando", status_depois: "em_rota" }),
      }),
    );
  });

  it("gate Google bloqueado → 422 com google_checks e sem atualizar", async () => {
    const db = bancoBase();
    vi.mocked(carregarGateGoogleDaCarga).mockResolvedValue({
      gate: { liberado: false, pendencias: [], bloqueios: [] },
      destinos: [],
      checks: [],
    } as never);
    const e = await erroDe(
      atualizarCargaEscrita({
        organizationId: ORG_A,
        usuarioId: USER,
        gerente: false,
        cargaId: CARGA,
        dados: { status: "em_rota" },
        requestId: REQ,
        rota: "/x",
        admin: db as never,
      }),
    );
    expect(e).toMatchObject({ status: 422, codigo: "validation_failed" });
    expect(db.linhas("shipments")[0]!.status).toBe("montando");
  });

  it("carga concluída: agent não edita (403); manager só altera equipe (422 para status)", async () => {
    const db = bancoBase();
    db.linhas("shipments")[0]!.status = "concluida";
    const e1 = await erroDe(
      atualizarCargaEscrita({
        organizationId: ORG_A,
        usuarioId: USER,
        gerente: false,
        cargaId: CARGA,
        dados: { placa: "XYZ9K88" },
        requestId: REQ,
        rota: "/x",
        admin: db as never,
      }),
    );
    expect(e1).toMatchObject({ status: 403, codigo: "forbidden_role" });

    const e2 = await erroDe(
      atualizarCargaEscrita({
        organizationId: ORG_A,
        usuarioId: USER,
        gerente: true,
        cargaId: CARGA,
        dados: { status: "em_rota" },
        requestId: REQ,
        rota: "/x",
        admin: db as never,
      }),
    );
    expect(e2).toMatchObject({ status: 422, codigo: "validation_failed" });

    const r = await atualizarCargaEscrita({
      organizationId: ORG_A,
      usuarioId: USER,
      gerente: true,
      cargaId: CARGA,
      dados: { placa: "XYZ9K88" },
      requestId: REQ,
      rota: "/x",
      admin: db as never,
    });
    expect(r.placa).toBe("XYZ9K88");
  });

  it("em_rota não volta para montando; cancelar em rota exige manager", async () => {
    const db = bancoBase();
    db.linhas("shipments")[0]!.status = "em_rota";
    const e1 = await erroDe(
      atualizarCargaEscrita({
        organizationId: ORG_A,
        usuarioId: USER,
        gerente: true,
        cargaId: CARGA,
        dados: { status: "montando" },
        requestId: REQ,
        rota: "/x",
        admin: db as never,
      }),
    );
    expect(e1.status).toBe(422);

    const e2 = await erroDe(
      atualizarCargaEscrita({
        organizationId: ORG_A,
        usuarioId: USER,
        gerente: false,
        cargaId: CARGA,
        dados: { status: "cancelada" },
        requestId: REQ,
        rota: "/x",
        admin: db as never,
      }),
    );
    expect(e2).toMatchObject({ status: 403, codigo: "forbidden_role" });

    const r = await atualizarCargaEscrita({
      organizationId: ORG_A,
      usuarioId: USER,
      gerente: true,
      cargaId: CARGA,
      dados: { status: "cancelada" },
      requestId: REQ,
      rota: "/x",
      admin: db as never,
    });
    expect(r.status).toBe("cancelada");
  });

  it("concluir com item pendente → 422; corpo vazio → 422; carga de outra org → 404", async () => {
    const db = bancoBase();
    const e1 = await erroDe(
      atualizarCargaEscrita({
        organizationId: ORG_A,
        usuarioId: USER,
        gerente: true,
        cargaId: CARGA,
        dados: { status: "concluida" },
        requestId: REQ,
        rota: "/x",
        admin: db as never,
      }),
    );
    expect(e1.status).toBe(422);

    const e2 = await erroDe(
      atualizarCargaEscrita({
        organizationId: ORG_A,
        usuarioId: USER,
        gerente: true,
        cargaId: CARGA,
        dados: {},
        requestId: REQ,
        rota: "/x",
        admin: db as never,
      }),
    );
    expect(e2.status).toBe(422);

    db.linhas("shipments")[0]!.organization_id = ORG_B;
    const e3 = await erroDe(
      atualizarCargaEscrita({
        organizationId: ORG_A,
        usuarioId: USER,
        gerente: true,
        cargaId: CARGA,
        dados: { placa: "XYZ9K88" },
        requestId: REQ,
        rota: "/x",
        admin: db as never,
      }),
    );
    expect(e3).toMatchObject({ status: 404, codigo: "not_found" });
  });

  it("aceita id de correspondência manifest_... da mesma org", async () => {
    const db = bancoBase();
    db.linhas("expedicao_correspondencia").push({
      id: "corr-1",
      organization_id: ORG_A,
      entidade: "carga",
      nexus_id: CARGA,
      fleetbase_id: "manifest_abc",
    });
    const r = await atualizarCargaEscrita({
      organizationId: ORG_A,
      usuarioId: USER,
      gerente: true,
      cargaId: "manifest_abc",
      dados: { motorista_nome: "Outro Motorista" },
      requestId: REQ,
      rota: "/x",
      admin: db as never,
    });
    expect(r.motorista_nome).toBe("Outro Motorista");
  });
});

describe("POST /cargas/:id/orders — adicionarPedidosCargaEscrita", () => {
  it("adiciona pedido no próximo sequencia com destino, expedido e auditoria", async () => {
    const db = bancoBase();
    vi.mocked(garantirDestinosDosPedidos).mockResolvedValue({
      destinos: new Map([[ORDER_B, DESTINO]]),
      erro: null,
      incompletos: [],
    });
    const r = await adicionarPedidosCargaEscrita({
      organizationId: ORG_A,
      usuarioId: USER,
      cargaId: CARGA,
      orderIds: [ORDER_B],
      requestId: REQ,
      rota: "/x",
      admin: db as never,
    });
    expect(arrayDe(r.adicionados)[0]).toMatchObject({ order_id: ORDER_B, sequencia: 2 });
    const item = db.linhas("shipment_orders").find((i) => i.order_id === ORDER_B)!;
    expect(item).toMatchObject({
      shipment_id: CARGA,
      status: "na_carga",
      destination_id: DESTINO,
      status_comercial_ao_embarcar: "aprovado",
    });
    expect(db.linhas("commercial_orders").find((o) => o.id === ORDER_B)?.status).toBe("expedido");
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({ action: "shipment_order.added", resourceId: CARGA }),
    );
  });

  it("limite de 200 é da carga inteira → 422 sem inserir", async () => {
    const db = bancoBase();
    db.linhas("shipment_orders").push(
      ...Array.from({ length: 199 }, (_, i) => ({
        id: `it-x-${i}`,
        organization_id: ORG_A,
        shipment_id: CARGA,
        order_id: `e0000000-0000-4000-8000-${String(i).padStart(12, "0")}`,
        sequencia: i + 10,
        status: "na_carga",
      })),
    );
    const e = await erroDe(
      adicionarPedidosCargaEscrita({
        organizationId: ORG_A,
        usuarioId: USER,
        cargaId: CARGA,
        orderIds: [ORDER_B],
        requestId: REQ,
        rota: "/x",
        admin: db as never,
      }),
    );
    expect(e).toMatchObject({ status: 422, codigo: "validation_failed" });
    expect((e.details as any).total_atual).toBe(200);
  });

  it("carga fora de montagem → 422; pedido já em outra carga → 409", async () => {
    const db = bancoBase();
    db.linhas("shipments")[0]!.status = "em_rota";
    const e1 = await erroDe(
      adicionarPedidosCargaEscrita({
        organizationId: ORG_A,
        usuarioId: USER,
        cargaId: CARGA,
        orderIds: [ORDER_B],
        requestId: REQ,
        rota: "/x",
        admin: db as never,
      }),
    );
    expect(e1.status).toBe(422);

    const db2 = bancoBase();
    db2.linhas("shipment_orders")[0]!.order_id = ORDER_B;
    db2.linhas("shipment_orders")[0]!.shipment_id = "outra";
    db2.linhas("shipment_orders")[0]!.status = "em_rota";
    const e2 = await erroDe(
      adicionarPedidosCargaEscrita({
        organizationId: ORG_A,
        usuarioId: USER,
        cargaId: CARGA,
        orderIds: [ORDER_B],
        requestId: REQ,
        rota: "/x",
        admin: db2 as never,
      }),
    );
    expect(e2).toMatchObject({ status: 409, codigo: "validation_failed" });
  });
});

describe("DELETE /cargas/:id/orders/:orderId — removerPedidoCargaEscrita", () => {
  it("remove via RPC, devolve status comercial gravado e audita", async () => {
    const db = bancoBase();
    db.linhas("commercial_orders")[0]!.status = "expedido";
    db.rpcResp.fn_remover_pedido_da_carga = { status: "ok" };
    const r = await removerPedidoCargaEscrita({
      organizationId: ORG_A,
      usuarioId: USER,
      cargaId: CARGA,
      orderId: ORDER_A,
      requestId: REQ,
      rota: "/x",
      admin: db as never,
    });
    expect(r).toEqual({ order_id: ORDER_A });
    expect(db.rpcCalls[0]).toEqual({
      nome: "fn_remover_pedido_da_carga",
      args: { p_org: ORG_A, p_shipment: CARGA, p_order: ORDER_A },
    });
    expect(db.linhas("commercial_orders")[0]!.status).toBe("faturado");
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({ action: "shipment_order.removed", resourceId: "it-1" }),
    );
  });

  it("item em rota → 422; item fora de na_carga → 422; carga fora de montagem → 422", async () => {
    const db = bancoBase();
    db.linhas("shipment_orders")[0]!.status = "em_rota";
    const e1 = await erroDe(
      removerPedidoCargaEscrita({
        organizationId: ORG_A,
        usuarioId: USER,
        cargaId: CARGA,
        orderId: ORDER_A,
        requestId: REQ,
        rota: "/x",
        admin: db as never,
      }),
    );
    expect(e1).toMatchObject({ status: 422, codigo: "validation_failed" });

    const db2 = bancoBase();
    db2.linhas("shipment_orders")[0]!.status = "entregue";
    const e2 = await erroDe(
      removerPedidoCargaEscrita({
        organizationId: ORG_A,
        usuarioId: USER,
        cargaId: CARGA,
        orderId: ORDER_A,
        requestId: REQ,
        rota: "/x",
        admin: db2 as never,
      }),
    );
    expect(e2.status).toBe(422);

    const db3 = bancoBase();
    db3.linhas("shipments")[0]!.status = "em_rota";
    const e3 = await erroDe(
      removerPedidoCargaEscrita({
        organizationId: ORG_A,
        usuarioId: USER,
        cargaId: CARGA,
        orderId: ORDER_A,
        requestId: REQ,
        rota: "/x",
        admin: db3 as never,
      }),
    );
    expect(e3.status).toBe(422);
  });

  it("pedido inexistente/outra org → 404; RPC nao_encontrado → 404", async () => {
    const db = bancoBase();
    db.linhas("shipment_orders")[0]!.organization_id = ORG_B;
    const e1 = await erroDe(
      removerPedidoCargaEscrita({
        organizationId: ORG_A,
        usuarioId: USER,
        cargaId: CARGA,
        orderId: ORDER_A,
        requestId: REQ,
        rota: "/x",
        admin: db as never,
      }),
    );
    expect(e1).toMatchObject({ status: 404, codigo: "not_found" });

    const db2 = bancoBase();
    db2.rpcResp.fn_remover_pedido_da_carga = { status: "nao_encontrado" };
    const e2 = await erroDe(
      removerPedidoCargaEscrita({
        organizationId: ORG_A,
        usuarioId: USER,
        cargaId: CARGA,
        orderId: ORDER_A,
        requestId: REQ,
        rota: "/x",
        admin: db2 as never,
      }),
    );
    expect(e2.status).toBe(404);
  });
});

describe("GET /cargas/:id/orders — listarPedidosElegiveisCargaEscrita", () => {
  it("lista elegíveis da org excluindo ocupados, com total/paginação e em_outra_rota", async () => {
    const db = bancoBase();
    // ORDER_A está ocupado na carga CARGA; ORDER_B está livre.
    db.linhas("commercial_orders").push(
      {
        id: "d3000000-0000-4000-8000-000000000003",
        organization_id: ORG_B,
        numero: 99,
        cliente_nome: "Outra org",
        status: "aprovado",
        total_cents: 50,
        created_at: "2027-01-02T09:00:00.000Z",
      },
    );
    const r = await listarPedidosElegiveisCargaEscrita({
      organizationId: ORG_A,
      cargaId: CARGA,
      filtros: { pagina: 1, limite: 50 },
      admin: db as never,
    });
    expect(r.carga_status).toBe("montando");
    expect((r.pedidos as any[]).map((p) => p.id)).toEqual([ORDER_B]);
    expect((r.em_outra_rota as any[]).map((p) => p.id)).toEqual([ORDER_A]);
    expect(r.total).toBe(1);
    expect(r.pagina).toBe(1);
    expect(r.limite).toBe(50);
  });

  it("carga fora de montagem → lista vazia com carga_status", async () => {
    const db = bancoBase();
    db.linhas("shipments")[0]!.status = "em_rota";
    const r = await listarPedidosElegiveisCargaEscrita({
      organizationId: ORG_A,
      cargaId: CARGA,
      filtros: { pagina: 1, limite: 50 },
      admin: db as never,
    });
    expect(r).toMatchObject({ carga_status: "em_rota", pedidos: [], total: 0 });
  });

  it("carga de outra org/inexistente → 404 uniforme", async () => {
    const db = bancoBase();
    db.linhas("shipments")[0]!.organization_id = ORG_B;
    const e = await erroDe(
      listarPedidosElegiveisCargaEscrita({
        organizationId: ORG_A,
        cargaId: CARGA,
        filtros: { pagina: 1, limite: 50 },
        admin: db as never,
      }),
    );
    expect(e).toMatchObject({ status: 404, codigo: "not_found" });
  });

  it("busca por cliente e status filtram no servidor", async () => {
    const db = bancoBase();
    const r = await listarPedidosElegiveisCargaEscrita({
      organizationId: ORG_A,
      cargaId: CARGA,
      filtros: { pagina: 1, limite: 50, busca: "Cliente B", status: "aprovado" },
      admin: db as never,
    });
    expect((r.pedidos as any[]).map((p) => p.id)).toEqual([ORDER_B]);
  });
});

function arrayDe(v: unknown): any[] {
  return Array.isArray(v) ? v : [];
}
