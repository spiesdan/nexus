import { afterEach, describe, expect, it, vi } from "vitest";

import { geocodificarComFallback } from "./geocodificacao";
import { patchDeGeocodificacao } from "./geocodificacao-patch";

/**
 * O SEGUNDO PROVEDOR ENTRA ANTES DE CIDADE/BAIRRO — e só entrega VIA.
 *
 * Resposta real do Photon para a Associação (2026-12-04): a SC-477 virou
 * "Rodovia Aroldo Carneiro de Carvalho", tipo street, Canoinhas, 89466-500,
 * -26.1900006/-50.3752773. O nome da via mudou; o veto de município é o que
 * impede pino em outra cidade.
 */

const ASSOCIACAO = {
  logradouro: "Rodovia SC-477",
  numero_end: "892",
  bairro: "Industrial 2",
  cidade: "Canoinhas",
  uf: "SC",
  cep: "89466552",
};

function respostaPhoton(properties: Record<string, unknown>, geometry: [number, number]) {
  return {
    type: "FeatureCollection",
    features: [{ type: "Feature", properties, geometry: { type: "Point", coordinates: geometry } }],
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

function prepararFetch(photon: unknown) {
  const fetchFalso = vi.fn(async (url: string) => {
    if (String(url).startsWith("https://photon.para.teste")) {
      return { ok: true, json: async () => photon } as unknown as Response;
    }
    // Nominatim não achou nada (o caso medido).
    return { ok: true, json: async () => [] } as unknown as Response;
  });
  vi.stubGlobal("fetch", fetchFalso);
  vi.stubEnv("GEOCODER_URL", "https://nominatim.para.teste/search");
  vi.stubEnv("GEOCODER_MIN_INTERVALO_MS", "0");
  vi.stubEnv("PHOTON_URL", "https://photon.para.teste");
  return fetchFalso;
}

describe("Photon como fallback de via", () => {
  it("resolve a Associação pela via, com as coordenadas do Photon", async () => {
    prepararFetch(
      respostaPhoton(
        {
          name: "Rodovia Aroldo Carneiro de Carvalho",
          type: "street",
          city: "Canoinhas",
          district: "Campo da Água Verde",
          state: "Santa Catarina",
          postcode: "89466-500",
        },
        [-50.3752773, -26.1900006],
      ),
    );

    const r = await geocodificarComFallback(
      ASSOCIACAO,
      "Rodovia SC-477, 892 — Industrial 2, Canoinhas/SC, 89466552",
    );

    expect(r.estado).toBe("ok");
    expect(r.precisao).toBe("rua"); // via, nunca casa inventada
    expect(r.provedor).toBe("photon");
    expect(r.latitude).toBeCloseTo(-26.1900006, 6);
    expect(r.longitude).toBeCloseTo(-50.3752773, 6);
  });

  it("grava a fonte com o provedor e a precisão", () => {
    const patch = patchDeGeocodificacao(
      {
        estado: "ok",
        latitude: -26.1900006,
        longitude: -50.3752773,
        precisao: "rua",
        provedor: "photon",
      },
      "2026-12-04T12:00:00Z",
    );
    expect(patch.geo_fonte).toBe("photon:rua");
    expect(patch.geo_status).toBe("ok");
  });

  it("Photon que só devolve cidade não vira rua nem pino de via", async () => {
    prepararFetch(
      respostaPhoton(
        { name: "Canoinhas", type: "city", city: "Canoinhas", state: "Santa Catarina" },
        [-50.39, -26.22],
      ),
    );

    // Sem `exigirVia`, a emergência do Nominatim também não acha nada no mock.
    const normal = await geocodificarComFallback(ASSOCIACAO);
    expect(normal.precisao).not.toBe("rua");

    // No reprocessamento forçado, cidade não fecha: fica manual.
    const exigindoVia = await geocodificarComFallback(ASSOCIACAO, null, { exigirVia: true });
    expect(exigindoVia.estado).toBe("nao_encontrado");
    expect(exigindoVia.latitude).toBeNull();
    expect(exigindoVia.precisao).toBeNull();
  });

  it("candidato de outra cidade é vetado mesmo sendo via", async () => {
    prepararFetch(
      respostaPhoton(
        {
          name: "Rodovia Aroldo Carneiro de Carvalho",
          type: "street",
          city: "Curitiba",
          state: "Paraná",
          postcode: "80000-000",
        },
        [-49.27, -25.43],
      ),
    );

    const r = await geocodificarComFallback(ASSOCIACAO, null, { exigirVia: true });
    expect(r.estado).toBe("nao_encontrado");
    expect(r.latitude).toBeNull();
  });

  it("Photon desligado (PHOTON_URL vazio) não faz requisição", async () => {
    const fetchFalso = prepararFetch({ features: [] });
    vi.stubEnv("PHOTON_URL", "");

    await geocodificarComFallback(ASSOCIACAO, null, { exigirVia: true });

    const chamouPhoton = fetchFalso.mock.calls.some((c) =>
      String(c[0]).includes("photon.para.teste"),
    );
    expect(chamouPhoton).toBe(false);
  });
});
