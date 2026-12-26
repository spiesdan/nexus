import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  calcularPedidosPermitidosDoMotorista,
  carregarManifestoDetalhe,
  resolverEscopoCarga,
} from "@/lib/motorista-app/expedicao";
import { carregarPedidoDoMotorista } from "@/lib/motorista-app/entregas";
import type { ContextoMotorista } from "@/lib/motorista-app/guard";

const cargaMock = vi.hoisted(() => ({ paradas: [] as unknown[] }));
vi.mock("@/app/api/v1/shipments/[id]/rota/_carga", () => ({
  carregarCargaComParadas: vi.fn(async () => ({ paradas: cargaMock.paradas })),
}));

const ORG = "11111111-1111-4111-8111-111111111111";
const DA = "22222222-2222-4222-8222-222222222222";
const DB = "33333333-3333-4333-8333-333333333333";
const S1 = "44444444-4444-4444-8444-444444444444";
const S2 = "55555555-5555-4555-8555-555555555555";
const ctxDe = (driverId: string): ContextoMotorista => ({
  organizationId: ORG,
  userId: `user-${driverId}`,
  driverId,
  credentialId: "cred",
  tokenHash: "hash",
  driver: { id: driverId, nome: "Motorista", telefone: null },
  organization: { id: ORG, nome: "Org", timezone: "America/Sao_Paulo", locale: "pt-BR" },
});

type Row = Record<string, unknown>;

function fakeAdmin(tables: Record<string, Row[]>) {
  return {
    from(table: string) {
      let rows = [...(tables[table] ?? [])];
      const b: Record<string, unknown> = {};
      b.select = () => b;
      b.eq = (col: string, val: unknown) => {
        rows = rows.filter((r) => String(r[col]) === String(val));
        return b;
      };
      b.in = (col: string, vals: unknown[]) => {
        rows = rows.filter((r) => vals.map(String).includes(String(r[col])));
        return b;
      };
      b.is = (col: string, val: unknown) => {
        rows = rows.filter((r) => (val === null ? r[col] == null : String(r[col]) === String(val)));
        return b;
      };
      b.not = (col: string, op: string, val: unknown) => {
        if (op === "is" && val === null) rows = rows.filter((r) => r[col] != null);
        return b;
      };
      b.order = () => b;
      b.limit = () => b;
      b.maybeSingle = async () => ({ data: rows[0] ?? null, error: null });
      b.then = (resolve: (v: unknown) => void) =>
        Promise.resolve({ data: rows, error: null }).then(resolve);
      return b;
    },
  } as never;
}

function shipment(id: string, nome: string) {
  return {
    id,
    organization_id: ORG,
    numero: 1,
    status: "em_rota",
    placa: "ABC1D23",
    veiculo_tipo: null,
    motorista_nome: nome,
    rota_versao: 1,
    rota_versao_confirmada: null,
    rota_confirmada_em: null,
    started_at: "2026-12-26T10:00:00.000Z",
    finished_at: null,
    created_at: "2026-12-26T09:00:00.000Z",
    saida_prevista: null,
    distancia_m: 1000,
    duracao_s: 300,
    rota_geojson: null,
  };
}

function pedido(
  soId: string,
  shipmentId: string,
  orderId: string,
  destinationId: string | null,
  motoristaId: string | null,
  veiculoId: string | null = null,
) {
  return {
    id: soId,
    organization_id: ORG,
    shipment_id: shipmentId,
    order_id: orderId,
    status: "em_rota",
    destination_id: destinationId,
    motorista_id: motoristaId,
    veiculo_id: veiculoId,
  };
}

function tabelas(): Record<string, Row[]> {
  return {
    shipments: [shipment(S1, "Ana"), shipment(S2, "Ana")],
    shipment_orders: [
      pedido("so-a", S1, "order-a", "dest-a", null),
      pedido("so-b", S1, "order-b", "dest-b", null),
      pedido("so-a2", S2, "order-a2", "dest-shared", DA),
      pedido("so-b2", S2, "order-b2", "dest-shared", DB),
    ],
    shipment_route_versions: [
      {
        organization_id: ORG,
        shipment_id: S1,
        ativa: true,
        criado_em: "2026-12-26T09:30:00.000Z",
        veiculos: [
          {
            veiculo_id: "v-a",
            motorista_id: DA,
            placa: "AAA",
            paradas: ["k-a"],
            paradas_detalhe: [{ chave: "k-a", destination_id: "dest-a" }],
          },
          {
            veiculo_id: "v-b",
            motorista_id: DB,
            placa: "BBB",
            paradas: ["k-b"],
            paradas_detalhe: [{ chave: "k-b", destination_id: "dest-b" }],
          },
        ],
      },
    ],
    shipment_destinations: [
      { organization_id: ORG, id: "dest-a", chave: "k-a", cidade: "São Paulo", uf: "SP", cep: "01000-000" },
      { organization_id: ORG, id: "dest-b", chave: "k-b", cidade: "Campinas", uf: "SP", cep: "13000-000" },
      { organization_id: ORG, id: "dest-shared", chave: "k-shared", cidade: "Santos", uf: "SP", cep: "11000-000" },
    ],
    fleet_driver_aliases: [],
    commercial_order_items: [
      { organization_id: ORG, order_id: "order-a", produto_codigo: "A1", produto_nome: "Item A", quantidade: 1, posicao: 1 },
      { organization_id: ORG, order_id: "order-b", produto_codigo: "B1", produto_nome: "Item B", quantidade: 1, posicao: 1 },
      { organization_id: ORG, order_id: "order-a2", produto_codigo: "A2", produto_nome: "Item A2", quantidade: 1, posicao: 1 },
      { organization_id: ORG, order_id: "order-b2", produto_codigo: "B2", produto_nome: "Item B2", quantidade: 1, posicao: 1 },
    ],
  };
}

beforeEach(() => {
  cargaMock.paradas = [];
});

describe("S-1 — atribuição por motorista DENTRO da carga", () => {
  it("regra pura: snapshot com 2 drivers separa pedidos por destino/veículo, sem vazamento", () => {
    const base = {
      veiculos: [
        { veiculo_id: "v-a", motorista_id: DA, paradas: ["k-a"], paradas_detalhe: [{ destination_id: "dest-a", chave: "k-a" }] },
        { veiculo_id: "v-b", motorista_id: DB, paradas: ["k-b"], paradas_detalhe: [{ destination_id: "dest-b", chave: "k-b" }] },
      ],
      chavesPorDestino: { "dest-a": "k-a", "dest-b": "k-b" },
      aliasMatch: true,
    };
    const ordens = [
      { id: "so-a", motorista_id: null, veiculo_id: null, destination_id: "dest-a" },
      { id: "so-b", motorista_id: null, veiculo_id: null, destination_id: "dest-b" },
    ];
    expect([...calcularPedidosPermitidosDoMotorista({ driverId: DA, ordens, ...base })]).toEqual(["so-a"]);
    expect([...calcularPedidosPermitidosDoMotorista({ driverId: DB, ordens, ...base })]).toEqual(["so-b"]);
  });

  it("regra pura: atribuição explícita do pedido prevalece e não abre pedido do outro", () => {
    const veiculos = [
      { veiculo_id: "v-a", motorista_id: DA, paradas: ["k-x"], paradas_detalhe: [{ destination_id: "dest-x", chave: "k-x" }] },
      { veiculo_id: "v-b", motorista_id: DB, paradas: ["k-x"], paradas_detalhe: [{ destination_id: "dest-x", chave: "k-x" }] },
    ];
    const ordens = [
      { id: "so-a", motorista_id: DA, veiculo_id: null, destination_id: "dest-x" },
      { id: "so-b", motorista_id: DB, veiculo_id: null, destination_id: "dest-x" },
      { id: "so-sem", motorista_id: null, veiculo_id: "v-b", destination_id: "dest-x" },
    ];
    const args = { chavesPorDestino: { "dest-x": "k-x" }, aliasMatch: true, veiculos, ordens };
    expect([...calcularPedidosPermitidosDoMotorista({ driverId: DA, ...args })]).toEqual(["so-a"]);
    expect([...calcularPedidosPermitidosDoMotorista({ driverId: DB, ...args })]).toEqual(["so-b", "so-sem"]);
  });

  it("regra pura: alias legado só vale sem atribuição explícita; com explicit de B, A não herda", () => {
    const ordens = [{ id: "so-b", motorista_id: DB, veiculo_id: null, destination_id: null }];
    expect([
      ...calcularPedidosPermitidosDoMotorista({
        driverId: DA,
        ordens,
        veiculos: [],
        chavesPorDestino: {},
        aliasMatch: true,
      }),
    ]).toEqual([]);
    expect([
      ...calcularPedidosPermitidosDoMotorista({
        driverId: DA,
        ordens: [{ id: "legado-1", motorista_id: null, veiculo_id: null, destination_id: null }],
        veiculos: [],
        chavesPorDestino: {},
        aliasMatch: true,
      }),
    ]).toEqual(["legado-1"]);
  });

  it("resolverEscopoCarga devolve só os pedidos do driver em carga com 2 motoristas", async () => {
    const admin = fakeAdmin(tabelas());
    const a = await resolverEscopoCarga(admin, ORG, DA, S1);
    const b = await resolverEscopoCarga(admin, ORG, DB, S1);
    expect(a?.pedidosPermitidos).toEqual(new Set(["so-a"]));
    expect(b?.pedidosPermitidos).toEqual(new Set(["so-b"]));
    const a2 = await resolverEscopoCarga(admin, ORG, DA, S2);
    const b2 = await resolverEscopoCarga(admin, ORG, DB, S2);
    expect(a2?.pedidosPermitidos).toEqual(new Set(["so-a2"]));
    expect(b2?.pedidosPermitidos).toEqual(new Set(["so-b2"]));
  });

  it("detalhe do manifesto filtra pedidos, itens e total do outro motorista na mesma parada", async () => {
    const admin = fakeAdmin(tabelas());
    cargaMock.paradas = [
      {
        chave: "k-shared",
        destination_id: "dest-shared",
        cliente: "Cliente Compartilhado",
        fone: null,
        endereco: "Rua X",
        numero: null,
        latitude: -23.9,
        longitude: -46.3,
        geo_status: "ok",
        geo_fonte: null,
        sequencia_veiculo: 1,
        total_cents: 9999,
        itens: [{ codigo: "B2", nome: "Item B2", quantidade: 99 }],
        pedidos: [
          { shipment_order_id: "so-a2", order_id: "order-a2", numero: 1, total_cents: 1000, status: "em_rota" },
          { shipment_order_id: "so-b2", order_id: "order-b2", numero: 2, total_cents: 2000, status: "atendimento" },
        ],
      },
    ];

    const detalheA = await carregarManifestoDetalhe(admin, ctxDe(DA), S2);
    expect(detalheA?.stops).toHaveLength(1);
    expect(detalheA?.stops[0]?.orders.map((o) => o.order_id)).toEqual(["order-a2"]);
    expect(detalheA?.stops[0]?.itens).toEqual([{ codigo: "A2", nome: "Item A2", quantidade: 1 }]);
    expect(detalheA?.orders_count).toBe(1);

    const detalheB = await carregarManifestoDetalhe(admin, ctxDe(DB), S2);
    expect(detalheB?.stops[0]?.orders.map((o) => o.order_id)).toEqual(["order-b2"]);
    expect(detalheB?.stops[0]?.itens).toEqual([{ codigo: "B2", nome: "Item B2", quantidade: 1 }]);
  });

  it("mutação de pedido confere o PEDIDO: A recebe 404 para pedido de B e opera o próprio", async () => {
    const admin = fakeAdmin(tabelas());
    expect(await carregarPedidoDoMotorista(admin, ctxDe(DA), "order-b2")).toBeNull();
    const proprio = await carregarPedidoDoMotorista(admin, ctxDe(DA), "order-a2");
    expect(proprio?.pedido.id).toBe("so-a2");
    expect(proprio?.cargaStatus).toBe("em_rota");
  });
});
