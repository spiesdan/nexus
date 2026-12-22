import { describe, expect, it } from "vitest";

import { vendasPorCidade } from "./por-cidade";

type PedidoFake = {
  id: string;
  contact_id: string | null;
  total_cents: number;
  status: string;
  created_at: string;
  vendedor_user_id: string | null;
  contacts: { cidade: string | null; uf: string | null } | null;
  financial_receivables:
    | {
        valor_original_cents: number | null;
        financial_payments: { valor_cents: number | null }[] | null;
      }[]
    | null;
};

function pedido(extra: Partial<PedidoFake> & { id: string }): PedidoFake {
  return {
    contact_id: "c1",
    total_cents: 1000,
    status: "concluido",
    created_at: "2026-12-02T12:00:00Z",
    vendedor_user_id: "v1",
    contacts: { cidade: "Cidade", uf: "SC" },
    financial_receivables: [],
    ...extra,
  };
}

function semTitulo(valor: number) {
  return { valor_original_cents: valor, financial_payments: [] };
}

function comPagamento(valorTitulo: number, pago: number) {
  return {
    valor_original_cents: valorTitulo,
    financial_payments: [{ valor_cents: pago }],
  };
}

function fake(
  pedidos: PedidoFake[],
  titulosSemPedido: { valor_original_cents: number | null }[] = [],
) {
  const chamadas: string[] = [];
  let tabelaAtual = "";
  let filtroVendedor: string | null = null;
  const q: Record<string, unknown> = {};
  const registrar = (nome: string) => {
    chamadas.push(nome);
    return q;
  };
  q.select = (cols: string) => registrar(`select:${cols}`);
  q.eq = (col: string, valor: unknown) => {
    if (tabelaAtual === "commercial_orders" && col === "vendedor_user_id")
      filtroVendedor = String(valor);
    return registrar(`eq:${col}=${String(valor)}`);
  };
  q.is = (col: string, valor: unknown) => {
    if (tabelaAtual === "commercial_orders" && col === "vendedor_user_id")
      filtroVendedor = "sem_vendedor";
    return registrar(`is:${col}=${String(valor)}`);
  };
  q.not = (col: string, op: string, valor: unknown) =>
    registrar(`not:${col}:${op}:${String(valor)}`);
  q.gte = (col: string, valor: unknown) => registrar(`gte:${col}=${String(valor)}`);
  q.lt = (col: string, valor: unknown) => registrar(`lt:${col}=${String(valor)}`);
  q.limit = (n: number) => registrar(`limit:${n}`);
  q.then = (resolve: (r: { data: unknown; error: null }) => unknown) => {
    const filtrados =
      tabelaAtual === "commercial_orders" && filtroVendedor
        ? pedidos.filter((p) =>
            filtroVendedor === "sem_vendedor"
              ? p.vendedor_user_id == null
              : p.vendedor_user_id === filtroVendedor,
          )
        : pedidos;
    resolve({
      data: tabelaAtual === "commercial_orders" ? filtrados : titulosSemPedido,
      error: null,
    });
  };

  return {
    from(tabela: string) {
      tabelaAtual = tabela;
      return q;
    },
    chamadas,
  } as never;
}

const base = {
  orgId: "org",
  mes: "2026-12",
  hoje: "2026-12-06",
  fuso: "America/Sao_Paulo",
};

describe("vendasPorCidade — período Hoje × Mês", () => {
  it("Hoje e Mês têm números diferentes, coerentes com o mesmo conjunto", async () => {
    const r = await vendasPorCidade({
      supabase: fake([
        // Hoje: faturado com pagamento de 400.
        pedido({
          id: "hoje-a",
          total_cents: 1000,
          status: "faturado",
          created_at: "2026-12-06T12:00:00Z",
          contacts: { cidade: "A", uf: "SC" },
          financial_receivables: [comPagamento(1000, 400)],
        }),
        // No mês, outro dia: aberto com pagamento de 900.
        pedido({
          id: "mes-a",
          total_cents: 2000,
          status: "aprovado",
          created_at: "2026-12-02T12:00:00Z",
          contacts: { cidade: "A", uf: "SC" },
          financial_receivables: [comPagamento(2000, 900)],
        }),
        // Hoje, sem título.
        pedido({
          id: "hoje-b",
          contact_id: "c2",
          total_cents: 500,
          created_at: "2026-12-06T18:00:00Z",
          contacts: { cidade: "B", uf: "SC" },
        }),
      ]),
      ...base,
    });
    const a = r.cidades.find((c) => c.cidade === "A")!;
    const b = r.cidades.find((c) => c.cidade === "B")!;
    expect(a).toMatchObject({
      pedidos: 2,
      totalPedidosCents: 3000,
      faturadoCents: 1000,
      recebidoCents: 1300,
      dia: { pedidos: 1, totalPedidosCents: 1000, faturadoCents: 1000, recebidoCents: 400 },
    });
    expect(b).toMatchObject({
      pedidos: 1,
      totalPedidosCents: 500,
      faturadoCents: 0,
      recebidoCents: null,
      dia: { pedidos: 1, totalPedidosCents: 500, recebidoCents: null },
    });
    expect(r.totais.dia).toMatchObject({
      pedidos: 2,
      totalPedidosCents: 1500,
      faturadoCents: 1000,
      recebidoCents: 400,
      clientes: 2,
    });
    expect(a.dia.participacaoPct).toBe(66.7);
    expect(b.dia.participacaoPct).toBe(33.3);
  });
});

describe("vendasPorCidade — chave cidade + UF (aceite A)", () => {
  it("caixa, acento e espaço não separam a mesma cidade na mesma UF", async () => {
    const r = await vendasPorCidade({
      supabase: fake([
        pedido({ id: "1", contacts: { cidade: "São Paulo", uf: "SP" } }),
        pedido({ id: "2", contacts: { cidade: "sao paulo", uf: "SP" } }),
        pedido({ id: "3", contacts: { cidade: " São Paulo ", uf: "SP" } }),
      ]),
      ...base,
    });
    expect(r.cidades).toHaveLength(1);
    expect(r.cidades[0]).toMatchObject({
      chave: "ibge:3550308",
      codigoIbge: "3550308",
      uf: "SP",
      pedidos: 3,
      ufDivergente: false,
      revisar: false,
    });
  });

  // Os três casos abaixo substituem o teste que fixava "Irati/SC × Irati/PR são
  // duas linhas, ambas divergentes" (I-01 v1). A premissa mudou com o IBGE:
  // Irati e Palmeira existem nos DOIS estados, então são homônimos reais, não
  // cadastro errado; Imbituva e as outras cinco cidades só existem no PR, então
  // a linha em SC é erro de UF e funde.
  it("homônimo real (Irati/PR × Irati/SC) mantém duas linhas, sem escolher UF", async () => {
    const r = await vendasPorCidade({
      supabase: fake([
        pedido({ id: "1", contacts: { cidade: "Irati", uf: "SC" } }),
        pedido({ id: "2", contacts: { cidade: "IRATI", uf: "PR" } }),
      ]),
      ...base,
    });
    expect(r.cidades).toHaveLength(2);
    expect(r.cidades.map((c) => c.codigoIbge).sort()).toEqual(["4110706", "4207858"]);
    expect(r.cidades.map((c) => c.uf).sort()).toEqual(["PR", "SC"]);
    // O código não escolhe: homônimo não é cadastro errado, nenhuma linha acusa.
    expect(r.cidades.every((c) => c.ufDivergente)).toBe(false);
    expect(r.cidades.every((c) => c.revisar)).toBe(false);
  });

  it("UF errada não ambígua funde na UF única do IBGE e lista o contato para revisão", async () => {
    const r = await vendasPorCidade({
      supabase: fake([
        pedido({ id: "1", contact_id: "c-sc", contacts: { cidade: "Imbituva", uf: "SC" } }),
        pedido({ id: "2", contact_id: "c-pr", contacts: { cidade: "IMBITUVA", uf: "PR" } }),
      ]),
      ...base,
    });
    expect(r.cidades).toHaveLength(1);
    expect(r.cidades[0]).toMatchObject({
      chave: "ibge:4110102",
      codigoIbge: "4110102",
      uf: "PR",
      pedidos: 2,
      ufDivergente: true,
      revisar: false,
    });
    expect(r.cidades[0]!.revisao).toMatchObject({
      uf: "PR",
      ufsDivergentes: ["SC"],
      contatos: 1,
    });
    // O link manda TODAS as grafias, não só a mais comum.
    expect(r.cidades[0]!.revisao?.variantes).toHaveLength(2);
    expect(r.cidades[0]!.revisao?.variantes).toEqual(
      expect.arrayContaining(["Imbituva", "IMBITUVA"]),
    );
    // O rótulo do filtro é o mesmo que a tela mostra na linha.
    expect(r.cidades[0]!.revisao?.cidade).toBe(r.cidades[0]!.cidade);
  });

  it("as seis cidades que só existem no PR fundem e listam o contato de UF errada", async () => {
    // Lista medida na base do dono: nenhuma delas existe em SC no IBGE, então a
    // linha em SC é cadastro errado e não homônimo.
    const cidades = [
      "Imbituva",
      "Mallet",
      "Rebouças",
      "Rio Azul",
      "São Mateus do Sul",
      "Prudentópolis",
    ];
    for (const nome of cidades) {
      const r = await vendasPorCidade({
        supabase: fake([
          pedido({
            id: `${nome}-sc`,
            contact_id: `${nome}-sc`,
            contacts: { cidade: nome, uf: "SC" },
          }),
          pedido({
            id: `${nome}-pr`,
            contact_id: `${nome}-pr`,
            contacts: { cidade: nome, uf: "PR" },
          }),
        ]),
        ...base,
      });
      expect(r.cidades, nome).toHaveLength(1);
      expect(r.cidades[0], nome).toMatchObject({
        uf: "PR",
        pedidos: 2,
        ufDivergente: true,
        revisar: false,
        revisao: { uf: "PR", ufsDivergentes: ["SC"], contatos: 1 },
      });
      expect(r.cidades[0]!.codigoIbge, nome).toMatch(/^\d{7}$/);
    }
  });

  it("Palmeira/PR × Palmeira/SC são homônimos: duas linhas, sem contagem de erro", async () => {
    const r = await vendasPorCidade({
      supabase: fake([
        pedido({ id: "1", contacts: { cidade: "Palmeira", uf: "PR" } }),
        pedido({ id: "2", contacts: { cidade: "PALMEIRA", uf: "SC" } }),
      ]),
      ...base,
    });
    expect(r.cidades).toHaveLength(2);
    expect(r.cidades.map((c) => c.codigoIbge).sort()).toEqual(["4117701", "4212056"]);
    expect(r.cidades.every((c) => c.ufDivergente)).toBe(false);
    expect(r.cidades.every((c) => c.revisao === null)).toBe(true);
  });

  it("a contagem de divergentes é da LINHA, com contatos distintos, não do período", async () => {
    const r = await vendasPorCidade({
      supabase: fake([
        // A mesma contato errada com dois pedidos: conta 1, não 2.
        pedido({ id: "1", contact_id: "c-sc-1", contacts: { cidade: "Imbituva", uf: "SC" } }),
        pedido({ id: "2", contact_id: "c-sc-1", contacts: { cidade: "IMBITUVA", uf: "SC" } }),
        pedido({ id: "3", contact_id: "c-sc-2", contacts: { cidade: "Imbituva", uf: "SC" } }),
        pedido({ id: "4", contact_id: "c-pr", contacts: { cidade: "Imbituva", uf: "PR" } }),
        // Uma segunda cidade divergente não pode somar na contagem da primeira.
        pedido({ id: "5", contact_id: "m-sc", contacts: { cidade: "Mallet", uf: "SC" } }),
        pedido({ id: "6", contact_id: "m-pr", contacts: { cidade: "Mallet", uf: "PR" } }),
      ]),
      ...base,
    });
    const imbituva = r.cidades.find((c) => c.cidade.toLowerCase() === "imbituva");
    expect(imbituva?.revisao).toMatchObject({ contatos: 2, ufsDivergentes: ["SC"] });
    expect(imbituva?.clientes).toBe(3);
    const mallet = r.cidades.find((c) => c.cidade.toLowerCase() === "mallet");
    expect(mallet?.revisao).toMatchObject({ contatos: 1 });
  });

  it("grafia colada na mesma UF ('majorvieira'/SC) funde com MAJOR VIEIRA/SC e mantém as variantes", async () => {
    // Medido no mês do dono: "Major vieira" 4 pedidos (R$ 800,20, 4 clientes)
    // + "majorvieira" 1 pedido (R$ 60,00, 1 cliente) = 1 linha com 5 pedidos,
    // R$ 860,20 e 5 clientes. O fallback de espaço é da MESMA UF e o casamento
    // é único; as duas grafias ficam em revisao.variantes.
    const r = await vendasPorCidade({
      supabase: fake([
        pedido({
          id: "mv-1",
          contact_id: "c1",
          total_cents: 20005,
          contacts: { cidade: "Major vieira", uf: "SC" },
        }),
        pedido({
          id: "mv-2",
          contact_id: "c2",
          total_cents: 20005,
          contacts: { cidade: "Major vieira", uf: "SC" },
        }),
        pedido({
          id: "mv-3",
          contact_id: "c3",
          total_cents: 20005,
          contacts: { cidade: "Major vieira", uf: "SC" },
        }),
        pedido({
          id: "mv-4",
          contact_id: "c4",
          total_cents: 20005,
          contacts: { cidade: "Major vieira", uf: "SC" },
        }),
        pedido({
          id: "mv-5",
          contact_id: "c5",
          total_cents: 6000,
          contacts: { cidade: "majorvieira", uf: "SC" },
        }),
      ]),
      ...base,
    });
    expect(r.cidades).toHaveLength(1);
    expect(r.cidades[0]).toMatchObject({
      chave: "ibge:4210308",
      codigoIbge: "4210308",
      cidade: "Major vieira",
      uf: "SC",
      pedidos: 5,
      totalPedidosCents: 86020,
      clientes: 5,
      revisar: false,
      ufDivergente: false,
    });
    expect(r.cidades[0]!.revisao).toMatchObject({
      cidade: "Major vieira",
      uf: "SC",
      ufsDivergentes: [],
      contatos: 0,
    });
    expect(r.cidades[0]!.revisao?.variantes).toHaveLength(2);
    expect(r.cidades[0]!.revisao?.variantes).toEqual(
      expect.arrayContaining(["Major vieira", "majorvieira"]),
    );
  });

  it("RIO NEGRO/SC continua null/revisar (existe em PR e MS), mesmo sem espaço", async () => {
    // Não existe Rio Negro em SC: o fallback de espaço é da mesma UF e não
    // inventa UF. O cadastro em SC fica em revisão; o PR resolve normalmente.
    const r = await vendasPorCidade({
      supabase: fake([
        pedido({ id: "rn-sc", contacts: { cidade: "rio negro", uf: "SC" } }),
        pedido({ id: "rn-pr", contacts: { cidade: "Rio Negro", uf: "PR" } }),
      ]),
      ...base,
    });
    expect(r.cidades).toHaveLength(2);
    const sc = r.cidades.find((c) => c.uf === "SC")!;
    expect(sc).toMatchObject({
      chave: "rio negro|SC",
      codigoIbge: null,
      uf: "SC",
      revisar: true,
      ufDivergente: false,
      revisao: null,
    });
    expect(r.cidades.find((c) => c.uf === "PR")).toMatchObject({
      chave: "ibge:4122305",
      codigoIbge: "4122305",
      revisar: false,
      ufDivergente: false,
    });

    const colado = await vendasPorCidade({
      supabase: fake([pedido({ id: "rn-sc-2", contacts: { cidade: "rionegro", uf: "SC" } })]),
      ...base,
    });
    expect(colado.cidades).toHaveLength(1);
    expect(colado.cidades[0]).toMatchObject({
      chave: "rionegro|SC",
      codigoIbge: null,
      revisar: true,
      revisao: null,
    });
  });

  it("grafia que não resolve em nenhuma UF cai em revisar, sem chutar UF", async () => {
    const r = await vendasPorCidade({
      supabase: fake([pedido({ id: "1", contacts: { cidade: "Cidade Que Não Existe", uf: "SC" } })]),
      ...base,
    });
    expect(r.cidades[0]).toMatchObject({
      chave: "cidade que nao existe|SC",
      codigoIbge: null,
      uf: "SC",
      revisar: true,
      ufDivergente: false,
      revisao: null,
    });
  });

  it("cidade sem UF funde quando o nome existe em uma UF só", async () => {
    const r = await vendasPorCidade({
      supabase: fake([
        pedido({ id: "1", contact_id: "c-sem", contacts: { cidade: "Canoinhas", uf: null } }),
        pedido({ id: "2", contact_id: "c-sc", contacts: { cidade: "Canoinhas", uf: "SC" } }),
      ]),
      ...base,
    });
    expect(r.cidades).toHaveLength(1);
    expect(r.cidades[0]).toMatchObject({
      chave: "ibge:4203808",
      uf: "SC",
      pedidos: 2,
      ufDivergente: true,
      revisao: { uf: "SC", ufsDivergentes: [""], contatos: 1 },
    });
  });

  it("homônimo sem UF não funde: fica linha própria e pede revisão", async () => {
    const r = await vendasPorCidade({
      supabase: fake([
        pedido({ id: "1", contacts: { cidade: "Irati", uf: null } }),
        pedido({ id: "2", contacts: { cidade: "Irati", uf: "PR" } }),
      ]),
      ...base,
    });
    expect(r.cidades).toHaveLength(2);
    const sem = r.cidades.find((c) => c.uf === null);
    expect(sem).toMatchObject({ chave: "irati|", revisar: true, ufDivergente: false });
    expect(r.cidades.find((c) => c.uf === "PR")).toMatchObject({ chave: "ibge:4110706" });
  });

  it("pedido sem contato e contato sem cidade caem no balde Sem cidade", async () => {
    const r = await vendasPorCidade({
      supabase: fake([
        pedido({ id: "1", contact_id: null, contacts: null }),
        pedido({ id: "2", contacts: { cidade: null, uf: "SC" } }),
        pedido({ id: "3", contacts: { cidade: "Mafra", uf: "SC" } }),
      ]),
      ...base,
    });
    const sem = r.cidades.find((c) => c.cidade === "Sem cidade");
    expect(sem).toMatchObject({ pedidos: 2, uf: null, ufDivergente: false });
    expect(r.cidades).toHaveLength(2);
  });

  it("mesmo nome em UFs diferentes com grafias diferentes funde na UF única do IBGE", async () => {
    // União da Vitória só existe no PR; a linha em SC é cadastro errado.
    const r = await vendasPorCidade({
      supabase: fake([
        pedido({ id: "1", contact_id: "c-pr", contacts: { cidade: "União da Vitória", uf: "PR" } }),
        pedido({ id: "2", contact_id: "c-sc", contacts: { cidade: "UNIAO DA VITORIA", uf: "SC" } }),
      ]),
      ...base,
    });
    expect(r.cidades).toHaveLength(1);
    expect(r.cidades[0]).toMatchObject({ codigoIbge: "4128203", uf: "PR", ufDivergente: true });
    expect(r.cidades[0]!.revisao).toMatchObject({ ufsDivergentes: ["SC"], contatos: 1 });
  });

  it("cidade sem pedido no mês não entra na lista", async () => {
    const r = await vendasPorCidade({
      supabase: fake([pedido({ id: "1", contacts: { cidade: "Mafra", uf: "SC" } })]),
      ...base,
    });
    expect(r.cidades).toHaveLength(1);
    expect(r.cidades[0]!.cidade).toBe("Mafra");
  });
});

describe("vendasPorCidade — totais e faturado (aceite B)", () => {
  it("a soma das linhas, incluindo Sem cidade, fecha o total do mês", async () => {
    const r = await vendasPorCidade({
      supabase: fake([
        pedido({ id: "1", total_cents: 1000, contacts: { cidade: "A", uf: "SC" } }),
        pedido({ id: "2", total_cents: 500, contacts: { cidade: "B", uf: "PR" } }),
        pedido({ id: "3", total_cents: 300, contacts: null }),
      ]),
      ...base,
    });
    expect(r.cidades.reduce((s, c) => s + c.totalPedidosCents, 0)).toBe(1800);
    expect(r.totais.totalPedidosCents).toBe(1800);
    expect(r.cidades.reduce((s, c) => s + c.pedidos, 0)).toBe(3);
  });

  it("faturado por cidade soma só status faturado", async () => {
    const r = await vendasPorCidade({
      supabase: fake([
        pedido({
          id: "1",
          total_cents: 1000,
          status: "faturado",
          contacts: { cidade: "A", uf: "SC" },
        }),
        pedido({
          id: "2",
          total_cents: 700,
          status: "concluido",
          contacts: { cidade: "A", uf: "SC" },
        }),
      ]),
      ...base,
    });
    expect(r.cidades[0]).toMatchObject({ totalPedidosCents: 1700, faturadoCents: 1000 });
    expect(r.totais.faturadoCents).toBe(1000);
  });
});

describe("vendasPorCidade — recebido (aceite D)", () => {
  it("separa pedido aberto, faturado sem pagamento e pago antes de faturar", async () => {
    const r = await vendasPorCidade({
      supabase: fake([
        // Pago antes de faturar: status aprovado, com título e pagamento.
        pedido({
          id: "1",
          status: "aprovado",
          total_cents: 1000,
          contacts: { cidade: "Pago antes", uf: "SC" },
          financial_receivables: [comPagamento(1000, 1000)],
        }),
        // Faturado sem pagamento: tem título, recebido 0 (não "—").
        pedido({
          id: "2",
          status: "faturado",
          total_cents: 2000,
          contacts: { cidade: "Faturado", uf: "SC" },
          financial_receivables: [semTitulo(2000)],
        }),
        // Aberto sem título: recebido "—".
        pedido({
          id: "3",
          status: "concluido",
          total_cents: 500,
          contacts: { cidade: "Aberto", uf: "SC" },
          financial_receivables: [],
        }),
      ]),
      ...base,
    });
    const porCidade = Object.fromEntries(r.cidades.map((c) => [c.cidade, c]));
    expect(porCidade["Pago antes"]).toMatchObject({ recebidoCents: 1000, faturadoCents: 0 });
    expect(porCidade.Faturado).toMatchObject({ recebidoCents: 0, faturadoCents: 2000 });
    expect(porCidade.Aberto).toMatchObject({ recebidoCents: null, faturadoCents: 0 });
    expect(r.totais.recebidoCents).toBe(1000);
    expect(r.totais.faturadoCents).toBe(2000);
  });

  it("título sem order_id fica fora das cidades e vai para o rodapé", async () => {
    const r = await vendasPorCidade({
      supabase: fake(
        [pedido({ id: "1", contacts: { cidade: "A", uf: "SC" } })],
        [{ valor_original_cents: 500 }, { valor_original_cents: 300 }],
      ),
      ...base,
    });
    expect(r.titulosSemPedidoQtd).toBe(2);
    expect(r.titulosSemPedidoCents).toBe(800);
  });
});

describe("vendasPorCidade — participação, ticket e clientes (aceite E)", () => {
  it("participacaoPct é sobre o valor dos pedidos e soma 100,0% por maior resto", async () => {
    const r = await vendasPorCidade({
      supabase: fake([
        pedido({ id: "1", total_cents: 1000, contacts: { cidade: "A", uf: "SC" } }),
        pedido({ id: "2", total_cents: 1000, contacts: { cidade: "B", uf: "SC" } }),
        pedido({ id: "3", total_cents: 1000, contacts: { cidade: "C", uf: "SC" } }),
      ]),
      ...base,
    });
    const soma = r.cidades.reduce((s, c) => s + (c.participacaoPct ?? 0), 0);
    expect(Math.round(soma * 10) / 10).toBe(100);
    expect(r.cidades.map((c) => c.participacaoPct).sort()).toEqual([33.3, 33.3, 33.4]);
  });

  it("total do período zero → participação null, nunca 0", async () => {
    const r = await vendasPorCidade({
      supabase: fake([
        pedido({ id: "1", total_cents: 0, contacts: { cidade: "A", uf: "SC" } }),
        pedido({ id: "2", total_cents: 0, contacts: { cidade: "B", uf: "SC" } }),
      ]),
      ...base,
    });
    expect(r.cidades.every((c) => c.participacaoPct === null)).toBe(true);
  });

  it("ticket médio e clientes distintos por cidade", async () => {
    const r = await vendasPorCidade({
      supabase: fake([
        pedido({
          id: "1",
          contact_id: "c1",
          total_cents: 1000,
          contacts: { cidade: "A", uf: "SC" },
        }),
        pedido({
          id: "2",
          contact_id: "c1",
          total_cents: 500,
          contacts: { cidade: "A", uf: "SC" },
        }),
        pedido({
          id: "3",
          contact_id: "c2",
          total_cents: 900,
          contacts: { cidade: "A", uf: "SC" },
        }),
      ]),
      ...base,
    });
    expect(r.cidades[0]).toMatchObject({ pedidos: 3, clientes: 2, ticketMedioCents: 800 });
    expect(r.totais.clientes).toBe(2);
  });
});

describe("vendasPorCidade — teto e filtro (aceite C/F simulado)", () => {
  it("20.001 linhas: corta em 20.000 e marca cortado", async () => {
    const pedidos = Array.from({ length: 20_001 }, (_, i) =>
      pedido({ id: String(i), contacts: { cidade: "A", uf: "SC" } }),
    );
    const r = await vendasPorCidade({ supabase: fake(pedidos), ...base });
    expect(r.cortado).toBe(true);
    expect(r.totais.pedidos).toBe(20_000);
  });

  it("20.000 linhas exatas não marcam corte", async () => {
    const pedidos = Array.from({ length: 20_000 }, (_, i) =>
      pedido({ id: String(i), contacts: { cidade: "A", uf: "SC" } }),
    );
    const r = await vendasPorCidade({ supabase: fake(pedidos), ...base });
    expect(r.cortado).toBe(false);
    expect(r.totais.pedidos).toBe(20_000);
  });

  it("o corte conta o conjunto JÁ filtrado: 20.001 brutos, 20.000 do vendedor", async () => {
    const pedidos = Array.from({ length: 20_001 }, (_, i) =>
      pedido({
        id: String(i),
        vendedor_user_id: i === 20_000 ? "v2" : "v1",
        contacts: { cidade: "A", uf: "SC" },
      }),
    );
    const r = await vendasPorCidade({ supabase: fake(pedidos), ...base, filtroVendedor: "v1" });
    expect(r.cortado).toBe(false);
    expect(r.totais.pedidos).toBe(20_000);
  });

  it("o filtro de vendedor entra na query e o limite é 20.001", async () => {
    const supabase = fake([]);
    await vendasPorCidade({ supabase, ...base, filtroVendedor: "v1" });
    const chamadas = (supabase as unknown as { chamadas: string[] }).chamadas;
    expect(chamadas).toContain("eq:vendedor_user_id=v1");
    expect(chamadas).toContain("limit:20001");
  });

  it("'sem_vendedor' consulta vendedor_user_id nulo", async () => {
    const supabase = fake([]);
    await vendasPorCidade({ supabase, ...base, filtroVendedor: "sem_vendedor" });
    const chamadas = (supabase as unknown as { chamadas: string[] }).chamadas;
    expect(chamadas).toContain("is:vendedor_user_id=null");
  });
});
