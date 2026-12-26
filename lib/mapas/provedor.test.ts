import { describe, expect, it } from "vitest";

import {
  PROVEDORES,
  escolherProvedor,
  mensagemDeDegradacao,
  type PedidoDeProvedor,
} from "./provedor";

describe("provedor de mapa — decisão e degradação", () => {
  it("Google é o provedor principal quando há chave de navegador", () => {
    const escolha = escolherProvedor({ chaveGoogle: "chave-publica-de-teste" });
    expect(escolha.provedor.id).toBe("google");
    expect(escolha.principal).toBe(true);
    expect(escolha.motivoDeDegradacao).toBeNull();
    expect(mensagemDeDegradacao(escolha)).toBeNull();
  });

  it("sem chave, degrada de forma explícita para OpenFreeMap vetorial", () => {
    const escolha = escolherProvedor({ chaveGoogle: "" });
    expect(escolha.provedor.id).toBe("openfreemap");
    expect(escolha.principal).toBe(false);
    expect(escolha.motivoDeDegradacao).toBe("chave_ausente");
    expect(mensagemDeDegradacao(escolha)).toContain("Chave do Google Maps ausente");
    expect(mensagemDeDegradacao(escolha)).toContain("OpenFreeMap");
  });

  it("chave só com espaços também conta como ausente", () => {
    expect(escolherProvedor({ chaveGoogle: "   " }).provedor.id).toBe("openfreemap");
  });

  it("teto de quota esgotado tira o Google e usa a degradação", () => {
    const escolha = escolherProvedor({
      chaveGoogle: "chave-publica-de-teste",
      tetoDeQuotaAtingido: true,
    });
    expect(escolha.provedor.id).toBe("openfreemap");
    expect(escolha.motivoDeDegradacao).toBe("teto_de_quota");
    expect(mensagemDeDegradacao(escolha)).toContain("Teto de quota");
  });

  it("se OpenFreeMap estiver indisponível, cai para o OSM raster atual", () => {
    const escolha = escolherProvedor({
      chaveGoogle: "",
      disponivel: { openfreemap: false },
    });
    expect(escolha.provedor.id).toBe("osm");
    expect(escolha.principal).toBe(false);
    expect(escolha.motivoDeDegradacao).toBe("chave_ausente");
  });

  it("permite escolha manual do OSM para comparação (principal explícito)", () => {
    const escolha = escolherProvedor({ principal: "osm", chaveGoogle: "" });
    expect(escolha.provedor.id).toBe("osm");
    expect(escolha.principal).toBe(true);
    expect(escolha.motivoDeDegradacao).toBeNull();
  });

  it("falha de forma nomeada se nenhum provedor estiver disponível", () => {
    const pedido: PedidoDeProvedor = {
      disponivel: { google: false, openfreemap: false, osm: false },
    };
    expect(() => escolherProvedor(pedido)).toThrow("nenhum_provedor_de_mapa_disponivel");
  });

  it("mantém o custo e a licença de cada provedor explícitos", () => {
    expect(PROVEDORES.google).toMatchObject({
      tipo: "sdk-js",
      custo: "pago",
      requerChave: true,
    });
    expect(PROVEDORES.openfreemap).toMatchObject({
      tipo: "vetorial",
      custo: "zero",
      requerChave: false,
    });
    expect(PROVEDORES.osm).toMatchObject({
      tipo: "raster",
      custo: "zero",
      requerChave: false,
    });
    expect(PROVEDORES.openfreemap.atribuicao).toContain("OpenStreetMap");
    expect(PROVEDORES.osm.atribuicao).toContain("openstreetmap.org/copyright");
  });

  it("OpenFreeMap entrega estilos vetoriais claro e escuro por HTTPS", () => {
    const claro = PROVEDORES.openfreemap.estiloParaMaplibre?.("claro");
    const escuro = PROVEDORES.openfreemap.estiloParaMaplibre?.("escuro");
    expect(claro).toBe("https://tiles.openfreemap.org/styles/positron");
    expect(escuro).toBe("https://tiles.openfreemap.org/styles/dark");
  });

  it("OSM continua sendo o raster do produto, com atribuição ODbL", () => {
    const estilo = PROVEDORES.osm.estiloParaMaplibre?.("claro");
    expect(estilo).toBeTypeOf("object");
    const fonte = (estilo as unknown as { sources: { osm: { type: string; attribution: string } } })
      .sources.osm;
    expect(fonte.type).toBe("raster");
    expect(fonte.attribution).toContain("openstreetmap.org/copyright");
  });

  it("monta a URL do SDK do Google com a chave em runtime, sem hardcode", () => {
    const url = PROVEDORES.google.urlDoSdk?.("chave-publica-de-teste", "__pocPronta");
    expect(url).toContain("https://maps.googleapis.com/maps/api/js?");
    expect(url).toContain("key=chave-publica-de-teste");
    expect(url).toContain("libraries=marker");
    expect(url).toContain("callback=__pocPronta");
    expect(JSON.stringify(PROVEDORES.google)).not.toContain("AIza");
  });
});
