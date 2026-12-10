import { describe, expect, it } from "vitest";

import { historicoDeCompra } from "./radar-compras";

function ped(id: string, dia: string, total: number, status = "faturado", origem = "vendedor"): {
  id: string; contact_id: string; total_cents: number; status: string; origem: string; created_at: string;
} {
  // Meio-dia UTC = mesmo dia em São Paulo: mantém o teste legível em dias.
  return { id, contact_id: "c1", total_cents: total, status, origem, created_at: `${dia}T12:00:00Z` };
}

describe("historicoDeCompra", () => {
  it("exemplo da spec: recompra atrasada com atraso de 8 dias", () => {
    const pedidos = [
      ped("a", "2026-01-01", 500000),
      ped("b", "2026-01-23", 540000),
      ped("c", "2026-02-15", 490000),
      ped("d", "2026-03-08", 520000),
      ped("e", "2026-03-31", 510000),
    ];
    const h = historicoDeCompra(pedidos, "c1", "2026-04-30");
    expect(h.qtd_pedidos).toBe(5);
    expect(h.ultima_compra).toBe("2026-03-31");
    expect(h.dias_sem_compra).toBe(30);
    expect(h.intervalo_mediano_dias).toBe(22.5);
    expect(h.atraso_dias).toBe(8);
    expect(h.situacao).toBe("recompra_atrasada");
    expect(h.ticket_medio_cents).toBe(512000);
    expect(h.ultimos).toHaveLength(4);
  });

  it("pedido aberto vira em_voo, não perdido", () => {
    const pedidos = [
      ped("a", "2026-01-01", 100000),
      ped("b", "2026-01-26", 100000),
      { ...ped("c", "2026-04-28", 480000, "rascunho"), contact_id: "c1" },
    ];
    const h = historicoDeCompra(pedidos, "c1", "2026-05-10");
    expect(h.situacao).toBe("em_voo");
    expect(h.pedido_aberto_id).toBe("c");
  });

  it("cancelado não conta como compra, mas sinaliza sem nova", () => {
    const pedidos = [ped("a", "2026-01-01", 820000), ped("b", "2026-02-01", 820000, "cancelado")];
    const h = historicoDeCompra(pedidos, "c1", "2026-02-10");
    expect(h.qtd_pedidos).toBe(1);
    expect(h.situacao).toBe("cancelado_sem_nova");
    expect(h.cancelado_total_cents).toBe(820000);
  });

  it("orçamento não é compra, mas é oportunidade", () => {
    const pedidos = [ped("a", "2026-01-01", 100000), ped("b", "2026-04-28", 780000, "rascunho")];
    const h = historicoDeCompra(pedidos, "c1", "2026-05-06");
    expect(h.qtd_pedidos).toBe(1);
    expect(h.orcamento_total_cents).toBe(780000);
    expect(h.situacao).toBe("oportunidade_aberta");
  });

  it("sem pedidos é novo, com um é primeira compra", () => {
    expect(historicoDeCompra([], "c1", "2026-05-06").situacao).toBe("novo_sem_compras");
    expect(historicoDeCompra([ped("a", "2026-05-01", 5000)], "c1", "2026-05-06").situacao).toBe("primeira_compra");
  });

  it("pedido futuro não conta e duplicado conta uma vez", () => {
    const pedidos = [
      ped("a", "2026-05-01", 5000),
      ped("a", "2026-05-01", 5000),
      { ...ped("b", "2026-12-01", 9000), contact_id: "c1" },
    ];
    const h = historicoDeCompra(pedidos, "c1", "2026-05-06");
    expect(h.qtd_pedidos).toBe(1);
  });

  it("pedidos do mesmo dia são 1 ocasião: sem intervalo, sem atraso, primeira compra", () => {
    const pedidos = [
      ped("a", "2024-11-06", 8390),
      ped("b", "2024-11-06", 20200),
    ];
    const h = historicoDeCompra(pedidos, "c1", "2026-09-07");
    expect(h.qtd_pedidos).toBe(2);
    expect(h.intervalo_mediano_dias).toBeNull();
    expect(h.intervalo_medio_dias).toBeNull();
    expect(h.atraso_dias).toBe(0);
    expect(h.situacao).toBe("primeira_compra");
    expect(h.ticket_medio_cents).toBe(14295);
  });

  it("mesmo dia + compra posterior: o intervalo ignora o volume do dia", () => {
    const pedidos = [
      ped("a", "2024-11-06", 8390),
      ped("b", "2024-11-06", 20200),
      ped("c", "2024-12-06", 10000),
    ];
    const h = historicoDeCompra(pedidos, "c1", "2026-09-07");
    expect(h.intervalo_mediano_dias).toBe(30);
    expect(h.intervalo_medio_dias).toBe(30);
  });

  it("atraso maior que o intervalo vira alto risco", () => {
    const pedidos = [ped("a", "2026-01-01", 100000), ped("b", "2026-01-25", 100000)];
    const h = historicoDeCompra(pedidos, "c1", "2026-03-21");
    // intervalo 24, parado há 55 → atraso 31 > 24
    expect(h.situacao).toBe("em_risco");
    expect(h.atraso_dias).toBe(31);
  });

  it("canal predominante e última origem preservados", () => {
    const pedidos = [
      ped("a", "2026-01-01", 100, "faturado", "vendedor"),
      ped("b", "2026-02-01", 100, "faturado", "whatsapp"),
      ped("c", "2026-03-01", 100, "faturado", "vendedor"),
    ];
    expect(historicoDeCompra(pedidos, "c1", "2026-03-10").canal_predominante).toBe("vendedor");
  });
});

describe("dia comercial no fuso da consulta", () => {
  // 2026-12-10T02:00:00Z = 09/12 23:00 em São Paulo. Com o corte UTC antigo
  // (`created_at.slice(0, 10)`) o pedido nascia em 10/12, caía como "no futuro"
  // contra hoje=09/12 e sumia da ficha do cliente.
  const pedidoDaNoite = {
    id: "noite",
    contact_id: "c1",
    total_cents: 12500,
    status: "faturado",
    origem: "whatsapp",
    created_at: "2026-12-10T02:00:00Z",
  };

  it("pedido às 23h em São Paulo conta no dia comercial, não no dia UTC", () => {
    const h = historicoDeCompra([pedidoDaNoite], "c1", "2026-12-09", "America/Sao_Paulo");
    expect(h.situacao).toBe("primeira_compra");
    expect(h.primeira_compra).toBe("2026-12-09");
    expect(h.faturamento_cents).toBe(12500);
  });

  it("não zera o resumo de quem acabou de comprar (regressão do Cliente 360)", () => {
    const h = historicoDeCompra(
      [ped("a", "2026-11-01", 10000), pedidoDaNoite],
      "c1",
      "2026-12-09",
      "America/Sao_Paulo",
    );
    expect(h.qtd_pedidos).toBe(2);
    expect(h.faturamento_cents).toBe(22500);
    expect(h.ultima_compra).toBe("2026-12-09");
  });

  it("a virada da meia-noite em São Paulo separa os dias", () => {
    // 03:30Z = 00:30 em São Paulo: já é dia 10.
    const virada = { ...pedidoDaNoite, id: "virada", created_at: "2026-12-10T03:30:00Z" };
    expect(historicoDeCompra([virada], "c1", "2026-12-09", "America/Sao_Paulo").situacao).toBe(
      "novo_sem_compras",
    );
    expect(historicoDeCompra([virada], "c1", "2026-12-10", "America/Sao_Paulo").situacao).toBe(
      "primeira_compra",
    );
  });
});
