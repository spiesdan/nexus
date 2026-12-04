import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/api/client", () => ({
  apiClient: { get: vi.fn(), post: vi.fn() },
}));
vi.mock("@/components/feedback/ApiErrorToast", () => ({ showApiError: vi.fn() }));
vi.mock("@/components/nexus-ui/feedback/nexus-toast", () => ({
  nexusToast: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() },
}));
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (texto: string) => texto }));

import { apiClient } from "@/lib/api/client";

import { EquipeDaCarga } from "./_equipe";

beforeEach(() => {
  vi.mocked(apiClient.get).mockReset();
  vi.mocked(apiClient.post).mockReset();
  vi.mocked(apiClient.get).mockResolvedValue({
    data: { veiculos: [], motoristas: [] },
  } as never);
});

afterEach(() => cleanup());

describe("EquipeDaCarga", () => {
  it("cadastro rápido cria pela API, seleciona e não é texto legado", async () => {
    const aoMudarVeiculo = vi.fn();
    vi.mocked(apiClient.post).mockResolvedValue({
      data: {
        id: "v1",
        placa: "ABC1D23",
        veiculo_tipo: "HR",
        capacidade_kg: 0,
        capacidade_m3: 0,
        ativo: true,
        criados_em: "",
        atualizados_em: "",
      },
    } as never);

    render(
      <EquipeDaCarga
        placa=""
        veiculoTipo=""
        motorista=""
        aoMudarVeiculo={aoMudarVeiculo}
        aoMudarMotorista={vi.fn()}
        podeGerenciar
      />,
    );

    const combos = await screen.findAllByRole("combobox");
    fireEvent.click(combos[0]!);
    fireEvent.click(screen.getByRole("button", { name: "Cadastrar veículo" }));
    const dialogo = screen.getByRole("dialog");
    fireEvent.change(within(dialogo).getByLabelText("Placa"), {
      target: { value: "ABC1D23" },
    });
    fireEvent.change(within(dialogo).getByLabelText("Tipo"), { target: { value: "HR" } });
    fireEvent.click(within(dialogo).getByRole("button", { name: "Cadastrar e selecionar" }));

    await waitFor(() =>
      expect(apiClient.post).toHaveBeenCalledWith(
        "/api/v1/fleet/vehicles",
        expect.objectContaining({ placa: "ABC1D23", veiculo_tipo: "HR" }),
      ),
    );
    expect(aoMudarVeiculo).toHaveBeenCalledWith("ABC1D23", "HR");
  });

  it("ao remontar o passo 2, o veículo já selecionado reaparece", async () => {
    vi.mocked(apiClient.get).mockResolvedValue({
      data: {
        veiculos: [
          {
            id: "v1",
            placa: "ABC1D23",
            veiculo_tipo: "HR",
            capacidade_kg: 1200,
            capacidade_m3: 8,
            ativo: true,
            criados_em: "",
            atualizados_em: "",
          },
        ],
        motoristas: [],
      },
    } as never);

    render(
      <EquipeDaCarga
        placa="ABC1D23"
        veiculoTipo="HR"
        motorista=""
        aoMudarVeiculo={vi.fn()}
        aoMudarMotorista={vi.fn()}
        podeGerenciar
      />,
    );

    expect(await screen.findByText("ABC1D23 · HR")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Trocar" })).toBeInTheDocument();
  });

  it("texto legado não chama a API da frota", async () => {
    const aoMudarVeiculo = vi.fn();
    render(
      <EquipeDaCarga
        placa=""
        veiculoTipo=""
        motorista=""
        aoMudarVeiculo={aoMudarVeiculo}
        aoMudarMotorista={vi.fn()}
        podeGerenciar
      />,
    );

    fireEvent.click(screen.getByText("Usar texto legado (sem cadastro)"));
    fireEvent.change(screen.getByLabelText("Placa"), { target: { value: "XYZ9Z99" } });
    expect(aoMudarVeiculo).toHaveBeenCalledWith("XYZ9Z99", "");
    expect(apiClient.post).not.toHaveBeenCalled();
  });
});
