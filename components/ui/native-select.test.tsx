import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { NativeSelect } from "@/components/ui/native-select";

afterEach(cleanup);

describe("NativeSelect (F1 / D1-08)", () => {
  it("aplica bg-bg + border-border-control, raio 8, toque 44 e foco/erro explícitos", () => {
    render(
      <NativeSelect aria-label="Cidade" defaultValue="ponta">
        <option value="ponta">Ponta Grossa</option>
        <option value="irati">Irati</option>
      </NativeSelect>,
    );
    const select = screen.getByRole("combobox", { name: "Cidade" });
    expect(select.tagName).toBe("SELECT");
    expect(select.className).toContain("bg-bg");
    expect(select.className).toContain("border-border-control");
    expect(select.className).toContain("rounded-lg");
    expect(select.className).toContain("h-11");
    expect(select.className).toContain("lg:h-10");
    expect(select.className).toContain("hover:border-accent-ink");
    expect(select.className).toContain("focus-visible:ring-2");
    expect(select.className).toContain("aria-[invalid=true]:border-error");
    expect(select.className).not.toMatch(/(?:^|\s)border-border(?:\s|$)/);
    expect(select.className).not.toContain("bg-background");
    expect(screen.getAllByRole("option")).toHaveLength(2);
  });

  it("aceita aria-invalid e aria-describedby do Field e mantém a seta decorativa", () => {
    const { container } = render(
      <NativeSelect aria-label="UF" aria-invalid="true" aria-describedby="uf-erro">
        <option value="PR">PR</option>
      </NativeSelect>,
    );
    const select = screen.getByRole("combobox", { name: "UF" });
    expect(select).toHaveAttribute("aria-invalid", "true");
    expect(select).toHaveAttribute("aria-describedby", "uf-erro");
    expect(container.querySelector("svg")?.getAttribute("aria-hidden")).toBe("true");
    expect(container.querySelector("svg")?.getAttribute("class")).toContain("h-4");
    expect(container.querySelector("svg")?.getAttribute("class")).toContain("w-4");
  });
});
