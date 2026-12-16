/**
 * A ROTA — NÃO SÓ A FUNÇÃO — ORDENA POR DISTÂNCIA A PARTIR DA BASE.
 *
 * O #1137 provou a função `ordenarPorDistanciaDaBase` isolada; o QA apontou
 * que nada impedia a ROTA de voltar ao vizinho mais próximo mantendo a suíte
 * verde. Este teste chama `POST /rota/otimizar` com uma carga de 4 paradas,
 * base na origem, e mede a distância haversine da sequência devolvida.
 *
 * O caso é desenhado para o vizinho mais próximo produzir uma ordem NÃO
 * monotônica (A e C quase empatados de lados opostos; B perto de A; D longe).
 * Se a rota regredir para NN, o teste reprova — é a mutação que o PR mostra.
 */
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { fail } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { ROLE_RANK, type AuthUser, type Role } from "@/lib/auth/types";
import { haversineM } from "@/lib/rotas/roteamento";
import { createClient } from "@/lib/supabase/server";
import { carregarCargaComParadas } from "@/app/api/v1/shipments/[id]/rota/_carga";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/rotas/geocodificacao", () => ({ geocodificarEndereco: vi.fn() }));
vi.mock("@/app/api/v1/shipments/[id]/rota/_carga", () => ({ carregarCargaComParadas: vi.fn() }));
vi.mock("@/lib/rotas/osrm", () => ({
  OsmrmProvider: class {
    async rota(pontos: Array<{ lat: number; lng: number }>) {
      return {
        distanciaM: 1000 * Math.max(0, pontos.length - 1),
        duracaoS: 120 * Math.max(0, pontos.length - 1),
        geometria: pontos.map((p) => [p.lng, p.lat]),
        provedor: "osrm",
        ruas: true,
      };
    }
  },
  otimizarComFallback: async (
    provider: { rota: (p: unknown) => Promise<unknown> },
    pontos: unknown,
  ) => provider.rota(pontos),
}));

const ORG = "22222222-2222-4222-8222-222222222222";
const ANA = "11111111-1111-4111-8111-111111111111";
const CARGA = "33333333-3333-4333-8333-333333333333";
const BASE = { lat: 0, lng: 0 };

/**
 * Base em 0,0; distâncias TODAS distintas: A 1.001 m, C 1.112 m, B 1.890 m,
 * D 3.336 m. A e B estão no mesmo eixo (B fica 0,8 km de A), e C no lado
 * oposto. O vizinho mais próximo vai A→B→D→C (C 1.112 m por último), então a
 * mutação reprova; mas a ordem radial não depende de empate.
 */
const PONTOS = [
  { chave: "A", lat: 0.009, lng: 0 },
  { chave: "B", lat: 0.017, lng: 0 },
  { chave: "C", lat: -0.01, lng: 0 },
  { chave: "D", lat: 0.03, lng: 0 },
];

function banco() {
  const proto: Record<string, unknown> = {
    __tabela: "",
    __filtros: {},
    select() {
      return this;
    },
    eq(this: Record<string, unknown>, coluna: string, valor: unknown) {
      (this.__filtros as Record<string, unknown>)[coluna] = valor;
      return this;
    },
    in(this: Record<string, unknown>) {
      return this;
    },
    order(this: Record<string, unknown>) {
      return this;
    },
    then(this: Record<string, unknown>, ok: (v: unknown) => void) {
      const linhas = this.__tabela === "shipment_destinations" ? destinos : [];
      return Promise.resolve({ data: linhas, error: null }).then(ok);
    },
  };
  const destinos = PONTOS.map((p, i) => ({
    id: `dddddddd-dddd-4ddd-8ddd-${String(i + 1).padStart(12, "0")}`,
    organization_id: ORG,
    chave: p.chave,
    recuperacao_status: "nao_tentada",
    latitude: p.lat,
    longitude: p.lng,
    geo_status: "ok",
  }));
  return {
    from: (tabela: string) => {
      const cadeia = Object.create(proto);
      cadeia.__tabela = tabela;
      cadeia.__filtros = {};
      return cadeia;
    },
  };
}

function sessao() {
  const user: AuthUser = {
    id: ANA,
    email: "ana@example.com",
    full_name: "Ana",
    avatar_url: null,
    is_platform_admin: false,
    idioma: "pt-BR" as const,
    organizations: [{ organization_id: ORG, organization_name: "Org", role: "manager" as const }],
  };
  vi.mocked(requireRole).mockImplementation(async (min: Role) =>
    ROLE_RANK["manager"] >= ROLE_RANK[min]
      ? { ok: true, user, org: { orgId: ORG, name: "Org", role: "manager" as const } }
      : { ok: false, response: fail("forbidden_role", "no.", 403, {}) },
  );
}

const carga = {
  id: CARGA,
  numero: 60,
  status: "montando",
  placa: null,
  veiculo_tipo: null,
  motorista_nome: null,
  origem_endereco: "Base",
  origem_lat: BASE.lat,
  origem_lng: BASE.lng,
  retornar_origem: false,
  tempo_parada_min: 10,
  distancia_m: null,
  duracao_s: null,
  rota_geojson: null,
  rota_em: null,
  rota_versao: 1,
  started_at: null,
  finished_at: null,
};

function parada(p: { chave: string; lat: number | null; lng: number | null }) {
  return {
    chave: p.chave,
    contact_id: null,
    cliente: `Cliente ${p.chave}`,
    fone: null,
    endereco: "Rua X, 1",
    latitude: p.lat,
    longitude: p.lng,
    geo_status: p.lat != null ? "ok" : "pendente",
    geo_fonte: p.lat != null ? "nominatim:numero" : null,
    pedidos: [],
    itens: [],
    total_cents: 0,
    janela_inicio: null,
    janela_fim: null,
    janela_conflito: false,
    veiculo_id: null,
    motorista_id: null,
    sequencia_veiculo: null,
    destination_id: `dddddddd-dddd-4ddd-8ddd-${String(
      PONTOS.findIndex((x) => x.chave === p.chave) + 1,
    ).padStart(12, "0")}`,
  };
}

async function chamar(corpo: unknown) {
  const { POST } = await import("@/app/api/v1/shipments/[id]/rota/otimizar/route");
  const req = new NextRequest(`http://x/api/v1/shipments/${CARGA}/rota/otimizar`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(corpo),
  });
  return POST(req, { params: Promise.resolve({ id: CARGA }) });
}

beforeEach(() => {
  vi.clearAllMocks();
  sessao();
  vi.mocked(createClient).mockReturnValue(banco() as never);
  vi.mocked(carregarCargaComParadas).mockResolvedValue({
    ...GOOGLE_CHECKS_OK,
    carga: carga as never,
    itens: [],
    paradas: PONTOS.map(parada) as never,
  });
});

const GOOGLE_CHECKS_OK = {
  google_checks: {
    gate: {
      liberado: true,
      total: 0,
      confirmados: 0,
      sem_ficha_google: 0,
      divergentes: 0,
      erros: 0,
      pendentes: 0,
      bloqueios: [],
    },
    checks: [],
  },
};

describe("POST /rota/otimizar — distância a partir da base", () => {
  it("4 paradas: ordem radial não-decrescente, com os valores", async () => {
    const res = await chamar({ modo: "distancia" });
    expect(res.status).toBe(200);
    const corpo = (await res.json()) as { data: { ordem: string[]; modo: string } };
    expect(corpo.data.modo).toBe("distancia");

    const coords = new Map(PONTOS.map((p) => [p.chave, p]));
    const distancias = corpo.data.ordem.map((chave) => {
      const p = coords.get(chave)!;
      return haversineM(BASE, p);
    });
    // A prova é a PROPRIEDADE, não a ordem de digitação do fixture: a
    // distância radial não cai em nenhum passo e nenhuma parada some/duplica.
    for (let i = 1; i < distancias.length; i += 1) {
      expect(
        distancias[i]!,
        `parada ${corpo.data.ordem[i]} (${distancias[i]!.toFixed(1)} m) veio depois de ${corpo.data.ordem[i - 1]} (${distancias[i - 1]!.toFixed(1)} m)`,
      ).toBeGreaterThanOrEqual(distancias[i - 1]!);
    }
    expect(new Set(corpo.data.ordem)).toEqual(new Set(PONTOS.map((p) => p.chave)));
    expect(corpo.data.ordem).toHaveLength(PONTOS.length);
    // Com distâncias DISTINTAS, a sequência exata é determinística:
    // A 1001 → C 1112 → B 1890 → D 3336.
    expect(corpo.data.ordem).toEqual(["A", "C", "B", "D"]);
  });

  it("input embaralhado não muda a ordem radial", async () => {
    // O QA mandou [B,C,A,D]; sem empate, a saída continua [A,C,B,D]. Se alguém
    // voltar a ordenar pelo índice do input, este caso reprova.
    const embaralhado = [PONTOS[1]!, PONTOS[2]!, PONTOS[0]!, PONTOS[3]!];
    vi.mocked(carregarCargaComParadas).mockResolvedValue({
      ...GOOGLE_CHECKS_OK,
      carga: carga as never,
      itens: [],
      paradas: embaralhado.map(parada) as never,
    });
    const res = await chamar({ modo: "distancia" });
    expect(res.status).toBe(200);
    const corpo = (await res.json()) as { data: { ordem: string[] } };
    const coords = new Map(PONTOS.map((p) => [p.chave, p]));
    const distancias = corpo.data.ordem.map((chave) => haversineM(BASE, coords.get(chave)!));
    for (let i = 1; i < distancias.length; i += 1) {
      expect(distancias[i]!).toBeGreaterThanOrEqual(distancias[i - 1]!);
    }
    expect(corpo.data.ordem).toEqual(["A", "C", "B", "D"]);
  });

  it("sem base, 422 e nenhuma ordem gravada", async () => {
    vi.mocked(carregarCargaComParadas).mockResolvedValue({
      ...GOOGLE_CHECKS_OK,
      carga: { ...carga, origem_lat: null, origem_lng: null, origem_endereco: null } as never,
      itens: [],
      paradas: PONTOS.map(parada) as never,
    });
    const res = await chamar({ modo: "distancia" });
    expect(res.status).toBe(422);
    const corpo = (await res.json()) as { error?: { message?: string } };
    expect(corpo.error?.message).toContain("precisa da origem");
  });

  it("parada sem coordenada fica em nao_roteirizaveis e não some da resposta", async () => {
    const semPino = { chave: "E", lat: null, lng: null };
    vi.mocked(carregarCargaComParadas).mockResolvedValue({
      ...GOOGLE_CHECKS_OK,
      carga: carga as never,
      itens: [],
      paradas: [...PONTOS.map(parada), parada(semPino)] as never,
    });
    const res = await chamar({ modo: "distancia" });
    expect(res.status).toBe(200);
    const corpo = (await res.json()) as {
      data: { ordem: string[]; nao_roteirizaveis: string[] };
    };
    expect(corpo.data.nao_roteirizaveis).toContain("E");
    expect(corpo.data.ordem).not.toContain("E");
    expect(corpo.data.ordem).toHaveLength(4);
  });
});
