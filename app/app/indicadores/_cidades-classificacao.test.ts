import { describe, expect, it } from "vitest";

import {
  chavesDeHomonimos,
  hrefDeRevisaoDaCidade,
  normalizarNomeDeCidade,
  temLinkDeRevisao,
  temSeloRevisar,
} from "./_cidades-classificacao";

describe("homônimos de Pedidos por cidade", () => {
  it("marca Irati/PR × Irati/SC e Palmeira/PR × Palmeira/SC sem marcar cidade única", () => {
    const chaves = chavesDeHomonimos([
      { chave: "ibge:4110706", cidade: "Irati", uf: "PR", codigoIbge: "4110706" },
      { chave: "ibge:4207858", cidade: "Irati", uf: "SC", codigoIbge: "4207858" },
      { chave: "ibge:4117701", cidade: "Palmeira", uf: "PR", codigoIbge: "4117701" },
      { chave: "ibge:4212056", cidade: "Palmeira", uf: "SC", codigoIbge: "4212056" },
      { chave: "ibge:4110102", cidade: "Imbituva", uf: "PR", codigoIbge: "4110102" },
    ]);
    expect([...chaves].sort()).toEqual([
      "ibge:4110706",
      "ibge:4117701",
      "ibge:4207858",
      "ibge:4212056",
    ]);
    expect(chaves.has("ibge:4110102")).toBe(false);
  });

  it("não trata como homônimo nome que não resolve (revisar), Sem cidade ou mesmo código", () => {
    const chaves = chavesDeHomonimos([
      { chave: "rio negro|SC", cidade: "RIO NEGRO", uf: "SC", codigoIbge: null },
      { chave: "ibge:4122305", cidade: "Rio Negro", uf: "PR", codigoIbge: "4122305" },
      { chave: "sem-cidade", cidade: "Sem cidade", uf: null, semCidade: true },
      { chave: "ibge:4110102", cidade: "IMBITUVA", uf: "PR", codigoIbge: "4110102" },
      { chave: "ibge:4110102", cidade: "Imbituva", uf: "PR", codigoIbge: "4110102" },
    ]);
    expect([...chaves]).toEqual([]);
  });

  it("compara nomes sem acento e sem caixa", () => {
    const chaves = chavesDeHomonimos([
      { chave: "ibge:1", cidade: "São Bento", uf: "SC", codigoIbge: "1" },
      { chave: "ibge:2", cidade: "SAO BENTO", uf: "PB", codigoIbge: "2" },
    ]);
    expect([...chaves].sort()).toEqual(["ibge:1", "ibge:2"]);
    expect(normalizarNomeDeCidade("  São   Bento  ")).toBe("sao bento");
  });
});

describe("estado visual da linha (revisar × grafias fundidas)", () => {
  it("selo revisar só para revisar=true; linha fundida (#1355) ganha link sem selo", () => {
    const rioNegro = {
      revisar: true,
      revisao: null,
      ufDivergente: false,
      ufDivergentePeriodo: false,
    };
    expect(temSeloRevisar(rioNegro)).toBe(true);
    expect(temLinkDeRevisao(rioNegro)).toBe(true);

    const grafiasFundidas = {
      revisar: false,
      revisao: { variantes: ["majorvieira", "Major vieira"] },
      ufDivergente: false,
      ufDivergentePeriodo: false,
    };
    expect(temSeloRevisar(grafiasFundidas)).toBe(false);
    expect(temLinkDeRevisao(grafiasFundidas)).toBe(true);
  });

  it("homônimo sem revisão não ganha link; divergente de UF segue o bloco próprio", () => {
    const homonimo = {
      revisar: false,
      revisao: null,
      ufDivergente: false,
      ufDivergentePeriodo: false,
    };
    expect(temSeloRevisar(homonimo)).toBe(false);
    expect(temLinkDeRevisao(homonimo)).toBe(false);

    const divergente = {
      revisar: false,
      revisao: { variantes: ["Imbituva", "IMBITUVA"] },
      ufDivergente: true,
      ufDivergentePeriodo: true,
    };
    expect(temLinkDeRevisao(divergente)).toBe(false);
    // Mês divergente, mas Hoje sem divergentes: também não duplica o link.
    expect(temLinkDeRevisao({ ...divergente, ufDivergentePeriodo: false })).toBe(false);
  });
});

describe("link de revisão da linha não resolvida", () => {
  it("abre contatos filtrando cidade + UF da linha (sem inventar UF)", () => {
    const url = new URL(
      hrefDeRevisaoDaCidade({ cidade: "RIO NEGRO", uf: "SC" }),
      "http://localhost",
    );
    expect(url.pathname).toBe("/app/contacts");
    expect(url.searchParams.getAll("cidade")).toEqual(["RIO NEGRO"]);
    expect(url.searchParams.get("uf")).toBe("SC");
  });

  it("sem UF no cadastro manda só a cidade; com revisão usa as variantes", () => {
    const semUf = new URL(
      hrefDeRevisaoDaCidade({ cidade: "majorvieira", uf: null }),
      "http://localhost",
    );
    expect(semUf.searchParams.getAll("cidade")).toEqual(["majorvieira"]);
    expect(semUf.searchParams.has("uf")).toBe(false);

    const comVariantes = new URL(
      hrefDeRevisaoDaCidade({
        cidade: "majorvieira",
        uf: "SC",
        revisao: { variantes: ["majorvieira", "Major vieira"], uf: "SC" },
      }),
      "http://localhost",
    );
    expect(comVariantes.searchParams.getAll("cidade")).toEqual(["majorvieira", "Major vieira"]);
    expect(comVariantes.searchParams.get("uf")).toBe("SC");
  });
});
