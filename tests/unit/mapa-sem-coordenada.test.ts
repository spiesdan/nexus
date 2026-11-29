import { describe, expect, it } from "vitest";

import { estadoDoMapaVazio } from "@/lib/expedicao/estado-do-mapa";

/**
 * O VAZIO DO MAPA — SEM PARADA × SEM COORDENADA.
 *
 * Medido em 29/11/2026: com 3 paradas na lista e 0 coordenadas, o mapa dizia
 * "Nenhuma parada no mapa" e parecia perda de dados. A contagem é o que separa
 * os dois estados; as frases são congeladas porque a captura do aceite as
 * procura.
 */
describe("estadoDoMapaVazio", () => {
  it("carga sem nenhuma parada é vazio de verdade", () => {
    const texto = estadoDoMapaVazio({ total: 0, semCoordenada: 0 });
    expect(texto?.titulo).toBe("Esta carga ainda não tem parada");
    expect(texto?.corpo).toBe("Inclua pedidos para desenhar a rota.");
  });

  it("paradas sem coordenada mostram a contagem, não 'nenhuma parada'", () => {
    const texto = estadoDoMapaVazio({ total: 3, semCoordenada: 3 });
    expect(texto?.titulo).toBe("0 de 3 no mapa");
    expect(texto?.corpo).toContain("3 paradas sem coordenada");
    expect(texto?.corpo).toContain("A lista e a ordem continuam valendo");
  });

  it("singular não vira '1 paradas'", () => {
    const texto = estadoDoMapaVazio({ total: 1, semCoordenada: 1 });
    expect(texto?.titulo).toBe("0 de 1 no mapa");
    expect(texto?.corpo).toContain("1 parada sem coordenada");
  });

  it("com ao menos uma parada no mapa, o vazio não aparece", () => {
    expect(estadoDoMapaVazio({ total: 3, semCoordenada: 1 })).toBeNull();
    expect(estadoDoMapaVazio({ total: 3, semCoordenada: 0 })).toBeNull();
  });
});
