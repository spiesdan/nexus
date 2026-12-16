import { describe, expect, it } from "vitest";

import {
  camposFaltandoDoEndereco,
  motivoDaGeocodificacao,
  motivoDoEnderecoIncompleto,
  partesEfetivas,
  pinoTravado,
  precisaGeocodificar,
} from "./geocodificacao-automatica";

describe("endereço completo × incompleto", () => {
  it("logradouro + cidade é completo", () => {
    expect(
      camposFaltandoDoEndereco({ logradouro: "Rua Marechal Deodoro", cidade: "Mafra" }),
    ).toEqual([]);
  });

  it("logradouro + CEP (sem cidade) também localiza — o CEP é a emergência", () => {
    expect(camposFaltandoDoEndereco({ logradouro: "Rodovia BR 476", cep: "89460-000" })).toEqual([]);
  });

  it("sem logradouro nomeia a rua que falta", () => {
    expect(camposFaltandoDoEndereco({ cidade: "Mafra" })).toEqual(["logradouro"]);
    expect(motivoDoEnderecoIncompleto(["logradouro"])).toContain("logradouro");
  });

  it("sem cidade e sem CEP nomeia o município", () => {
    expect(camposFaltandoDoEndereco({ logradouro: "Rua X" })).toEqual(["cidade"]);
    expect(motivoDoEnderecoIncompleto(["cidade"])).toContain("cidade");
  });

  it("avulso só com a linha do pedido não é 'incompleto'", () => {
    const linha = "RUA GUSTAVO SCHUARTZ, 80 — CENTRO, PAULA FREITAS/PR, 89460-000";
    const partes = partesEfetivas({}, linha);
    expect(camposFaltandoDoEndereco(partes)).toEqual([]);
    expect(partes.cidade).toBe("PAULA FREITAS");
    expect(partes.uf).toBe("PR");
  });

  it("rótulo do campo é legível, não o nome da coluna", () => {
    expect(motivoDoEnderecoIncompleto(["logradouro", "cidade"])).toBe(
      "Endereço incompleto: falta logradouro (rua) e cidade (ou CEP).",
    );
  });
});

describe("quem pode ser geocodificado", () => {
  it("pino manual e pino de entrada são decisão humana — nunca refeitos", () => {
    expect(pinoTravado({ geo_fonte: "manual" })).toBe(true);
    expect(pinoTravado({ geo_fonte: "entrada" })).toBe(true);
    expect(pinoTravado({ geo_fonte: "google:poi" })).toBe(true);
    expect(pinoTravado({ geo_fonte: null, entrada: { id: "e1" } })).toBe(true);
    expect(pinoTravado({ geo_fonte: "nominatim:rua" })).toBe(false);
  });

  it("ok com coordenada está resolvido; estado diferente de ok entra na fila", () => {
    expect(
      precisaGeocodificar({ geo_status: "ok", latitude: -26, longitude: -50, geo_fonte: "nominatim:rua" }),
    ).toBe(false);
    expect(precisaGeocodificar({ geo_status: "pendente", latitude: null, longitude: null })).toBe(true);
    expect(precisaGeocodificar({ geo_status: "erro", latitude: null, longitude: null })).toBe(true);
  });

  it("status ok sem coordenada é inconsistência e volta para a fila", () => {
    expect(
      precisaGeocodificar({ geo_status: "ok", latitude: null, longitude: null, geo_fonte: "nominatim:rua" }),
    ).toBe(true);
  });
});

describe("motivo mostrado na tela", () => {
  it("completo mas pendente espera o servidor; não é 'sem coordenada'", () => {
    expect(motivoDaGeocodificacao({ geo_status: "pendente" }, [])).toBe(
      "Aguardando geocodificação no servidor.",
    );
  });

  it("falha do provedor declara retry", () => {
    expect(motivoDaGeocodificacao({ geo_status: "erro" }, [])).toContain("nova tentativa");
  });

  it("incompleto vence o estado — o dado que falta é a resposta", () => {
    expect(motivoDaGeocodificacao({ geo_status: "nao_encontrado" }, ["cidade"])).toContain(
      "Endereço incompleto",
    );
  });

  it("ok com endereço completo não tem motivo", () => {
    expect(motivoDaGeocodificacao({ geo_status: "ok" }, [])).toBeNull();
  });
});
