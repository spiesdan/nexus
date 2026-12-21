import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { SegmentedControl } from "@/components/ui/segmented-control";

afterEach(cleanup);

describe("SegmentedControl (F1 / D1-21)", () => {
  it("expõe grupo rotulado e aria-pressed no ativo, com alvo 44 px no toque", async () => {
    const onValueChange = vi.fn();
    render(
      <SegmentedControl
        ariaLabel="Tipo de emissão"
        value="pedido"
        onValueChange={onValueChange}
        options={[
          { value: "pedido", label: "NF-e de pedido" },
          { value: "avulsa", label: "NF-e de venda avulsa" },
        ]}
      />,
    );
    const grupo = screen.getByRole("group", { name: "Tipo de emissão" });
    expect(grupo).toBeInTheDocument();
    const pedido = screen.getByRole("button", { name: "NF-e de pedido" });
    const avulsa = screen.getByRole("button", { name: "NF-e de venda avulsa" });
    expect(pedido).toHaveAttribute("aria-pressed", "true");
    expect(avulsa).toHaveAttribute("aria-pressed", "false");
    expect(pedido.className).toContain("min-h-11");
    expect(pedido.className).toContain("lg:min-h-9");
    expect(pedido.className).toContain("focus-visible:ring-2");
    expect(pedido.className).toContain("bg-accent-soft");
    expect(pedido.className).toContain("text-accent-ink");
    await userEvent.click(avulsa);
    expect(onValueChange).toHaveBeenCalledWith("avulsa");
  });

  it("respeita disabled e não dispara troca", async () => {
    const onValueChange = vi.fn();
    render(
      <SegmentedControl
        ariaLabel="Filtro"
        value="a"
        onValueChange={onValueChange}
        options={[
          { value: "a", label: "A" },
          { value: "b", label: "B", disabled: true },
        ]}
      />,
    );
    await userEvent.click(screen.getByRole("button", { name: "B" }));
    expect(onValueChange).not.toHaveBeenCalled();
  });
});
