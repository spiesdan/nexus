/**
 * C1-D — o bloco “Por produto / Curva ABC” só avisa recorte quando o total REAL
 * supera o mostrado; sem corte (ou sem total medido) nada aparece.
 */
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (chave: string) => chave }));

import {
  RelatoriosClient,
  type RecorteDosProdutos,
} from "@/app/app/relatorios/_client";

afterEach(cleanup);

const TEXTOS = {
  titulo: "Relatórios",
  subtitulo: "Vendas por vendedor, cliente e produto — com Curva ABC.",
  periodo: "Período (dias)",
  porVendedor: "Por vendedor",
  porCliente: "Por cliente (top 20)",
  porProduto: "Por produto",
  curvaAbc: "Curva ABC",
  classe: "Classe",
  qtd: "Qtd",
  total: "Total",
  ticket: "Ticket",
  exportar: "Exportar CSV",
  vazio: "Sem vendas no período.",
  recortePedidos: "pedidos em Por produto / Curva ABC",
  recorteItens: "itens em Por produto / Curva ABC",
};

function renderizar(recorteProdutos: RecorteDosProdutos) {
  return render(
    <RelatoriosClient
      dias={30}
      porVendedor={[]}
      abcClientes={[]}
      abcProdutos={[
        {
          chave: "Produto Exemplo (exemplo)",
          rotulo: "Produto Exemplo (exemplo)",
          qtd: 3,
          total_cents: 3000,
          ticket_medio_cents: 1000,
          pct_acumulado: 100,
          classe: "A",
        },
      ]}
      recorteProdutos={recorteProdutos}
      textos={TEXTOS}
    />,
  );
}

const SEM_CORTE: RecorteDosProdutos = {
  pedidosMostrados: 1000,
  totalPedidos: 1000,
  idsValidos: 1000,
  itensMostrados: 10000,
  totalItens: 10000,
};

describe("Relatórios — recorte real do bloco Por produto / Curva ABC", () => {
  it("mostra pedidos e itens recortados com os totais reais", () => {
    renderizar({
      pedidosMostrados: 1000,
      totalPedidos: 2500,
      idsValidos: 2500,
      itensMostrados: 10000,
      totalItens: 25000,
    });

    const avisos = screen.getAllByRole("status");
    expect(avisos).toHaveLength(2);
    expect(avisos[0]).toHaveTextContent(
      "Mostrando 1000 de 2500 pedidos em Por produto / Curva ABC.",
    );
    expect(avisos[1]).toHaveTextContent("Mostrando 10000 de 25000 itens em Por produto / Curva ABC.");
  });

  it("sem corte não exibe aviso nenhum", () => {
    renderizar(SEM_CORTE);

    expect(screen.queryByRole("status")).toBeNull();
    expect(screen.queryByText(/Mostrando/)).toBeNull();
  });

  it("só avisa pedidos quando só o teto de ids/pedidos atuou", () => {
    renderizar({
      pedidosMostrados: 1000,
      totalPedidos: 1500,
      idsValidos: 1500,
      itensMostrados: 500,
      totalItens: 500,
    });

    const avisos = screen.getAllByRole("status");
    expect(avisos).toHaveLength(1);
    expect(avisos[0]).toHaveTextContent("Mostrando 1000 de 1500 pedidos em Por produto / Curva ABC.");
    expect(screen.queryByText(/itens em Por produto/)).toBeNull();
  });

  it("só avisa itens quando só o teto de itens atuou", () => {
    renderizar({
      pedidosMostrados: 1000,
      totalPedidos: 1000,
      idsValidos: 1000,
      itensMostrados: 10000,
      totalItens: 10001,
    });

    const avisos = screen.getAllByRole("status");
    expect(avisos).toHaveLength(1);
    expect(avisos[0]).toHaveTextContent("Mostrando 10000 de 10001 itens em Por produto / Curva ABC.");
  });

  it("total não medido (null) não vira número estimado", () => {
    renderizar({
      pedidosMostrados: 1000,
      totalPedidos: null,
      idsValidos: 1000,
      itensMostrados: 10000,
      totalItens: null,
    });

    expect(screen.queryByRole("status")).toBeNull();
    expect(screen.queryByText(/Mostrando/)).toBeNull();
  });

  it("mantém o período em dias e os links de 7/30/90", () => {
    renderizar(SEM_CORTE);

    expect(screen.getAllByRole("link").map((a) => a.getAttribute("href"))).toEqual([
      "/app/relatorios?dias=7",
      "/app/relatorios?dias=30",
      "/app/relatorios?dias=90",
    ]);
    expect(screen.getByText("Produto Exemplo (exemplo)")).toBeTruthy();
  });
});
