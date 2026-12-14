/**
 * O SELETOR DE PRODUTO DO PEDIDO — o bug do dono, com os nomes reais.
 *
 * "nao ta aparecendo todos os produtos... ex: saco de lixo 100, nao aparece
 * ele, quero pesquisar por palavra chave". A causa era a régua própria da tela
 * (frase inteira como substring, corte de 8 por ordem alfabética). Aqui se
 * prende a régua compartilhada de `lib/catalogo/busca.ts` no lugar dela.
 */
import { describe, expect, it } from "vitest";

import { filtrarProdutos } from "@/app/app/pedidos/novo/_produtos";
import type { Produto } from "@/lib/schemas/produtos";

function produto(codigo: string, nome: string, extra: Partial<Produto> = {}): Produto {
  return {
    id: `p-${codigo}`,
    codigo,
    nome,
    marca: null,
    categoria: "Higiene e limpeza",
    preco_cents: 1000,
    moeda: "BRL",
    custo_cents: null,
    controla_estoque: false,
    quantidade: 0,
    ativo: true,
    unidade: "un",
    multiplo: 1,
    ...extra,
  } as unknown as Produto;
}

/** O catálogo medido em produção, com vizinhos que NÃO podem aparecer. */
const CATALOGO: Produto[] = [
  produto("613", "SACO DE LIXO 100L C/100 AMARELO"),
  produto("338", "SACO DE LIXO 100L C/100 AZUL"),
  produto("761", "SACO DE LIXO 100L C/100 CINZA"),
  produto("336", "SACO DE LIXO 100L C/100 MARROM"),
  produto("335", "Saco de lixo 100L 100un colorido"),
  produto("701", "SACO DE LIXO 15L"),
  produto("700", "SACO DE CARVÃO 5KG"),
  produto("702", "PEÇA SACO ASPIRADOR"),
];

const CODIGOS_DO_100L = ["335", "336", "338", "613", "761"];

function codigos(termo: string): string[] {
  return filtrarProdutos(CATALOGO, termo)
    .map((p) => p.codigo)
    .sort();
}

describe("busca de produto no pedido — palavra-chave", () => {
  it("'saco' traz os 100L entre os resultados (o corte de 8 os escondia)", () => {
    const achados = codigos("saco");
    for (const codigo of CODIGOS_DO_100L) expect(achados).toContain(codigo);
  });

  it("'lixo 100' devolve exatamente os cinco 100L", () => {
    expect(codigos("lixo 100")).toEqual(CODIGOS_DO_100L);
  });

  it("'saco lixo 100' devolve o mesmo conjunto", () => {
    expect(codigos("saco lixo 100")).toEqual(CODIGOS_DO_100L);
  });

  it("unidade escrita de todo jeito casa: 100l, 100 litros, 100un e 100 un", () => {
    for (const termo of ["100l", "100 litros", "100un", "100 un", "100 L"]) {
      expect(codigos(termo), `termo: ${termo}`).toEqual(CODIGOS_DO_100L);
    }
  });

  it("acento e caixa não mudam o resultado", () => {
    expect(codigos("peça saco")).toEqual(codigos("PECA SACO"));
    expect(codigos("SACO DE LIXO 100")).toEqual(codigos("saco de lixo 100"));
  });

  it("código exato vem primeiro (o leitor de código de barras)", () => {
    expect(filtrarProdutos(CATALOGO, "613")[0]?.codigo).toBe("613");
    expect(filtrarProdutos(CATALOGO, "0613")[0]?.codigo).toBe("613");
  });

  it("nada casa de verdade: lista vazia (a tela diz isso)", () => {
    expect(filtrarProdutos(CATALOGO, "zzz nao existe")).toEqual([]);
    expect(filtrarProdutos(CATALOGO, "   ")).toEqual([]);
  });
});
