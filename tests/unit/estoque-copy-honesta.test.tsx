/**
 * D1-15 / U11 — COPY HONESTA DE ESTOQUE.
 *
 * Texto aprovado verbatim pelo Produto: "Saldo do catálogo · não há reserva de
 * estoque". A tela não cria campos, abas nem botões de reserva, inventário ou
 * estoque mínimo — só declara que o saldo do catálogo não tem reserva por trás.
 */
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ replace: vi.fn(), refresh: vi.fn() }),
}));
vi.mock("@/lib/navigation/shallow", () => ({ atualizarQueryDaUrl: vi.fn() }));
vi.mock("@/lib/api/client", () => ({
  apiClient: {
    get: vi.fn(),
    post: vi.fn(),
  },
}));

import {
  COPY_HONESTA_DO_SALDO,
  EstoqueClient,
} from "@/app/app/estoque/_client";
import { apiClient } from "@/lib/api/client";

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("Estoque — copy honesta de saldo (D1-15)", () => {
  it("exibe o texto exato aprovado e nenhum campo de reserva/inventário/mínimo", async () => {
    vi.mocked(apiClient.get).mockResolvedValue({
      data: [
        {
          id: "p1",
          codigo: "PROD-1",
          nome: "Produto Exemplo (exemplo)",
          quantidade: 3,
          controla_estoque: true,
          custo_cents: 1000,
        },
      ],
    });

    render(<EstoqueClient podeEscrever />);

    await waitFor(() =>
      expect(screen.getAllByText("Produto Exemplo (exemplo)").length).toBeGreaterThan(0),
    );
    expect(COPY_HONESTA_DO_SALDO).toBe("Saldo do catálogo · não há reserva de estoque");
    expect(screen.getByTestId("estoque-copy-do-saldo")).toHaveTextContent(
      "Saldo do catálogo · não há reserva de estoque",
    );
    // Tabela de saldos continua com as colunas de sempre.
    for (const cabecalho of ["Código", "Produto", "Saldo"]) {
      expect(screen.getAllByText(cabecalho).length).toBeGreaterThan(0);
    }
    // Nenhuma coluna/botão/campo novo de reserva, inventário ou mínimo.
    for (const proibido of [
      "Reservado",
      "Disponível",
      "Estoque mínimo",
      "Inventário",
      "Reservar",
      "Liberar reserva",
    ]) {
      expect(screen.queryByText(proibido)).toBeNull();
    }
    expect(screen.queryByRole("spinbutton", { name: /reserv/i })).toBeNull();
  });
});
