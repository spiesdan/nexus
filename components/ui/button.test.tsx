import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { Button } from "@/components/ui/button";

afterEach(cleanup);

const noop = () => undefined;

describe("Button (F1) — alvo, raio, loading e variantes", () => {
  it("usa raio 8 e piso de toque 44 px abaixo de lg, compacto em lg+", () => {
    render(<Button onClick={noop}>Salvar</Button>);
    const b = screen.getByRole("button", { name: "Salvar" });
    expect(b.className).toContain("rounded-md");
    expect(b.className).not.toContain("rounded-full");
    expect(b.className).toContain("h-11");
    expect(b.className).toContain("lg:h-9");
    expect(b.className).toContain("focus-visible:ring-2");
    expect(b.className).toContain("focus-visible:ring-offset-2");
  });

  it("tamanhos 32/36/44: sm=32 em lg, default=36 em lg, lg=44", () => {
    render(
      <>
        <Button size="sm" onClick={noop}>P</Button>
        <Button onClick={noop}>M</Button>
        <Button size="lg" onClick={noop}>G</Button>
        <Button size="icon" aria-label="Ícone" onClick={noop}>
          i
        </Button>
      </>,
    );
    expect(screen.getByRole("button", { name: "P" }).className).toContain("lg:h-8");
    expect(screen.getByRole("button", { name: "M" }).className).toContain("lg:h-9");
    expect(screen.getByRole("button", { name: "G" }).className).toContain("h-11");
    expect(screen.getByRole("button", { name: "G" }).className).not.toContain("lg:h-9");
    const icone = screen.getByRole("button", { name: "Ícone" });
    expect(icone.className).toContain("h-11");
    expect(icone.className).toContain("w-11");
    expect(icone.className).toContain("lg:h-9");
    expect(icone.className).toContain("lg:w-9");
  });

  it("loading mantém o rótulo, liga aria-busy, desabilita e bloqueia duplo clique", async () => {
    const onClick = vi.fn();
    render(
      <Button loading onClick={onClick}>
        Salvando…
      </Button>,
    );
    const b = screen.getByRole("button", { name: "Salvando…" });
    expect(b).toHaveAttribute("aria-busy", "true");
    expect(b).toBeDisabled();
    await userEvent.click(b);
    expect(onClick).not.toHaveBeenCalled();
    expect(b.querySelector("svg")?.getAttribute("aria-hidden")).toBe("true");
  });

  it("variantes primária e destrutiva usam os pares canônicos de token", () => {
    render(
      <>
        <Button onClick={noop}>Primária</Button>
        <Button variant="destructive" onClick={noop}>Destrutiva</Button>
        <Button variant="secondary" onClick={noop}>Secundária</Button>
        <Button variant="ghost" onClick={noop}>Ghost</Button>
        <Button variant="link" onClick={noop}>Link</Button>
      </>,
    );
    const primaria = screen.getByRole("button", { name: "Primária" });
    expect(primaria.className).toContain("bg-accent");
    expect(primaria.className).toContain("text-accent-foreground");
    const destrutiva = screen.getByRole("button", { name: "Destrutiva" });
    expect(destrutiva.className).toContain("bg-destructive");
    expect(destrutiva.className).toContain("text-destructive-foreground");
  });
});
