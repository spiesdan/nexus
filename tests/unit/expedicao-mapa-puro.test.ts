/**
 * MAPA (B1-1) — regras puras que não podem derivar.
 *
 * A rota é coberta em `app/api/v1/shipments/mapa/route.test.ts`; aqui ficam as
 * decisões que o payload expõe: status da parada derivado dos pedidos, rotas
 * sem confundir distribuição ativa com publicação e a entrada da parada.
 */
import { describe, expect, it } from "vitest";

import { entradaDaParadaDoMapa, montarRotasDoMapa, statusDaParada } from "@/lib/expedicao/mapa";

const CARGA = {
  placa: "ABC1D23",
  motorista_nome: "João",
  rota_geojson: { geometria: [[-50.39, -26.17], [-50.4, -26.18]] },
  rota_versao: 3,
  distancia_m: 12400,
  duracao_s: 1800,
};

describe("statusDaParada — derivado dos shipment_orders", () => {
  it("todos entregues → entregue; alguém no portão → em_atendimento", () => {
    expect(statusDaParada(["entregue", "entregue"])).toBe("entregue");
    expect(statusDaParada(["entregue", "em_atendimento"])).toBe("em_atendimento");
  });

  it("devolução marcada; em rota/parcial em rota; nada disso → na_carga", () => {
    expect(statusDaParada(["devolvido", "entregue"])).toBe("devolvido");
    expect(statusDaParada(["em_rota", "na_carga"])).toBe("em_rota");
    expect(statusDaParada(["entregue", "na_carga"])).toBe("em_rota");
    expect(statusDaParada(["na_carga"])).toBe("na_carga");
  });
});

describe("montarRotasDoMapa — ativa × publicada (C6)", () => {
  it("snapshot ativo: uma entrada por veículo, origem distribuicao_ativa", () => {
    const rotas = montarRotasDoMapa({
      carga: CARGA,
      versaoAtiva: {
        id: "v1",
        shipment_id: "s1",
        versao: 4,
        veiculos: [
          {
            veiculo_id: "vei1",
            placa: "ABC1D23",
            motorista_nome: "João",
            geometria: [[-50.1, -26.1]],
            distancia_m: 1000,
            duracao_s: 120,
          },
          { veiculo_id: null, placa: "XYZ9K88", motorista_nome: "Ana", distancia_m: 500 },
        ],
        distancia_m: 1500,
        duracao_s: 300,
      },
      rotaVersaoPublicada: null,
    });
    expect(rotas).toHaveLength(2);
    expect(rotas[0]).toMatchObject({
      veiculo_id: "vei1",
      placa: "ABC1D23",
      motorista_nome: "João",
      geometria: [[-50.1, -26.1]],
      versao: 4,
      publicada: null,
      origem: "distribuicao_ativa",
    });
    // Sem geometria no snapshot não inventa linha; o veículo continua listado.
    expect(rotas[1]).toMatchObject({ veiculo_id: null, geometria: null, publicada: null });
  });

  it("sem snapshot ativo com veículos, cai na geometria da carga (rota_geojson)", () => {
    const rotas = montarRotasDoMapa({
      carga: CARGA,
      versaoAtiva: null,
      rotaVersaoPublicada: null,
    });
    expect(rotas).toEqual([
      {
        veiculo_id: null,
        placa: "ABC1D23",
        motorista_nome: "João",
        geometria: CARGA.rota_geojson.geometria,
        distancia_m: 12400,
        duracao_s: 1800,
        versao: 3,
        publicada: null,
        origem: "rota_geojson",
      },
    ]);
  });

  it("sem rota nenhuma devolve [] (não inventa linha)", () => {
    expect(
      montarRotasDoMapa({
        carga: { ...CARGA, rota_geojson: null },
        versaoAtiva: null,
        rotaVersaoPublicada: null,
      }),
    ).toEqual([]);
    expect(
      montarRotasDoMapa({
        carga: { ...CARGA, rota_geojson: { geometria: [] } },
        versaoAtiva: null,
        rotaVersaoPublicada: null,
      }),
    ).toEqual([]);
  });

  it("quando o ponteiro existir (F3), publicada reflete versao <= publicada", () => {
    const rotas = montarRotasDoMapa({
      carga: CARGA,
      versaoAtiva: null,
      rotaVersaoPublicada: 4,
    });
    expect(rotas[0]?.publicada).toBe(true);
    expect(
      montarRotasDoMapa({ carga: CARGA, versaoAtiva: null, rotaVersaoPublicada: 2 })[0]
        ?.publicada,
    ).toBe(false);
  });
});

describe("entradaDaParadaDoMapa", () => {
  it("sem entrada_id ou memória ausente → null (não inventa pino)", () => {
    const porEntrada = new Map([
      [
        "e1",
        {
          id: "e1",
          referencia: "portão azul",
          marcado_em: "2026-12-01T10:00:00.000Z",
          confirmacoes: 2,
          confirmado_em: null,
        },
      ],
    ]);
    expect(entradaDaParadaDoMapa(undefined, porEntrada)).toBeNull();
    expect(
      entradaDaParadaDoMapa(
        {
          id: "d1",
          endereco: "Rua X",
          numero: "100",
          complemento: null,
          bairro: "Centro",
          cidade: "Canoinhas",
          uf: "SC",
          cep: null,
          latitude: null,
          longitude: null,
          geo_status: "ok",
          geo_fonte: "entrada",
          geo_precisao_m: null,
          entrada_id: "nao-existe",
          entrada_confirmada_em: null,
        },
        porEntrada,
      ),
    ).toBeNull();
    expect(
      entradaDaParadaDoMapa(
        {
          id: "d1",
          endereco: "Rua X",
          numero: "100",
          complemento: null,
          bairro: "Centro",
          cidade: "Canoinhas",
          uf: "SC",
          cep: null,
          latitude: null,
          longitude: null,
          geo_status: "ok",
          geo_fonte: "entrada",
          geo_precisao_m: null,
          entrada_id: "e1",
          entrada_confirmada_em: "2026-12-25T11:58:00.000Z",
        },
        porEntrada,
      ),
    ).toEqual({
      id: "e1",
      referencia: "portão azul",
      marcado_em: "2026-12-01T10:00:00.000Z",
      confirmacoes: 2,
      confirmado_em: null,
      confirmada_em: "2026-12-25T11:58:00.000Z",
    });
  });
});
