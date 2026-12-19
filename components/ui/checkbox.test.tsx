import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { Checkbox } from "@/components/ui/checkbox";

afterEach(cleanup);

describe("Checkbox (F1 / D1-07)", () => {
  it("caixa visual 16 px com área clicável 44 px no toque e 24 px no desktop", () => {
    const { container } = render(<Checkbox label="Selecionar cliente" />);
    const input = screen.getByRole("checkbox", { name: "Selecionar cliente" });
    expect(input.className).toContain("size-4");
    const label = container.querySelector("label")!;
    expect(label.className).toContain("min-h-11");
    expect(label.className).toContain("min-w-11");
    expect(label.className).toContain("lg:min-h-6");
    expect(label.className).toContain("lg:min-w-6");
  });

  it("alterna ao clicar no rótulo e expõe estado indeterminado ao leitor", async () => {
    const onChange = vi.fn();
    const { rerender } = render(<Checkbox label="Todos" onChange={onChange} />);
    const input = screen.getByRole("checkbox", { name: "Todos" }) as HTMLInputElement;
    await userEvent.click(screen.getByText("Todos"));
    expect(onChange).toHaveBeenCalled();
    rerender(<Checkbox label="Todos" indeterminate onChange={onChange} />);
    expect(input.indeterminate).toBe(true);
  });

  it("sem rótulo usa aria-label e mantém a área de toque", () => {
    const { container } = render(<Checkbox aria-label="Selecionar todos" />);
    const input = screen.getByRole("checkbox", { name: "Selecionar todos" });
    expect(input).toBeInTheDocument();
    const alvo = container.querySelector("span > span");
    expect(alvo?.className).toContain("min-h-11");
    expect(alvo?.className).toContain("lg:min-h-6");
  });
});
