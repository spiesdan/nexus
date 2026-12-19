import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";

import { ChartCard, ChartTable } from "@/components/ui/chart-card";

afterEach(cleanup);

const COLUNAS = [
  { key: "situacao", label: "Situação" },
  { key: "clientes", label: "Clientes", align: "right" as const },
];
const LINHAS = [
  { situacao: "Ativos", clientes: 124 },
  { situacao: "Prospects", clientes: 31 },
];

describe("ChartCard e ChartTable (F1 / D1-13) — número nunca só no tooltip", () => {
  it("mantém resumo textual e tabela numérica no DOM mesmo com a tabela recolhida", () => {
    render(
      <ChartCard
        title="Carteira de clientes"
        description="Situação atual"
        unit="clientes"
        period="hoje"
        summary="Ativos: 124; Prospects: 31"
        columns={COLUNAS}
        rows={LINHAS}
        tableCaption="Carteira por situação"
      >
        <div data-testid="grafico">gráfico</div>
      </ChartCard>,
    );
    expect(screen.getByRole("heading", { name: "Carteira de clientes" })).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "Ativos: 124; Prospects: 31" })).toBeInTheDocument();
    const tabela = screen.getByRole("table", { name: "Carteira por situação" });
    expect(tabela).toHaveTextContent("Ativos");
    expect(tabela).toHaveTextContent("124");
    expect(tabela).toHaveTextContent("Prospects");
    expect(tabela).toHaveTextContent("31");
    const botao = screen.getByRole("button", { name: "Ver tabela" });
    expect(botao).toHaveAttribute("aria-expanded", "false");
    expect(botao.className).toContain("min-h-11");
    const wrapper = document.getElementById(botao.getAttribute("aria-controls")!);
    expect(wrapper?.className).toContain("sr-only");
  });

  it("“Ver tabela” alterna a visibilidade e o aria-expanded; tabela fica acessível por teclado", async () => {
    render(
      <ChartCard
        title="Carteira"
        summary="Resumo"
        columns={COLUNAS}
        rows={LINHAS}
        tableCaption="Tabela"
      >
        <div>gráfico</div>
      </ChartCard>,
    );
    const botao = screen.getByRole("button", { name: "Ver tabela" });
    await userEvent.click(botao);
    expect(botao).toHaveAttribute("aria-expanded", "true");
    expect(botao).toHaveTextContent("Ver gráfico");
    expect(document.getElementById(botao.getAttribute("aria-controls")!)?.className).not.toContain(
      "sr-only",
    );
  });

  it("ChartTable usa caption sr-only, escopo de coluna e alinhamento tabular à direita", () => {
    render(<ChartTable caption="Legenda" columns={COLUNAS} rows={LINHAS} />);
    const tabela = screen.getByRole("table", { name: "Legenda" });
    const ths = tabela.querySelectorAll("th");
    expect(ths[0]).toHaveAttribute("scope", "col");
    expect(ths[1]?.className).toContain("text-right");
  });
});
