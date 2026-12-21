import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

afterEach(cleanup);

describe("Tabs (F1 / D1-10)", () => {
  it("roles ARIA do Radix, alvo 44 px no toque, foco visível e aba ativa trazida à vista", async () => {
    const scrollIntoView = vi.fn();
    Element.prototype.scrollIntoView = scrollIntoView;
    render(
      <Tabs defaultValue="pedidos">
        <TabsList>
          <TabsTrigger value="visao">Visão geral</TabsTrigger>
          <TabsTrigger value="pedidos">Pedidos</TabsTrigger>
        </TabsList>
        <TabsContent value="visao">Visão</TabsContent>
        <TabsContent value="pedidos">Lista de pedidos</TabsContent>
      </Tabs>,
    );
    const abas = screen.getAllByRole("tab");
    expect(abas).toHaveLength(2);
    const ativa = screen.getByRole("tab", { name: "Pedidos" });
    expect(ativa).toHaveAttribute("aria-selected", "true");
    expect(ativa.className).toContain("min-h-11");
    expect(ativa.className).toContain("lg:min-h-9");
    expect(ativa.className).toContain("focus-visible:ring-2");
    expect(scrollIntoView).toHaveBeenCalled();
    expect(screen.getByRole("tabpanel")).toHaveTextContent("Lista de pedidos");

    await userEvent.click(abas[0]!);
    expect(abas[0]).toHaveAttribute("aria-selected", "true");
    await userEvent.keyboard("{ArrowRight}");
    expect(screen.getByRole("tab", { name: "Pedidos" })).toHaveAttribute("aria-selected", "true");
  });
});
