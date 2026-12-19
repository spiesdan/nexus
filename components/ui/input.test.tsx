import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";

afterEach(cleanup);

describe("Input e Textarea (F1) — borda de campo, toque, erro e somente leitura", () => {
  it("Input usa bg-bg + border-border-control, 44 px no toque e 40 px no desktop", () => {
    render(<Input aria-label="Nome" />);
    const el = screen.getByRole("textbox", { name: "Nome" });
    expect(el.className).toContain("bg-bg");
    expect(el.className).toContain("border-border-control");
    expect(el.className).not.toMatch(/(?:^|\s)border-border(?:\s|$)/);
    expect(el.className).not.toContain("bg-background");
    expect(el.className).toContain("h-11");
    expect(el.className).toContain("lg:h-10");
    expect(el.className).toContain("focus-visible:ring-2");
    expect(el.className).toContain("aria-[invalid=true]:border-error");
  });

  it("erro liga aria-invalid e somente leitura é distinto de desabilitado", () => {
    render(
      <>
        <Input aria-label="Com erro" aria-invalid="true" aria-describedby="erro-a" />
        <Input aria-label="Somente leitura" readOnly value="fixo" onChange={() => {}} />
        <Textarea aria-label="Observação" aria-invalid="true" />
      </>,
    );
    expect(screen.getByRole("textbox", { name: "Com erro" })).toHaveAttribute(
      "aria-invalid",
      "true",
    );
    const ro = screen.getByRole("textbox", { name: "Somente leitura" });
    expect(ro).toHaveAttribute("readonly");
    expect(ro.className).toContain("read-only:bg-surface-elevated");
    expect(ro.className).toContain("read-only:border-border");
    const ta = screen.getByRole("textbox", { name: "Observação" });
    expect(ta.className).toContain("border-border-control");
    expect(ta.className).toContain("bg-bg");
    expect(ta.className).toContain("aria-[invalid=true]:border-error");
  });
});
