/**
 * A BUSCA DO PEDIDO — o termo que a pessoa digita vira filtro.
 *
 * O defeito que este arquivo protege: a lista de Pedidos, a paleta ⌘K e o
 * agente mandam `busca` para a mesma rota, e a rota só olhava nome/documento.
 * Digitar `19405` devolvia zero pedidos sem erro — o pedido "não existia".
 *
 * A segunda régua é a literalidade: `, ( ) " \` são o DSL do `or=` e `% * _`
 * são curingas do `ilike`. "SILVA, MARIA" quebrava a consulta e "50%" filtrava
 * qualquer coisa começando com 50 — a busca tem que procurar o que foi digitado.
 */
import { describe, expect, it } from "vitest";

import { filtrosOrDeBuscaDePedido, lerBuscaDePedido } from "./busca-de-pedido";

describe("lerBuscaDePedido", () => {
  it("reconhece o número cru, que é o que se digita", () => {
    expect(lerBuscaDePedido("19405")).toEqual({
      termos: ["19405"],
      texto: "19405",
      numero: 19405,
    });
  });

  it("reconhece o formato da tela (`PED-19405`) e o anotado no papel (`#19405`)", () => {
    expect(lerBuscaDePedido("PED-19405").numero).toBe(19405);
    expect(lerBuscaDePedido("ped 19405").numero).toBe(19405);
    expect(lerBuscaDePedido("#19405").numero).toBe(19405);
  });

  it("nome e documento não viram número", () => {
    expect(lerBuscaDePedido("BILL COMERCIO").numero).toBeNull();
    expect(lerBuscaDePedido("35.233.142/0001-83").numero).toBeNull();
  });

  it("número fora da faixa de pedido não vira filtro de número", () => {
    expect(lerBuscaDePedido("0").numero).toBeNull();
    expect(lerBuscaDePedido("99999999999").numero).toBeNull();
  });

  it("tira do texto os caracteres que são sintaxe do PostgREST", () => {
    expect(lerBuscaDePedido("SILVA, MARIA (MATRIZ)").termos).toEqual([
      "SILVA",
      "MARIA",
      "MATRIZ",
    ]);
    expect(lerBuscaDePedido("SILVA, MARIA (MATRIZ)").texto).toBe("SILVA MARIA MATRIZ");
    expect(lerBuscaDePedido('  "ASPAS"  ').texto).toBe("ASPAS");
  });

  it("curinga do ilike não é texto nem filtro", () => {
    expect(lerBuscaDePedido("chave*").termos).toEqual(["chave"]);
    expect(lerBuscaDePedido("50%").termos).toEqual(["50"]);
    expect(lerBuscaDePedido("cabo_3m").termos).toEqual(["cabo", "3m"]);
  });

  it("só separadores não deixam termo", () => {
    expect(lerBuscaDePedido(" ,()*%\\ ").termos).toEqual([]);
    expect(lerBuscaDePedido(" ,()*%\\ ").texto).toBe("");
  });
});

describe("filtrosOrDeBuscaDePedido", () => {
  it("procura o número exato junto com nome e documento", () => {
    expect(filtrosOrDeBuscaDePedido("19405")).toEqual([
      "cliente_nome.ilike.%19405%,cliente_documento.ilike.%19405%,numero.eq.19405,numero_mercos.eq.19405",
    ]);
  });

  it("`PED-19405` busca o número e o texto como digitado", () => {
    expect(filtrosOrDeBuscaDePedido("PED-19405")).toEqual([
      "cliente_nome.ilike.%PED-19405%,cliente_documento.ilike.%PED-19405%,numero.eq.19405,numero_mercos.eq.19405",
    ]);
  });

  it("nome continua procurando só em nome e documento", () => {
    expect(filtrosOrDeBuscaDePedido("BILL")).toEqual([
      "cliente_nome.ilike.%BILL%,cliente_documento.ilike.%BILL%",
    ]);
  });

  it("cada palavra vira um `or=` próprio — o PostgREST junta com E", () => {
    expect(filtrosOrDeBuscaDePedido("BILL COMERCIO")).toEqual([
      "cliente_nome.ilike.%BILL%,cliente_documento.ilike.%BILL%",
      "cliente_nome.ilike.%COMERCIO%,cliente_documento.ilike.%COMERCIO%",
    ]);
  });

  it("vírgula e parêntese separam palavras em vez de quebrar a consulta", () => {
    expect(filtrosOrDeBuscaDePedido("SILVA, MARIA (MATRIZ)")).toEqual([
      "cliente_nome.ilike.%SILVA%,cliente_documento.ilike.%SILVA%",
      "cliente_nome.ilike.%MARIA%,cliente_documento.ilike.%MARIA%",
      "cliente_nome.ilike.%MATRIZ%,cliente_documento.ilike.%MATRIZ%",
    ]);
  });

  it("asterisco e % não são curinga", () => {
    expect(filtrosOrDeBuscaDePedido("chave*")).toEqual([
      "cliente_nome.ilike.%chave%,cliente_documento.ilike.%chave%",
    ]);
    expect(filtrosOrDeBuscaDePedido("50%")).toEqual([
      "cliente_nome.ilike.%50%,cliente_documento.ilike.%50%",
    ]);
    // O termo composto prova que nenhum dos dois vira condição própria: só
    // restam as duas palavras, cada uma como texto literal.
    expect(filtrosOrDeBuscaDePedido("chave* 50%")).toEqual([
      "cliente_nome.ilike.%chave%,cliente_documento.ilike.%chave%",
      "cliente_nome.ilike.%50%,cliente_documento.ilike.%50%",
    ]);
  });

  it("número e palavra no mesmo termo: a palavra é exigida, o número entra no grupo", () => {
    expect(filtrosOrDeBuscaDePedido("PED 19405")).toEqual([
      "cliente_nome.ilike.%PED%,cliente_documento.ilike.%PED%",
      "cliente_nome.ilike.%19405%,cliente_documento.ilike.%19405%,numero.eq.19405,numero_mercos.eq.19405",
    ]);
  });

  it("sem nada a filtrar devolve lista vazia — `or=` vazio derruba a consulta", () => {
    expect(filtrosOrDeBuscaDePedido("   ")).toEqual([]);
    expect(filtrosOrDeBuscaDePedido(",()")).toEqual([]);
  });
});
