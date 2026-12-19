import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";

afterEach(cleanup);

function abrirDialog(busy = false, onOpenChange = vi.fn()) {
  render(
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent busy={busy}>
        <DialogHeader>
          <DialogTitle>Confirmar</DialogTitle>
          <DialogDescription>Descrição</DialogDescription>
        </DialogHeader>
        corpo
      </DialogContent>
    </Dialog>,
  );
  return onOpenChange;
}

function abrirSheet(busy = false, onOpenChange = vi.fn()) {
  render(
    <Sheet open onOpenChange={onOpenChange}>
      <SheetContent busy={busy}>
        <SheetHeader>
          <SheetTitle>Filtros</SheetTitle>
          <SheetDescription>Descrição</SheetDescription>
        </SheetHeader>
        corpo
      </SheetContent>
    </Sheet>,
  );
  return onOpenChange;
}

describe("Dialog e Sheet (F1 / D1-06) — fechar 44/24 com rótulo traduzido", () => {
  it.each([
    ["Dialog", abrirDialog],
    ["Sheet", abrirSheet],
  ] as const)("%s: botão fechar tem 44 px no toque, 24 px no desktop, ícone 18 px e aria-label Fechar", (_nome, abrir) => {
    abrir(false);
    const fechar = screen.getByRole("button", { name: "Fechar" });
    expect(fechar).toHaveAttribute("aria-label", "Fechar");
    expect(fechar.className).toContain("h-11");
    expect(fechar.className).toContain("w-11");
    expect(fechar.className).toContain("lg:h-6");
    expect(fechar.className).toContain("lg:w-6");
    expect(fechar.className).toContain("focus-visible:ring-2");
    const icone = fechar.querySelector("svg");
    expect(icone?.getAttribute("class")).toContain("h-[18px]");
    expect(icone?.getAttribute("class")).toContain("w-[18px]");
    expect(icone?.getAttribute("aria-hidden")).toBe("true");
    // O antigo rótulo em inglês não existe mais no DOM.
    expect(fechar.textContent).not.toContain("Close");
  });

  it("Dialog: busy desabilita fechar e bloqueia Esc", () => {
    const onOpenChange = abrirDialog(true);
    expect(screen.getByRole("button", { name: "Fechar" })).toBeDisabled();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(onOpenChange).not.toHaveBeenCalled();
  });

  it("Sheet: busy desabilita fechar e bloqueia Esc", () => {
    const onOpenChange = abrirSheet(true);
    expect(screen.getByRole("button", { name: "Fechar" })).toBeDisabled();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(onOpenChange).not.toHaveBeenCalled();
  });
});
