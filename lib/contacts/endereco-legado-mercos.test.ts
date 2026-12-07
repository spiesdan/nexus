import { describe, expect, it } from "vitest";

import { enderecoDaEntrega } from "@/lib/expedicao/endereco-da-entrega";
import { validarEnderecoDeEntrega } from "@/lib/expedicao/exige-endereco";

import {
  completarComEnderecoLegado,
  enderecoLegadoMercos,
  separarLogradouroENumero,
} from "./endereco-legado-mercos";

const META_FELIPE = {
  mercos: {
    endereco: "CONSEIÇÃO, 849",
    numero: "849",
    bairro: "Centro",
    cidade: "PALMEIRA",
    uf: "SC",
    cep: "84130000",
  },
};

describe("parser do endereço do Mercos", () => {
  it("separa o número quando o último trecho é numérico", () => {
    expect(separarLogradouroENumero("CONSEIÇÃO, 849")).toEqual({
      logradouro: "CONSEIÇÃO",
      numero_end: "849",
    });
  });

  it("não separa quando o último trecho não é número (nunca inventa rua)", () => {
    expect(separarLogradouroENumero("RUA SETE, SN")).toEqual({
      logradouro: "RUA SETE, SN",
      numero_end: null,
    });
    expect(separarLogradouroENumero("RODOVIA SC 477, KM 89")).toEqual({
      logradouro: "RODOVIA SC 477, KM 89",
      numero_end: null,
    });
  });

  it("endereço sem vírgula fica inteiro como rua", () => {
    expect(separarLogradouroENumero("RUA DA IGREJA")).toEqual({
      logradouro: "RUA DA IGREJA",
      numero_end: null,
    });
  });
});

describe("fallback do endereço legado", () => {
  it("lê o metadata do Mercos e completa o contato vazio", () => {
    const contato = completarComEnderecoLegado({
      id: "c1",
      logradouro: null,
      numero_end: null,
      bairro: null,
      cidade: null,
      uf: null,
      cep: null,
      source_metadata: META_FELIPE,
    });

    expect(contato).toMatchObject({
      logradouro: "CONSEIÇÃO",
      numero_end: "849",
      bairro: "Centro",
      cidade: "PALMEIRA",
      uf: "SC",
      cep: "84130000",
    });
  });

  it("as colunas vencem: cadastro com rua não é sobrescrito", () => {
    const contato = completarComEnderecoLegado({
      id: "c1",
      logradouro: "RUA NOVA",
      numero_end: "10",
      bairro: "CENTRO",
      cidade: "MAFRA",
      uf: "SC",
      cep: "89300000",
      source_metadata: META_FELIPE,
    });

    expect(contato).toMatchObject({
      logradouro: "RUA NOVA",
      numero_end: "10",
      cidade: "MAFRA",
    });
  });

  it("sem metadata devolve o contato intacto", () => {
    const contato = { id: "c1", logradouro: null, source_metadata: null };
    expect(completarComEnderecoLegado(contato)).toBe(contato);
  });

  it("o gate deixa de bloquear o contato legado (o caso da carga)", () => {
    const contato = completarComEnderecoLegado({
      id: "c1",
      logradouro: null,
      numero_end: null,
      bairro: null,
      cidade: null,
      uf: null,
      cep: null,
      source_metadata: META_FELIPE,
    });

    // Pedido sem endereco_entrega, contato legado completo: passa.
    const resultado = validarEnderecoDeEntrega({
      partes: {
        logradouro: contato.logradouro,
        numero_end: contato.numero_end,
        bairro: contato.bairro,
        cidade: contato.cidade,
        uf: contato.uf,
        cep: contato.cep,
      },
      linha: null,
    });
    expect(resultado).toEqual({ ok: true, campos_faltando: [] });
  });

  it("o resolvedor usa o legado quando o pedido e as colunas estão vazios", () => {
    const contato = completarComEnderecoLegado({
      id: "c1",
      logradouro: null,
      numero_end: null,
      bairro: null,
      cidade: null,
      uf: null,
      cep: null,
      source_metadata: META_FELIPE,
    });
    const endereco = enderecoDaEntrega(
      { endereco_entrega: null, contact_id: "c1", cliente_documento: null },
      { porId: new Map([["c1", contato]]), porDocumento: new Map() },
    );
    expect(endereco).toContain("CONSEIÇÃO");
    expect(endereco).toContain("PALMEIRA");
  });

  it("metadata sem rua e sem cidade não vira endereço", () => {
    expect(enderecoLegadoMercos({ mercos: { numero: "10" } })).toBeNull();
  });
});

/**
 * REGRA FIXADA (decisão do CTO no #1161): whitespace é vazio.
 *
 * O gate oficial trima (`camposFaltandoDoEndereco`), então um `logradouro` com
 * só espaço tem de contar como ausente — senão o contato continua bloqueado
 * mesmo com o endereço completo no metadata. E metadata sem rua não inventa
 * rua: devolve cidade e `logradouro: null`.
 */
describe("whitespace e metadata sem rua", () => {
  it("logradouro só com espaço é vazio: o metadata preenche e o gate passa", () => {
    const contato = completarComEnderecoLegado({
      id: "c1",
      logradouro: "   ",
      numero_end: null,
      bairro: null,
      cidade: null,
      uf: null,
      cep: null,
      source_metadata: META_FELIPE,
    });

    expect(contato.logradouro).toBe("CONSEIÇÃO");
    expect(contato.numero_end).toBe("849");

    const gate = validarEnderecoDeEntrega({
      partes: {
        logradouro: contato.logradouro,
        numero_end: contato.numero_end,
        bairro: contato.bairro,
        cidade: contato.cidade,
        uf: contato.uf,
        cep: contato.cep,
      },
      linha: null,
    });
    expect(gate).toEqual({ ok: true, campos_faltando: [] });
  });

  it("numero_end só com espaço também é vazio e o metadata preenche", () => {
    const contato = completarComEnderecoLegado({
      id: "c1",
      logradouro: null,
      numero_end: "  ",
      bairro: null,
      cidade: null,
      uf: null,
      cep: null,
      source_metadata: META_FELIPE,
    });

    expect(contato.logradouro).toBe("CONSEIÇÃO");
    expect(contato.numero_end).toBe("849");
  });

  it("metadata com endereço vazio e cidade preenchida não inventa rua", () => {
    const legado = enderecoLegadoMercos({
      mercos: { endereco: "   ", numero: "10", cidade: "PALMEIRA", uf: "SC" },
    });

    expect(legado).toMatchObject({
      logradouro: null,
      numero_end: "10",
      cidade: "PALMEIRA",
      uf: "SC",
    });

    const contato = completarComEnderecoLegado({
      id: "c1",
      logradouro: "   ",
      numero_end: null,
      bairro: null,
      cidade: null,
      uf: null,
      cep: null,
      source_metadata: {
        mercos: { endereco: "   ", numero: "10", cidade: "PALMEIRA", uf: "SC" },
      },
    });
    expect(contato.logradouro).toBeNull();
    expect(contato.cidade).toBe("PALMEIRA");
  });
});
