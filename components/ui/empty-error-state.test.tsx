import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { EmptyState } from "@/components/ui/empty-state";
import { ErrorState } from "@/components/ui/error-state";

afterEach(cleanup);

describe("EmptyState × ErrorState (F1) — vazio não é erro", () => {
  it("EmptyState diz o motivo, o próximo passo e renderiza a ação", () => {
    render(
      <EmptyState
        kind="sem-resultado"
        title="Nenhum cliente encontrado"
        description="Tente outro termo ou limpe os filtros."
        action={<button type="button">Limpar filtros</button>}
      />,
    );
    expect(screen.getByRole("heading", { name: "Nenhum cliente encontrado" })).toBeInTheDocument();
    expect(screen.getByText("Tente outro termo ou limpe os filtros.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Limpar filtros" })).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(document.querySelector('[data-empty-kind="sem-resultado"]')).not.toBeNull();
  });

  it("EmptyState cobre sem permissão sem oferecer retry", () => {
    render(<EmptyState kind="sem-permissao" title="Sem acesso" description="Peça a um gestor." />);
    expect(document.querySelector('[data-empty-kind="sem-permissao"]')).not.toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("ErrorState tem role alert, causa e retry que chama onRetry; retrying vira loading", async () => {
    const onRetry = vi.fn();
    const { rerender } = render(
      <ErrorState description="A conexão caiu." onRetry={onRetry} />,
    );
    expect(screen.getByRole("alert")).toHaveTextContent("Não foi possível carregar");
    expect(screen.getByRole("alert")).toHaveTextContent("A conexão caiu.");
    await userEvent.click(screen.getByRole("button", { name: "Tentar de novo" }));
    expect(onRetry).toHaveBeenCalledTimes(1);

    rerender(<ErrorState description="A conexão caiu." onRetry={onRetry} retrying />);
    const botao = screen.getByRole("button", { name: "Tentar de novo" });
    expect(botao).toHaveAttribute("aria-busy", "true");
    expect(botao).toBeDisabled();
  });
});
