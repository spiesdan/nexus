import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import {
  cacheValido,
  carregarCache,
  chaveCache,
  escolherFichaDaBusca,
  enderecoDeFichaParaPedido,
  enderecoSemUf,
  entradaCachePertenceAoDocumento,
  fichaPertenceAoDocumento,
  lerEnderecoDaFicha,
  lerEnderecoDoCache,
  montarEntradaCache,
  salvarCache,
  faltandoNoEnderecoDeEntrega,
  selecionarParaEnriquecer,
  temEndereco,
} from "../../workers/mercos/endereco-cliente.mjs";

describe("endereço lido da ficha do cliente", () => {
  it("ficha completa: todos os campos, sem inventar nada", () => {
    const r = lerEnderecoDaFicha([
      "Dados do cliente",
      "Logradouro: Rua das Palmeiras",
      "Nº: 123",
      "Complemento: Sala 4",
      "Bairro: Centro",
      "CEP: 89300-000",
      "Cidade: Mafra",
      "UF: SC",
    ]);
    expect(r).toEqual({
      logradouro: "Rua das Palmeiras",
      numero_end: "123",
      complemento: "Sala 4",
      bairro: "Centro",
      cep: "89300-000",
      cidade: "Mafra",
      uf: "SC",
    });
    expect(temEndereco(r)).toBe(true);
  });

  it("rótulo e valor em linhas separadas", () => {
    const r = lerEnderecoDaFicha(["Logradouro", "Av. Brasil", "Bairro", "Vila Nova", "CEP", "89300-001"]);
    expect(r.logradouro).toBe("Av. Brasil");
    expect(r.bairro).toBe("Vila Nova");
    expect(r.cep).toBe("89300-001");
  });

  it("ficha sem endereço devolve null — não inventa", () => {
    const r = lerEnderecoDaFicha([
      "Cliente", "Listar todos clientes", "ABBASPEL INDUSTRIA E COMERCIO DE PAPEIS",
      "- 04.490.046/0001-97", "(42) 3521-7300", "Porto União, Santa Catarina",
    ]);
    expect(Object.values(r).every((v) => v === null)).toBe(true);
    expect(temEndereco(r)).toBe(false);
  });

  it("linha que começa com N não vira número (não é rótulo)", () => {
    expect(lerEnderecoDaFicha(["NUTRI CAMPO STILL"]).numero_end).toBeNull();
  });

  it("cidade com UF colada é separada sem inventar o resto", () => {
    const r = lerEnderecoDaFicha(["Cidade: Mafra, SC"]);
    expect(r.cidade).toBe("Mafra");
    expect(r.uf).toBe("SC");
  });
});

describe("cache por documento com validade", () => {
  const agora = Date.parse("2026-11-23T12:00:00Z");
  const endereco = lerEnderecoDaFicha(["Logradouro: Rua A", "Bairro: Centro"]);

  it("chave é o documento só com dígitos", () => {
    expect(chaveCache("04.490.046/0001-97")).toBe("04490046000197");
    expect(chaveCache(null)).toBeNull();
  });

  it("30 dias: fresco vale, velho não", () => {
    const fresco = montarEntradaCache("04490046000197", endereco, "2026-11-01T12:00:00Z")!;
    const velho = montarEntradaCache("04490046000197", endereco, "2026-10-01T12:00:00Z")!;
    expect(cacheValido(fresco, agora)).toBe(true);
    expect(cacheValido(velho, agora)).toBe(false);
  });

  it("seleciona só sem cache válido, com teto (fatiamento)", () => {
    const docs = ["11111111111111", "22222222222222", "33333333333333"];
    const cache = {
      "22222222222222": montarEntradaCache("22222222222222", endereco, "2026-11-20T12:00:00Z")!,
    };
    expect(selecionarParaEnriquecer(docs, cache, 1)).toEqual(["11111111111111"]);
  });

  it("grave e relê; arquivo corrompido não derruba", () => {
    const dir = mkdtempSync(join(tmpdir(), "mercos-cache-"));
    const caminho = join(dir, "enderecos.json");
    const entrada = montarEntradaCache("11111111111111", endereco, "2026-11-23T12:00:00Z")!;
    const cache = { "11111111111111": entrada };
    salvarCache(caminho, cache);
    expect(carregarCache(caminho, agora)["11111111111111"]).toEqual(entrada);
    writeFileSync(caminho, "truncado");
    expect(carregarCache(caminho, agora)).toEqual({});
  });
});

describe("cartão da ficha sem rótulo (formato real medido em 24/11)", () => {
  // Linhas copiadas da ficha do cliente da ABBASPEL (pedido 19732).
  const cartao = [
    "(49) 9959-0336",
    "AVENIDA MICHELE SIMONETTI 357 - SAO MIGUEL",
    "CEP 89580-000",
    "FRAIBURGO - Santa Catarina",
    "Visualizar mapa",
  ];

  it("lê rua, número, bairro, CEP, cidade e UF", () => {
    const e = lerEnderecoDaFicha(cartao);
    expect(e.logradouro).toBe("AVENIDA MICHELE SIMONETTI");
    expect(e.numero_end).toBe("357");
    expect(e.bairro).toBe("SAO MIGUEL");
    expect(e.cep).toBe("89580-000");
    expect(e.cidade).toBe("FRAIBURGO");
    expect(e.uf).toBe("SC");
  });

  it("sem cartão, continua devolvendo nulo em vez de inventar", () => {
    const e = lerEnderecoDaFicha(["(49) 9959-0336", "FRAIBURGO - Santa Catarina"]);
    expect(e.logradouro).toBeNull();
    expect(e.numero_end).toBeNull();
    expect(e.bairro).toBeNull();
  });
});

describe("endereço de entrega do pedido importado", () => {
  it("logradouro + cidade passa", () => {
    expect(
      faltandoNoEnderecoDeEntrega({ logradouro: "Rodovia SC-477", cidade: "Canoinhas", cep: null }),
    ).toEqual([]);
  });

  it("logradouro + CEP sem cidade passa", () => {
    expect(
      faltandoNoEnderecoDeEntrega({ logradouro: "Rodovia SC-477", cidade: null, cep: "89466-552" }),
    ).toEqual([]);
  });

  it("sem logradouro nomeia a rua", () => {
    expect(
      faltandoNoEnderecoDeEntrega({ logradouro: null, cidade: "Canoinhas", cep: null }),
    ).toContain("logradouro");
  });

  it("sem cidade e sem CEP nomeia o município", () => {
    expect(
      faltandoNoEnderecoDeEntrega({ logradouro: "Rodovia SC-477", cidade: null, cep: null }),
    ).toContain("cidade ou CEP");
  });
});


describe("Knorek × ficha da BILL em Fraiburgo — regressão 15/12/2026", () => {
  // Documento de teste na máscara registrada da Knorek (0637…1948): o miolo
  // vai zerado de propósito, não é o CNPJ real.
  const DOC_KNOREK = "06370000000148";
  const DOC_BILL = "35233142000183";
  const FICHA_BILL = [
    "- 35.233.142/0001-83",
    "(49) 9959-0336",
    "AVENIDA MICHELE SIMONETTI 357 - SAO MIGUEL",
    "CEP 89580-000",
    "FRAIBURGO - Santa Catarina",
    "Visualizar mapa",
  ];
  const ENDERECO_BILL = lerEnderecoDaFicha(FICHA_BILL);

  it("a ficha da BILL NÃO pertence ao documento da Knorek e não é lida como endereço", () => {
    expect(fichaPertenceAoDocumento(FICHA_BILL, DOC_BILL)).toBe(true);
    expect(fichaPertenceAoDocumento(FICHA_BILL, DOC_KNOREK)).toBe(false);
    expect(lerEnderecoDaFicha(FICHA_BILL)).toMatchObject({
      logradouro: "AVENIDA MICHELE SIMONETTI",
      numero_end: "357",
      cep: "89580-000",
      cidade: "FRAIBURGO",
      uf: "SC",
    });
  });

  it("a busca escolhe o link pelo documento na linha; nunca o primeiro link", () => {
    const links = [
      { href: "/338282/clientes/1", texto: "BILL COMERCIO DE ESTOPAS - 35.233.142/0001-83" },
      { href: "/338282/clientes/987", texto: "KNOREK - 06.370.000/0001-48" },
    ];
    expect(escolherFichaDaBusca(links, DOC_KNOREK)).toBe("/338282/clientes/987");
    expect(
      escolherFichaDaBusca([links[0]!], DOC_KNOREK),
      "sem candidato com o documento, não devolve o primeiro link",
    ).toBeNull();
  });

  it("cache legado sem documento ou com documento cruzado é invalidado", () => {
    const dir = mkdtempSync(join(tmpdir(), "mercos-cache-knorek-"));
    const caminho = join(dir, "enderecos.json");
    const agora = Date.parse("2026-12-15T12:00:00Z");
    // Formato antigo: chave da Knorek guardando o endereço da BILL, sem prova.
    writeFileSync(
      caminho,
      JSON.stringify({
        [DOC_KNOREK]: { lido_em: "2026-12-14T12:00:00Z", endereco: ENDERECO_BILL },
      }),
    );
    expect(carregarCache(caminho, agora)).toEqual({});

    // Formato novo, mas com o documento da BILL numa chave da Knorek: rejeita.
    const cruzado = {
      [DOC_KNOREK]: {
        versao: 2,
        documento: DOC_BILL,
        lido_em: "2026-12-14T12:00:00Z",
        endereco: enderecoSemUf(ENDERECO_BILL)!,
      },
    };
    expect(entradaCachePertenceAoDocumento(cruzado[DOC_KNOREK], DOC_KNOREK)).toBe(false);
    expect(lerEnderecoDoCache(cruzado, DOC_KNOREK, agora)).toBeNull();
  });

  it("cache válido devolve só endereço sem UF e com a prova do documento", () => {
    const dir = mkdtempSync(join(tmpdir(), "mercos-cache-valido-"));
    const caminho = join(dir, "enderecos.json");
    const agora = Date.parse("2026-12-15T12:00:00Z");
    const entrada = montarEntradaCache(
      DOC_KNOREK,
      {
        logradouro: "RUA DA KNOREK",
        numero_end: "100",
        complemento: null,
        bairro: "CENTRO",
        cep: "84500-000",
        cidade: "IRATI",
        uf: "PR",
      },
      "2026-12-14T12:00:00Z",
    )!;
    salvarCache(caminho, { [DOC_KNOREK]: entrada });
    const lido = lerEnderecoDoCache(carregarCache(caminho, agora), DOC_KNOREK, agora);
    expect(lido).toMatchObject({
      logradouro: "RUA DA KNOREK",
      cidade: "IRATI",
      uf: null,
      documento: DOC_KNOREK,
    });
    expect(JSON.stringify(lido)).not.toContain("MICHELE SIMONETTI");
    expect(JSON.stringify(lido)).not.toContain("89580-000");
  });

  it("endereço da ficha só entra no pedido com o documento da Knorek e nunca leva UF", () => {
    const daBill = { ...ENDERECO_BILL, documento: DOC_BILL };
    const daKnorek = {
      logradouro: "RUA DA KNOREK",
      numero_end: "100",
      complemento: null,
      bairro: "CENTRO",
      cep: "84500-000",
      cidade: "IRATI",
      uf: "PR",
      documento: DOC_KNOREK,
    };
    expect(enderecoDeFichaParaPedido(DOC_KNOREK, daBill)).toBeNull();
    expect(enderecoDeFichaParaPedido(DOC_KNOREK, { ...ENDERECO_BILL })).toBeNull();
    const aceito = enderecoDeFichaParaPedido(DOC_KNOREK, daKnorek);
    expect(aceito).toMatchObject({ logradouro: "RUA DA KNOREK", cidade: "IRATI", uf: null });
    expect(JSON.stringify(aceito)).not.toContain("MICHELE SIMONETTI");
    expect(JSON.stringify(aceito)).not.toContain("89580-000");
    expect(JSON.stringify(aceito)).not.toContain('"uf":"PR"');
  });
});
