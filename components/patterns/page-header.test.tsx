import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { PageHeader } from "@/components/patterns/page-header";

afterEach(cleanup);

describe("PageHeader (F1) — cabeçalho único, chips de visão separados de filtros", () => {
  it("renderiza eyebrow, H1 24/650, subtítulo, ações, visões e filtros em linhas próprias", () => {
    render(
      <PageHeader
        eyebrow="Clientes"
        title="Todos os clientes"
        subtitle="284 cadastrados"
        actions={
          <>
            <button type="button">Novo cliente</button>
            <button type="button">Exportar</button>
          </>
        }
        views={<button type="button">Carteira 96</button>}
        filters={<label>Buscar <input /></label>}
      />,
    );
    const h1 = screen.getByRole("heading", { level: 1, name: "Todos os clientes" });
    expect(h1.className).toContain("text-2xl");
    expect(h1.className).toContain("font-[650]");
    expect(h1.className).toContain("leading-8");
    expect(screen.getByText("Clientes")).toHaveClass("uppercase");
    expect(screen.getByText("284 cadastrados")).toBeInTheDocument();
    const visoes = screen.getByRole("group", { name: "Visões" });
    expect(visoes).toHaveTextContent("Carteira 96");
    expect(visoes).not.toHaveTextContent("Buscar");
    expect(screen.getByRole("button", { name: "Novo cliente" })).toBeInTheDocument();
  });

  it("empilha até lg e aceita headingLevel 2 para cabeçalho embutido", () => {
    render(<PageHeader title="Detalhe" headingLevel={2} />);
    const h2 = screen.getByRole("heading", { level: 2, name: "Detalhe" });
    expect(h2).toBeInTheDocument();
    const header = document.querySelector("[data-slot=page-header]")!;
    expect(header.querySelector(".flex-col")?.className).toContain("lg:flex-row");
  });
});
