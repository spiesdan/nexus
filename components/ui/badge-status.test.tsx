import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { CategoryTag, StatusPill } from "@/components/ui/status-pill";

afterEach(cleanup);

describe("StatusPill e CategoryTag (F1) — status com ícone + palavra + tinta -fg", () => {
  it("StatusPill renderiza ícone decorativo, palavra e variante -fg/-bg (nunca token-base como texto)", () => {
    render(
      <StatusPill tone="success" icon={<svg data-testid="icone" />}>
        Entregue
      </StatusPill>,
    );
    const pill = screen.getByText("Entregue").closest("[data-status]")!;
    expect(pill).toHaveAttribute("data-status", "success");
    expect(pill.className).toContain("bg-success-bg");
    expect(pill.className).toContain("text-success-fg");
    expect(pill.className).not.toMatch(/(^|\s)text-success(\s|$)/);
    expect(pill.className).toContain("rounded-full");
    const icone = screen.getByTestId("icone");
    expect(icone.parentElement?.getAttribute("aria-hidden")).toBe("true");
    expect(screen.getByText("Entregue")).toBeInTheDocument();
  });

  it("tones de status e categorias mapeiam para variantes semânticas", () => {
    render(
      <>
        <StatusPill tone="warning" icon={<span />}>Vence hoje</StatusPill>
        <StatusPill tone="error" icon={<span />}>Falhou</StatusPill>
        <StatusPill tone="info" icon={<span />}>Sincronizando</StatusPill>
        <CategoryTag tone="mint">Oficina</CategoryTag>
        <CategoryTag tone="sky">Autopeças</CategoryTag>
      </>,
    );
    expect(screen.getByText("Vence hoje").closest("[data-status]")?.className).toContain(
      "text-warning-fg",
    );
    expect(screen.getByText("Falhou").closest("[data-status]")?.className).toContain("text-error-fg");
    expect(screen.getByText("Sincronizando").closest("[data-status]")?.className).toContain(
      "text-info-fg",
    );
    expect(screen.getByText("Oficina").closest("[data-category]")?.className).toContain(
      "text-success-fg",
    );
    expect(screen.getByText("Autopeças").closest("[data-category]")?.className).toContain(
      "text-sky-fg",
    );
  });
});
