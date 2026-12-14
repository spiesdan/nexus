import { describe, expect, it } from "vitest";

import {
  ORDEM_PADRAO,
  ordenarCidades,
  type LinhaOrdenavelDaCidade,
} from "./_ordenacao-cidades";

function linha(extra: Partial<LinhaOrdenavelDaCidade> & { cidade: string }): LinhaOrdenavelDaCidade {
  return {
    pedidosPeriodo: 1,
    totalPedidosPeriodo: 1000,
    faturadoPeriodo: 0,
    recebidoPeriodo: 0,
    participacao: 10,
    clientesPeriodo: 1,
    ...extra,
  };
}

describe("ordenação de Pedidos por cidade", () => {
  it("abre em pedidos DESC, com o valor dos pedidos como desempate", () => {
    expect(ORDEM_PADRAO).toEqual({ chave: "pedidos", direcao: "desc" });
  });

  it("desempata pedidos iguais pelo VALOR dos pedidos, maior primeiro", () => {
    const ordenadas = ordenarCidades(
      [
        linha({ cidade: "Curitiba", pedidosPeriodo: 5, totalPedidosPeriodo: 10_000 }),
        linha({ cidade: "Irati", pedidosPeriodo: 5, totalPedidosPeriodo: 50_000 }),
        linha({ cidade: "Palmeira", pedidosPeriodo: 9, totalPedidosPeriodo: 1_000 }),
      ],
      "pedidos",
      "desc",
    );
    expect(ordenadas.map((c) => c.cidade)).toEqual(["Palmeira", "Irati", "Curitiba"]);
  });

  it("no empate total, ordena pelo nome em pt-BR (ordem estável)", () => {
    const ordenadas = ordenarCidades(
      [
        linha({ cidade: "Ponta Grossa", pedidosPeriodo: 2, totalPedidosPeriodo: 500 }),
        linha({ cidade: "Arapoti", pedidosPeriodo: 2, totalPedidosPeriodo: 500 }),
      ],
      "pedidos",
      "desc",
    );
    expect(ordenadas.map((c) => c.cidade)).toEqual(["Arapoti", "Ponta Grossa"]);
  });

  it("mantém ausência no fim nas duas direções, sem tratá-la como zero", () => {
    const base = [
      linha({ cidade: "Sem título", recebidoPeriodo: null }),
      linha({ cidade: "Zero", recebidoPeriodo: 0 }),
      linha({ cidade: "Pago", recebidoPeriodo: 900 }),
    ];
    expect(ordenarCidades(base, "recebido", "desc").map((c) => c.cidade)).toEqual([
      "Pago",
      "Zero",
      "Sem título",
    ]);
    expect(ordenarCidades(base, "recebido", "asc").map((c) => c.cidade)).toEqual([
      "Zero",
      "Pago",
      "Sem título",
    ]);
  });

  it("ascendente inverte a coluna e mantém o desempate por valor", () => {
    const ordenadas = ordenarCidades(
      [
        linha({ cidade: "A", faturadoPeriodo: 100, totalPedidosPeriodo: 1_000 }),
        linha({ cidade: "B", faturadoPeriodo: 900, totalPedidosPeriodo: 1_000 }),
        linha({ cidade: "C", faturadoPeriodo: 500, totalPedidosPeriodo: 1_000 }),
      ],
      "faturado",
      "asc",
    );
    expect(ordenadas.map((c) => c.cidade)).toEqual(["A", "C", "B"]);
  });

  it("ordena clientes e participação como as demais colunas clicáveis", () => {
    const base = [
      linha({ cidade: "A", clientesPeriodo: 3, participacao: 12.5 }),
      linha({ cidade: "B", clientesPeriodo: 9, participacao: 60 }),
      linha({ cidade: "C", clientesPeriodo: 5, participacao: 27.5 }),
    ];
    expect(ordenarCidades(base, "clientes", "desc").map((c) => c.cidade)).toEqual(["B", "C", "A"]);
    expect(ordenarCidades(base, "participacao", "asc").map((c) => c.cidade)).toEqual([
      "A",
      "C",
      "B",
    ]);
  });

  it("não muta a lista recebida e devolve outra referência", () => {
    // Fixture em ordem CRESCENTE: pedir "desc" garante que uma ordenação feita
    // no lugar mudaria `base` — é o que faz este teste valer contra a mutação.
    const base = [
      linha({ cidade: "A", pedidosPeriodo: 1 }),
      linha({ cidade: "B", pedidosPeriodo: 2 }),
    ];
    const copia = [...base];
    const ordenadas = ordenarCidades(base, "pedidos", "desc");
    expect(base, "a lista recebida não pode ser reordenada no lugar").toEqual(copia);
    expect(base.map((c) => c.cidade), "ordem original preservada").toEqual(["A", "B"]);
    expect(ordenadas, "a função devolve uma lista nova").not.toBe(base);
    expect(ordenadas.map((c) => c.cidade), "a devolvida é a ordenada").toEqual(["B", "A"]);
  });
});
