/**
 * FILTROS DO MAPA (C3) — parsing compartilhado com o GET /shipments.
 *
 * O contrato B1 congelou: `pagina`/`limite`/`busca`/`status` usam o mesmo
 * schema/parsing/mensagens do `GET /shipments`; `cidade`/`equipe`/`de`/`ate`
 * seguem o mesmo estilo; `de`/`ate` aceitam dia inteiro UTC ou ISO com offset
 * e `de > ate` é 422. Nada aqui toca banco.
 */
import { describe, expect, it } from "vitest";

import {
  buscarIdsDeCargasPorTermos,
  condicaoDeBuscaPorCliente,
  condicoesDeBuscaDaCarga,
  ERRO_LISTA_DE_CARGAS,
  instanteDoFiltro,
  interpretarFiltrosDoMapa,
  parseStatusDoMapa,
} from "@/lib/api/expedicao-lista";

function qs(url: string): URLSearchParams {
  return new URL(`http://localhost/api/v1/shipments/mapa${url}`).searchParams;
}

describe("interpretarFiltrosDoMapa — base compartilhada com GET /shipments", () => {
  it("default: as duas cargas ativas, pagina 1, limite 50", () => {
    const r = interpretarFiltrosDoMapa(qs(""));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.filtros.status).toEqual(["montando", "em_rota"]);
    expect(r.filtros.pagina).toBe(1);
    expect(r.filtros.limite).toBe(50);
  });

  it("limite acima de 200 e pagina inválida → mesma mensagem do GET /shipments", () => {
    const acima = interpretarFiltrosDoMapa(qs("?limite=201"));
    expect(acima.ok).toBe(false);
    if (!acima.ok) expect(acima.message).toBe(ERRO_LISTA_DE_CARGAS);

    const paginaZero = interpretarFiltrosDoMapa(qs("?pagina=0"));
    expect(paginaZero.ok).toBe(false);
    if (!paginaZero.ok) expect(paginaZero.message).toBe(ERRO_LISTA_DE_CARGAS);

    const buscaLonga = interpretarFiltrosDoMapa(qs(`?busca=${"x".repeat(121)}`));
    expect(buscaLonga.ok).toBe(false);
  });

  it("status aceita vírgula e parâmetro repetido; concluida/cancelada → inválido", () => {
    expect(parseStatusDoMapa(["em_rota,montando", "em_rota"])).toEqual({
      ok: true,
      status: ["em_rota", "montando"],
    });
    expect(parseStatusDoMapa(["concluida"])).toEqual({ ok: false, invalidos: ["concluida"] });
    expect(parseStatusDoMapa(["montando", "cancelada"])).toEqual({
      ok: false,
      invalidos: ["cancelada"],
    });
    const r = interpretarFiltrosDoMapa(qs("?status=montando,concluida"));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.details).toEqual({ status: ["concluida"] });
  });
});

describe("período de/até — dia inteiro UTC e ISO com offset", () => {
  it("YYYY-MM-DD: de é 00:00:00.000Z e ate é 23:59:59.999Z", () => {
    expect(instanteDoFiltro("2026-12-25", false)).toBe("2026-12-25T00:00:00.000Z");
    expect(instanteDoFiltro("2026-12-25", true)).toBe("2026-12-25T23:59:59.999Z");
  });

  it("ISO com offset é normalizado para UTC (virada de dia)", () => {
    // 25/12 23:30 em -03:00 → 26/12 02:30 UTC.
    expect(instanteDoFiltro("2026-12-25T23:30:00-03:00", false)).toBe(
      "2026-12-26T02:30:00.000Z",
    );
    expect(instanteDoFiltro("2026-12-25T23:30:00-03:00", true)).toBe(
      "2026-12-26T02:30:00.000Z",
    );
    expect(instanteDoFiltro("2026-12-25T01:00:00+02:00", true)).toBe(
      "2026-12-24T23:00:00.000Z",
    );
  });

  it("data inexistente, formato solto ou sem offset → inválido", () => {
    expect(instanteDoFiltro("2026-02-31", false)).toBeNull();
    expect(instanteDoFiltro("25/12/2026", false)).toBeNull();
    expect(instanteDoFiltro("2026-12-25T10:00:00", false)).toBeNull();
    expect(instanteDoFiltro("2026-12-25T25:00:00Z", false)).toBeNull();
  });

  it("de > ate → 422; mesmo dia vale; offset que vira o dia anterior também vale", () => {
    const invertido = interpretarFiltrosDoMapa(qs("?de=2026-12-26&ate=2026-12-25"));
    expect(invertido.ok).toBe(false);
    if (!invertido.ok) expect(invertido.message).toMatch(/de deve ser menor ou igual a ate/);

    const mesmoDia = interpretarFiltrosDoMapa(qs("?de=2026-12-25&ate=2026-12-25"));
    expect(mesmoDia.ok).toBe(true);
    if (mesmoDia.ok) {
      expect(mesmoDia.filtros.de).toBe("2026-12-25T00:00:00.000Z");
      expect(mesmoDia.filtros.ate).toBe("2026-12-25T23:59:59.999Z");
    }

    const virada = interpretarFiltrosDoMapa(
      qs("?de=2026-12-25T01:00:00%2B02:00&ate=2026-12-25"),
    );
    expect(virada.ok).toBe(true);
    if (virada.ok) {
      expect(virada.filtros.de).toBe("2026-12-24T23:00:00.000Z");
      expect(virada.filtros.ate).toBe("2026-12-25T23:59:59.999Z");
    }

    const invalido = interpretarFiltrosDoMapa(qs("?de=2026-99-99"));
    expect(invalido.ok).toBe(false);
    if (!invalido.ok) expect(invalido.details).toHaveProperty("de");
  });
});

describe("busca usa cláusulas separadas e `referencedTable` (PostgREST 16 sem caminho pontilhado)", () => {
  it("termo da carga fica só em placa/motorista/número; cliente em outra cláusula", () => {
    expect(condicoesDeBuscaDaCarga("ABC")).toEqual([
      "placa.ilike.%ABC%",
      "motorista_nome.ilike.%ABC%",
    ]);
    expect(condicoesDeBuscaDaCarga("123")).toEqual([
      "placa.ilike.%123%",
      "motorista_nome.ilike.%123%",
      "numero.eq.123",
    ]);
    for (const cond of condicoesDeBuscaDaCarga("ABC")) {
      expect(cond).not.toContain("shipment_orders.");
      expect(cond).not.toContain("commercial_orders.");
      expect(cond).not.toContain("cliente_nome");
    }
    // O nome do cliente é filtrado em cláusula própria, com referencedTable.
    expect(condicaoDeBuscaPorCliente("Cliente A")).toBe("cliente_nome.ilike.%Cliente A%");
    expect(condicaoDeBuscaPorCliente("50%")).toBe("cliente_nome.ilike.%50%%");
  });

  it("termos literais com vírgula/parêntese não quebram o DSL do or=", () => {
    // `termosDeBusca` já removeu o DSL; o helper não recebe a string crua.
    expect(condicoesDeBuscaDaCarga("chave").join(",")).not.toMatch(/[()]/);
    expect(condicaoDeBuscaPorCliente("3m")).toBe("cliente_nome.ilike.%3m%");
  });

  it("une carga×cliente por termo e intersecta entre termos (E) sem duplicar", async () => {
    type Chamada = { expressao: string; referencedTable?: string };
    const chamadas: Chamada[] = [];
    const respostas: Record<string, { id: string; created_at: string }[]> = {
      "carga:ABC": [{ id: "s1", created_at: "2026-12-25T10:00:00Z" }],
      "cliente:ABC": [
        { id: "s2", created_at: "2026-12-25T11:00:00Z" },
        { id: "s1", created_at: "2026-12-25T10:00:00Z" },
      ],
      "carga:123": [{ id: "s1", created_at: "2026-12-25T10:00:00Z" }],
      "cliente:123": [],
    };
    const cliente = {
      from: () => {
        const q: Record<string, unknown> = {};
        let expressao = "";
        let referencedTable: string | undefined;
        let ehCarga = false;
        q.select = () => q;
        q.eq = () => q;
        q.in = () => q;
        q.gte = () => q;
        q.lte = () => q;
        q.order = () => q;
        q.range = () => {
          const termo = expressao.includes("123") ? "123" : "ABC";
          ehCarga = expressao.includes("placa.ilike.");
          return Promise.resolve({
            data: respostas[`${ehCarga ? "carga" : "cliente"}:${termo}`] ?? [],
            error: null,
          });
        };
        q.or = (expressaoOr: string, opcoes?: { referencedTable?: string }) => {
          expressao = expressaoOr;
          referencedTable = opcoes?.referencedTable;
          chamadas.push({ expressao: expressaoOr, referencedTable });
          return q;
        };
        return q;
      },
    };

    const r = await buscarIdsDeCargasPorTermos(
      cliente as never,
      { organizationId: "org-1" },
      ["ABC", "123"],
    );
    expect(r.erro).toBeNull();
    // s1 casa "ABC" (carga) e "123" (carga); s2 só casa "ABC" (cliente).
    expect(r.ids).toEqual(["s1"]);
    expect(chamadas).toHaveLength(4);
    expect(chamadas.filter((c) => c.referencedTable === "shipment_orders.commercial_orders")).toHaveLength(2);
    for (const c of chamadas) {
      expect(c.expressao).not.toContain("shipment_orders.");
      expect(c.expressao).not.toContain("commercial_orders.");
    }
  });
});
