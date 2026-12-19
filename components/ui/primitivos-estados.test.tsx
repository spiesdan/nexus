import fs from "node:fs";
import path from "node:path";

import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { Card } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";

afterEach(cleanup);

describe("Estados dos primitivos (F1) — 15 estados da D2 §3.5", () => {
  it("Card em repouso não usa sombra", () => {
    const { container } = render(<Card data-testid="card">conteúdo</Card>);
    const card = screen.getByTestId("card");
    expect(card.className).not.toContain("shadow");
    expect(container.textContent).toContain("conteúdo");
  });

  it("Skeleton é decorativo e não anuncia conteúdo falso", () => {
    const { container } = render(<Skeleton data-testid="sk" />);
    const sk = container.querySelector('[data-testid="sk"]');
    expect(sk?.getAttribute("aria-hidden")).toBe("true");
  });

  it("Label e Switch preservam rótulo associado e estado desabilitado visível", () => {
    render(
      <>
        <Label htmlFor="x">Rótulo</Label>
        <Switch id="x" aria-label="Ativo" disabled />
      </>,
    );
    const sw = screen.getByRole("switch", { name: "Ativo" });
    expect(sw).toBeDisabled();
    expect(sw.className).toContain("disabled:");
  });

  it("os estados de interação estão documentados em DESIGN.md (15 estados, não 13)", () => {
    const design = fs.readFileSync(path.join(process.cwd(), "DESIGN.md"), "utf8");
    expect(design).toMatch(/15 estados/);
    for (const estado of [
      "Repouso",
      "Hover",
      "Pressionado",
      "Foco visível",
      "Selecionado",
      "Desabilitado",
      "Somente leitura",
      "Carregando (ação)",
      "Carregando (página)",
      "Sucesso",
      "Aviso",
      "Erro",
      "Offline/desatualizado",
      "Vazio",
      "Recorte/amostra",
    ]) {
      expect(design, estado).toContain(estado);
    }
  });
});
