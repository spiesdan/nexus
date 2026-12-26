/**
 * GET /api/v1/shipments/mapa — C1/C3/C6/C7 do contrato B1.
 *
 * Mede: viewer lê; toda tabela tocada tem `organization_id` explícito e nenhum
 * service role; payload com paradas agrupadas, status de `shipment_orders`,
 * gate Google, contagens, última posição, rotas sem confundir ativa × publicada
 * e exceções derivadas de `calcularExcecoesDoDespacho`; filtros e `meta.total`
 * pós-filtro/antes do limite com `tem_mais`/`truncada`; 422 para status/data
 * inválidos; e a rota estática `mapa` existe ao lado de `[id]`.
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { requireRole } from "@/lib/auth/require-role";
import { createClient } from "@/lib/supabase/server";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));

const ORG = "22222222-2222-4222-8222-222222222222";
const S1 = "11111111-1111-4111-8111-111111111111";
const S2 = "22222222-2222-4222-8222-222222222223";
const O1 = "33333333-3333-4333-8333-333333333331";
const O2 = "33333333-3333-4333-8333-333333333332";
const O3 = "33333333-3333-4333-8333-333333333333";
const IT1 = "44444444-4444-4444-8444-444444444441";
const IT2 = "44444444-4444-4444-8444-444444444442";
const IT3 = "44444444-4444-4444-8444-444444444443";
const D1 = "55555555-5555-4555-8555-555555555551";
const D2 = "55555555-5555-4555-8555-555555555552";
const C1 = "66666666-6666-4666-8666-666666666661";
const C2 = "66666666-6666-4666-8666-666666666662";
const E1 = "77777777-7777-4777-8777-777777777771";
const VEI1 = "88888888-8888-4888-8888-888888888881";
const MOT1 = "88888888-8888-4888-8888-888888888882";

type Chamada = { tabela: string; metodo: string; args: unknown[] };
type Resultado = { data: unknown; count?: number | null; error?: unknown };

type ExcecaoResposta = { chave: string; rotulo: string; urgente: boolean };
type ParadaResposta = {
  chave: string;
  destination_id: string | null;
  shipment_order_ids: string[];
  sequencia: number;
  veiculo_id: string | null;
  motorista_id: string | null;
  sequencia_veiculo: number | null;
  cliente_nome: string;
  cidade: string | null;
  uf: string | null;
  latitude: number | null;
  longitude: number | null;
  geo_status: string;
  geo_fonte: string | null;
  geo_precisao_m: number | null;
  geo_motivo: string | null;
  status: string;
  google_check_status: string;
  google_check_bloqueio: boolean;
  entrada: Record<string, unknown> | null;
  pedidos: Array<{
    order_id: string;
    numero: number;
    status: string;
    total_cents: number;
    separado_em: string | null;
  }>;
};
type CargaResposta = {
  id: string;
  rota_versao: number;
  rota_versao_publicada: number | null;
  rota_publicada_em: string | null;
  rota_versao_confirmada: number | null;
  rotas: Array<Record<string, unknown>>;
  ultima_posicao: Record<string, unknown> | null;
  paradas: ParadaResposta[];
  google_checks: { gate: { liberado: boolean; bloqueios: unknown[] } };
  contagens: Record<string, number>;
  excecoes: ExcecaoResposta[];
};

type ConsultaFake = {
  select: string;
  eqs: unknown[][];
  ins: unknown[][];
  ors: { expr: string; opcoes?: unknown }[];
};
type ResultadoOuFn = Resultado | ((consulta: ConsultaFake) => Resultado);

function fakeSupabase(porTabela: Record<string, ResultadoOuFn>) {
  const chamadas: Chamada[] = [];
  const cliente = {
    from(tabela: string) {
      const q: Record<string, unknown> = {};
      const consulta: ConsultaFake = { select: "", eqs: [], ins: [], ors: [] };
      const resultado = (): Resultado => {
        const r = porTabela[tabela];
        if (typeof r === "function") return r(consulta);
        return r ?? { data: [], count: null, error: null };
      };
      q.select = (...args: unknown[]) => {
        chamadas.push({ tabela, metodo: "select", args });
        consulta.select = String(args[0] ?? "");
        return q;
      };
      q.eq = (...args: unknown[]) => {
        chamadas.push({ tabela, metodo: "eq", args });
        consulta.eqs.push(args);
        return q;
      };
      q.in = (...args: unknown[]) => {
        chamadas.push({ tabela, metodo: "in", args });
        consulta.ins.push(args);
        return q;
      };
      q.or = (...args: unknown[]) => {
        chamadas.push({ tabela, metodo: "or", args });
        const opcoes =
          args[1] && typeof args[1] === "object" ? (args[1] as Record<string, unknown>) : undefined;
        consulta.ors.push({ expr: String(args[0] ?? ""), opcoes });
        return q;
      };
      for (const metodo of ["order", "gte", "lte", "range"]) {
        q[metodo] = (...args: unknown[]) => {
          chamadas.push({ tabela, metodo, args });
          return q;
        };
      }
      q.then = (resolve: (v: unknown) => unknown, reject?: (e: unknown) => unknown) => {
        const r = resultado();
        return Promise.resolve({ data: r.data, count: r.count ?? null, error: r.error ?? null }).then(
          resolve,
          reject,
        );
      };
      return q;
    },
  };
  return { cliente, chamadas };
}

function fixture(over: Partial<Record<string, Resultado>> = {}) {
  const agora = Date.now();
  const criada = new Date(agora - 60 * 60_000).toISOString();
  const atualizada = new Date(agora - 5 * 60_000).toISOString();
  const tabelas: Record<string, Resultado> = {
    shipments: {
      data: [
        {
          id: S1,
          numero: 101,
          status: "em_rota",
          placa: "ABC1D23",
          veiculo_tipo: "van",
          motorista_nome: "João",
          created_at: criada,
          updated_at: atualizada,
          started_at: criada,
          finished_at: null,
          rota_versao: 3,
          rota_versao_confirmada: 3,
          rota_confirmada_em: atualizada,
          rota_geojson: { geometria: [[-50.39, -26.17], [-50.4, -26.18]] },
          rota_em: criada,
          distancia_m: 12400,
          duracao_s: 1800,
        },
        {
          id: S2,
          numero: 102,
          status: "montando",
          placa: null,
          veiculo_tipo: null,
          motorista_nome: null,
          created_at: criada,
          updated_at: atualizada,
          started_at: null,
          finished_at: null,
          rota_versao: 0,
          rota_versao_confirmada: null,
          rota_confirmada_em: null,
          rota_geojson: null,
          rota_em: null,
          distancia_m: null,
          duracao_s: null,
        },
      ],
      count: 2,
      error: null,
    },
    shipment_orders: {
      data: [
        {
          id: IT1,
          shipment_id: S1,
          order_id: O1,
          sequencia: 1,
          status: "na_carga",
          separado_em: criada,
          entregue_em: null,
          motivo: null,
          veiculo_id: VEI1,
          motorista_id: MOT1,
          sequencia_veiculo: 1,
          janela_inicio: null,
          janela_fim: null,
          destination_id: D1,
        },
        {
          id: IT3,
          shipment_id: S1,
          order_id: O3,
          sequencia: 2,
          status: "em_atendimento",
          separado_em: criada,
          entregue_em: null,
          motivo: null,
          veiculo_id: VEI1,
          motorista_id: MOT1,
          sequencia_veiculo: 1,
          janela_inicio: null,
          janela_fim: null,
          destination_id: D1,
        },
        {
          id: IT2,
          shipment_id: S2,
          order_id: O2,
          sequencia: 1,
          status: "na_carga",
          separado_em: null,
          entregue_em: null,
          motivo: null,
          veiculo_id: null,
          motorista_id: null,
          sequencia_veiculo: null,
          janela_inicio: null,
          janela_fim: null,
          destination_id: D2,
        },
      ],
    },
    commercial_orders: {
      data: [
        {
          id: O1,
          numero: 1001,
          cliente_nome: "Cliente A",
          contact_id: C1,
          endereco_entrega: "Rua X, 100 - Centro, Canoinhas/SC",
          total_cents: 12990,
        },
        {
          id: O3,
          numero: 1003,
          cliente_nome: "Cliente A",
          contact_id: C1,
          endereco_entrega: "Rua X, 100 - Centro, Canoinhas/SC",
          total_cents: 5000,
        },
        {
          id: O2,
          numero: 1002,
          cliente_nome: "Cliente B",
          contact_id: C2,
          endereco_entrega: "Rua Y, 20 - Centro, Mafra/SC",
          total_cents: 7000,
        },
      ],
    },
    contacts: {
      data: [
        {
          id: C1,
          display_name: "Contato A",
          name: "Cliente A",
          phone_number: "41999990001",
          logradouro: "Rua X",
          numero_end: "100",
          complemento: null,
          bairro: "Centro",
          cidade: "Canoinhas",
          uf: "SC",
          cep: null,
          latitude: null,
          longitude: null,
          geo_status: "ok",
          geo_fonte: "nominatim:numero",
        },
        {
          id: C2,
          display_name: "Contato B",
          name: "Cliente B",
          phone_number: null,
          logradouro: "Rua Y",
          numero_end: "20",
          complemento: null,
          bairro: "Centro",
          cidade: "Mafra",
          uf: "SC",
          cep: null,
          latitude: null,
          longitude: null,
          geo_status: "pendente",
          geo_fonte: null,
        },
      ],
    },
    shipment_destinations: {
      data: [
        {
          id: D1,
          endereco: "Rua X, 100 - Centro, Canoinhas/SC",
          numero: "100",
          complemento: null,
          bairro: "Centro",
          cidade: "Canoinhas",
          uf: "SC",
          cep: null,
          latitude: -26.17,
          longitude: -50.39,
          geo_status: "ok",
          geo_fonte: "nominatim:numero",
          geo_precisao_m: 12.5,
          entrada_id: E1,
          entrada_confirmada_em: criada,
        },
        {
          id: D2,
          endereco: "Rua Y, 20 - Centro, Mafra/SC",
          numero: "20",
          complemento: null,
          bairro: "Centro",
          cidade: "Mafra",
          uf: "SC",
          cep: null,
          latitude: null,
          longitude: null,
          geo_status: "pendente",
          geo_fonte: null,
          geo_precisao_m: null,
          entrada_id: null,
          entrada_confirmada_em: null,
        },
      ],
    },
    endereco_entradas: {
      data: [
        {
          id: E1,
          referencia: "portão azul",
          marcado_em: criada,
          confirmacoes: 2,
          confirmado_em: null,
        },
      ],
    },
    shipment_destination_google_checks: {
      data: [
        {
          id: "check-1",
          organization_id: ORG,
          shipment_id: S1,
          shipment_order_id: IT1,
          destination_id: D1,
          status: "confirmado",
          empresa_consultada: "Empresa A",
          endereco_consultado: "Rua X, 100",
          consulta: "Empresa A Rua X 100",
          resultado_nome: "Empresa A Ltda",
          latitude_google: -26.17,
          longitude_google: -50.39,
          fonte: "Google Maps",
          url_ref: "https://www.google.com/maps/place/empresa-a",
          evidencia_path: "Shared/check/empresa-a.png",
          evidencia_sha256: "a".repeat(64),
          checked_at: criada,
          checked_by: "operador",
          justificativa_excecao: null,
          versao: 1,
          criado_em: criada,
          atualizado_em: criada,
        },
      ],
    },
    shipment_route_versions: {
      data: [
        {
          id: "versao-1",
          shipment_id: S1,
          versao: 3,
          algoritmo: "confirmacao-manual",
          veiculos: [
            {
              veiculo_id: VEI1,
              placa: "ABC1D23",
              motorista_nome: "João",
              geometria: [[-50.39, -26.17], [-50.4, -26.18]],
              distancia_m: 12400,
              duracao_s: 1800,
            },
          ],
          distancia_m: 12400,
          duracao_s: 1800,
          tempo_execucao_ms: 10,
          criado_em: criada,
        },
      ],
    },
    shipment_proofs: {
      data: [{ id: "prova-1", shipment_id: S1, order_id: O1 }],
    },
    shipment_positions: {
      data: [
        {
          id: "pos-2",
          shipment_id: S1,
          latitude: -26.17,
          longitude: -50.39,
          precisao_m: 12.5,
          em: atualizada,
        },
        {
          id: "pos-1",
          shipment_id: S1,
          latitude: -26.1,
          longitude: -50.3,
          precisao_m: 30,
          em: criada,
        },
      ],
    },
    ...over,
  };
  return tabelas;
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(requireRole).mockResolvedValue({
    ok: true,
    user: { id: "u1" },
    org: { orgId: ORG },
  } as never);
});

async function chamar(url = "") {
  const { GET } = await import("./route");
  return GET(new NextRequest(`http://localhost/api/v1/shipments/mapa${url}`));
}

describe("GET /api/v1/shipments/mapa — leitura viewer e payload", () => {
  it("viewer lê: paradas agrupadas, gate, contagens, posição, rotas e exceções", async () => {
    const { cliente, chamadas } = fakeSupabase(fixture());
    vi.mocked(createClient).mockResolvedValue(cliente as never);

    const res = await chamar();
    expect(res.status).toBe(200);
    expect(requireRole).toHaveBeenCalledWith(
      "viewer",
      expect.objectContaining({ resource: "shipments" }),
    );

    const corpo = (await res.json()) as {
      data: {
        cargas: CargaResposta[];
        gps_sem_sinal_minutos: number;
        gerado_em: string;
      };
      meta: Record<string, unknown>;
    };
    expect(corpo.meta).toEqual({
      total: 2,
      pagina: 1,
      limite: 50,
      tem_mais: false,
      truncada: false,
    });
    expect(typeof corpo.data.gerado_em).toBe("string");
    expect(corpo.data.cargas).toHaveLength(2);

    const s1 = corpo.data.cargas.find((c) => c.id === S1)!;
    const s2 = corpo.data.cargas.find((c) => c.id === S2)!;

    // C6: trabalho × publicada separados; ponteiro da F3 ainda é null.
    expect(s1.rota_versao).toBe(3);
    expect(s1.rota_versao_publicada).toBeNull();
    expect(s1.rota_publicada_em).toBeNull();
    expect(s1.rota_versao_confirmada).toBe(3);
    expect(s1.rotas).toEqual([
      {
        veiculo_id: VEI1,
        placa: "ABC1D23",
        motorista_nome: "João",
        geometria: [[-50.39, -26.17], [-50.4, -26.18]],
        distancia_m: 12400,
        duracao_s: 1800,
        versao: 3,
        publicada: null,
        origem: "distribuicao_ativa",
      },
    ]);
    expect(s1.ultima_posicao).toEqual({
      latitude: -26.17,
      longitude: -50.39,
      precisao_m: 12.5,
      em: expect.any(String),
    });

    // Dois pedidos no mesmo destino/cliente = UMA parada, status dos itens.
    expect(s1.paradas).toHaveLength(1);
    expect(s1.paradas[0]).toMatchObject({
      chave: `${C1}::Rua X, 100 - Centro, Canoinhas/SC`,
      destination_id: D1,
      shipment_order_ids: [IT1, IT3],
      sequencia: 1,
      veiculo_id: VEI1,
      motorista_id: MOT1,
      sequencia_veiculo: 1,
      cliente_nome: "Contato A",
      cidade: "Canoinhas",
      uf: "SC",
      latitude: -26.17,
      longitude: -50.39,
      geo_status: "ok",
      geo_fonte: "nominatim:numero",
      geo_precisao_m: 12.5,
      status: "em_atendimento",
      google_check_status: "confirmado",
      google_check_bloqueio: false,
      entrada: {
        id: E1,
        referencia: "portão azul",
        confirmacoes: 2,
      },
    });
    expect(s1.paradas[0]!.pedidos).toEqual([
      {
        order_id: O1,
        numero: 1001,
        status: "na_carga",
        total_cents: 12990,
        separado_em: expect.any(String),
      },
      {
        order_id: O3,
        numero: 1003,
        status: "em_atendimento",
        total_cents: 5000,
        separado_em: expect.any(String),
      },
    ]);
    // `pedidos[].status` é de shipment_orders; nunca o status comercial.
    expect(JSON.stringify(s1.paradas[0]!.pedidos)).not.toContain("expedido");

    expect(s1.google_checks.gate).toMatchObject({
      liberado: true,
      total: 1,
      confirmados: 1,
      pendentes: 0,
      bloqueios: [],
    });
    expect(s1.contagens).toEqual({
      paradas: 1,
      pedidos: 2,
      separadas: 2,
      pendentes: 2,
      entregues: 0,
      devolvidas: 0,
      com_comprovante: 1,
      google_checks_bloqueados: 0,
    });

    // Carga montando sem coordenada: parada permanece sem pino inventado.
    expect(s2.rotas).toEqual([]);
    expect(s2.rota_versao_publicada).toBeNull();
    expect(s2.paradas).toHaveLength(1);
    expect(s2.paradas[0]).toMatchObject({
      destination_id: D2,
      latitude: null,
      longitude: null,
      geo_status: "pendente",
      google_check_status: "pendente",
      google_check_bloqueio: true,
    });
    expect(s2.paradas[0]!.geo_motivo).toBeTruthy();
    expect(s2.google_checks.gate.liberado).toBe(false);
    expect(s2.google_checks.gate.bloqueios).toHaveLength(1);
    expect(s2.contagens).toMatchObject({
      paradas: 1,
      pedidos: 1,
      separadas: 0,
      pendentes: 1,
      com_comprovante: 0,
      google_checks_bloqueados: 1,
    });
    expect(s2.ultima_posicao).toBeNull();
    // C1: exceções derivadas da chamada única a calcularExcecoesDoDespacho.
    expect(s2.excecoes).toContainEqual(
      expect.objectContaining({
        chave: "sem_motorista_veiculo",
        rotulo: "Sem motorista",
        urgente: false,
      }),
    );
    expect(s2.excecoes).toContainEqual(
      expect.objectContaining({ chave: "sem_localizacao", urgente: true }),
    );
    for (const ex of s2.excecoes) {
      expect(Object.keys(ex).sort()).toEqual(["chave", "rotulo", "urgente"]);
    }

    // C7: toda tabela tocada filtra a organização; nenhum RPC/service role.
    const tabelasTocadas = [...new Set(chamadas.map((c) => c.tabela))];
    for (const tabela of tabelasTocadas) {
      expect(
        chamadas.some(
          (c) =>
            c.tabela === tabela &&
            c.metodo === "eq" &&
            c.args[0] === "organization_id" &&
            c.args[1] === ORG,
        ),
        `${tabela} sem .eq("organization_id", org)`,
      ).toBe(true);
    }
    expect(tabelasTocadas).toEqual(
      expect.arrayContaining([
        "shipments",
        "shipment_orders",
        "commercial_orders",
        "shipment_destinations",
        "contacts",
        "endereco_entradas",
        "shipment_destination_google_checks",
        "shipment_route_versions",
        "shipment_proofs",
        "shipment_positions",
      ]),
    );
    expect(tabelasTocadas).not.toContain("rpc");
    expect(chamadas.some((c) => /audit/.test(c.tabela))).toBe(false);
  });

  it("corte explícito: total pós-filtro antes do limite, tem_mais e truncada", async () => {
    const { cliente, chamadas } = fakeSupabase(
      fixture({
        shipments: {
          data: (fixture().shipments!.data as unknown[]).slice(0, 1),
          count: 250,
          error: null,
        },
      }),
    );
    vi.mocked(createClient).mockResolvedValue(cliente as never);

    const res = await chamar(
      "?status=em_rota,montando&cidade=Canoinhas&equipe=ABC&de=2026-12-25&ate=2026-12-25&pagina=2&limite=100",
    );
    expect(res.status).toBe(200);
    const corpo = (await res.json()) as {
      data: { cargas: unknown[] };
      meta: Record<string, unknown>;
    };
    expect(corpo.data.cargas).toHaveLength(1);
    expect(corpo.meta).toMatchObject({
      total: 250,
      pagina: 2,
      limite: 100,
      tem_mais: true,
      truncada: true,
    });

    const select = chamadas.find((c) => c.tabela === "shipments" && c.metodo === "select");
    expect(select?.args[0]).toContain("shipment_orders!inner(");
    expect(select?.args[0]).toContain("shipment_destinations!inner(cidade)");

    expect(chamadas).toContainEqual({
      tabela: "shipments",
      metodo: "in",
      args: ["status", ["em_rota", "montando"]],
    });
    expect(chamadas).toContainEqual({
      tabela: "shipments",
      metodo: "gte",
      args: ["created_at", "2026-12-25T00:00:00.000Z"],
    });
    expect(chamadas).toContainEqual({
      tabela: "shipments",
      metodo: "lte",
      args: ["created_at", "2026-12-25T23:59:59.999Z"],
    });
    expect(chamadas).toContainEqual({
      tabela: "shipments",
      metodo: "range",
      args: [100, 199],
    });
    // Cidade usa `referencedTable` no recurso embutido — nunca caminho
    // pontilhado dentro de `or=(...)` (PGRST100 no PostgREST 16).
    expect(chamadas).toContainEqual({
      tabela: "shipments",
      metodo: "or",
      args: ["cidade.ilike.%Canoinhas%", { referencedTable: "shipment_orders.shipment_destinations" }],
    });
    const ors = chamadas
      .filter((c) => c.tabela === "shipments" && c.metodo === "or")
      .map((c) => String(c.args[0]));
    expect(ors).toContain("motorista_nome.ilike.%ABC%,placa.ilike.%ABC%");
    for (const expr of ors) {
      expect(expr).not.toContain("shipment_orders.");
      expect(expr).not.toContain("commercial_orders.");
    }
  });

  it("busca usa duas cláusulas por termo (carga × cliente) com referencedTable, sem caminho pontilhado", async () => {
    const base = fixture();
    const cargasCompletas = base.shipments!.data as unknown as Record<string, unknown>[];
    const s1 = cargasCompletas.find((c) => c.id === S1)!;
    const s2 = cargasCompletas.find((c) => c.id === S2)!;
    const { cliente, chamadas } = fakeSupabase({
      ...base,
      shipments: (consulta) => {
        if (consulta.select.startsWith("id, created_at")) {
          const ehCliente = consulta.ors.some((o) => {
            const opcoes = o.opcoes as { referencedTable?: unknown } | undefined;
            return opcoes?.referencedTable === "shipment_orders.commercial_orders";
          });
          if (ehCliente) {
            return { data: [{ id: S2, created_at: s2.created_at }], error: null };
          }
          return { data: [{ id: S1, created_at: s1.created_at }], error: null };
        }
        const idsPedidos = consulta.ins.find((a) => a[0] === "id")?.[1] as string[] | undefined;
        const dados = idsPedidos
          ? cargasCompletas.filter((c) => idsPedidos.includes(String(c.id)))
          : cargasCompletas;
        return { data: dados, count: dados.length, error: null };
      },
    });
    vi.mocked(createClient).mockResolvedValue(cliente as never);

    const res = await chamar("?busca=123&limite=50");
    expect(res.status).toBe(200);
    const corpo = (await res.json()) as {
      data: { cargas: Array<{ id: string }> };
      meta: Record<string, unknown>;
    };
    expect(corpo.data.cargas.map((c) => c.id).sort()).toEqual([S1, S2].sort());
    expect(corpo.meta).toMatchObject({ total: 2, pagina: 1, limite: 50, tem_mais: false });

    const orsDaBusca = chamadas.filter((c) => c.tabela === "shipments" && c.metodo === "or");
    // Cláusula top-level: placa/motorista/número, sem o cliente acoplado.
    const topLevel = orsDaBusca.find((c) => String(c.args[0]).includes("placa.ilike.%123%"));
    expect(topLevel).toBeDefined();
    expect(String(topLevel?.args[0])).toBe(
      "placa.ilike.%123%,motorista_nome.ilike.%123%,numero.eq.123",
    );
    expect(JSON.stringify(topLevel?.args[0])).not.toContain("cliente_nome");
    // Cláusula do cliente no recurso embutido, via referencedTable.
    expect(orsDaBusca).toContainEqual({
      tabela: "shipments",
      metodo: "or",
      args: ["cliente_nome.ilike.%123%", { referencedTable: "shipment_orders.commercial_orders" }],
    });
    for (const chamada of orsDaBusca) {
      expect(String(chamada.args[0])).not.toContain("shipment_orders.");
      expect(String(chamada.args[0])).not.toContain("commercial_orders.");
      expect(String(chamada.args[0])).not.toContain("shipment_destinations.");
    }
    // A página é buscada por `.in("id", idsDaPagina)` em lote e com org.
    expect(chamadas).toContainEqual({
      tabela: "shipments",
      metodo: "in",
      args: ["id", expect.arrayContaining([S1, S2])],
    });
  });

  it("filtro sem resultado devolve lista vazia (não erro), com meta zerada", async () => {
    const { cliente } = fakeSupabase(fixture({ shipments: { data: [], count: 0, error: null } }));
    vi.mocked(createClient).mockResolvedValue(cliente as never);
    const res = await chamar("?cidade=Nenhuma");
    expect(res.status).toBe(200);
    const corpo = (await res.json()) as { data: { cargas: unknown[] }; meta: Record<string, unknown> };
    expect(corpo.data.cargas).toEqual([]);
    expect(corpo.meta).toMatchObject({ total: 0, tem_mais: false, truncada: false });
  });
});

describe("GET /api/v1/shipments/mapa — validação (422)", () => {
  beforeEach(() => {
    vi.mocked(createClient).mockResolvedValue(fakeSupabase(fixture()).cliente as never);
  });

  it.each([
    ["status inválido", "?status=concluida"],
    ["status desconhecido", "?status=qualquer"],
    ["de > ate", "?de=2026-12-26&ate=2026-12-25"],
    ["data inválida", "?de=2026-02-31"],
    ["limite acima de 200", "?limite=201"],
    ["pagina zero", "?pagina=0"],
  ])("%s → 422 validation_failed", async (_nome, url) => {
    const res = await chamar(url);
    expect(res.status).toBe(422);
    const corpo = (await res.json()) as { error: { code: string; message: string } };
    expect(corpo.error.code).toBe("validation_failed");
    expect(createClient).not.toHaveBeenCalled();
  });

  it("erro de leitura → 500 sem payload", async () => {
    const { cliente } = fakeSupabase(
      fixture({ shipments: { data: null, count: null, error: { message: "boom" } } }),
    );
    vi.mocked(createClient).mockResolvedValue(cliente as never);
    const res = await chamar();
    expect(res.status).toBe(500);
    const corpo = (await res.json()) as { error: { code: string } };
    expect(corpo.error.code).toBe("internal_error");
  });
});

describe("precedência da rota estática `mapa` sobre `[id]`", () => {
  const raiz = process.cwd();

  it("`app/api/v1/shipments/mapa/route.ts` existe com GET estático ao lado de `[id]`", () => {
    const estatica = join(raiz, "app/api/v1/shipments/mapa/route.ts");
    const dinamica = join(raiz, "app/api/v1/shipments/[id]/route.ts");
    expect(existsSync(estatica)).toBe(true);
    expect(existsSync(dinamica)).toBe(true);

    const fonteEstatica = readFileSync(estatica, "utf8");
    const fonteDinamica = readFileSync(dinamica, "utf8");
    // A estática não aceita params/id de rota: `/shipments/mapa` resolve nela,
    // e não em `/shipments/[id]` (que lê `params.id`).
    expect(fonteEstatica).toMatch(/export async function GET\(/);
    expect(fonteEstatica).not.toMatch(/params\s*:\s*Promise<\{\s*id/);
    expect(fonteDinamica).toMatch(/params:\s*Promise<\{\s*id/);
    // Nenhum diretório dinâmico concorrente com nome `mapa` ou `[id]/mapa`.
    expect(existsSync(join(raiz, "app/api/v1/shipments/[id]/mapa/route.ts"))).toBe(false);
  });
});
