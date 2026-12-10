import { fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type * as HookModule from "@/hooks/settings/useVinculoDeTelefone";

const listaMock = vi.fn();

vi.mock("@/hooks/settings/useVinculoDeTelefone", async () => {
  const actual = await vi.importActual<typeof HookModule>(
    "@/hooks/settings/useVinculoDeTelefone",
  );
  return {
    ...actual,
    useVinculosDeTelefone: () => listaMock(),
    useEmitirCodigoDeVinculo: () => ({ mutateAsync: vi.fn(), isPending: false }),
    useAprovarVinculo: () => ({ mutateAsync: vi.fn(), isPending: false }),
    useRecusarVinculo: () => ({ mutateAsync: vi.fn(), isPending: false }),
    useRevogarVinculo: () => ({ mutateAsync: vi.fn(), isPending: false }),
  };
});

vi.mock("@/components/nexus-ui/forms/ConfirmacaoProvider", () => ({
  useConfirmar: () => async () => true,
}));

vi.mock("@/app/actions/settings/provarMfaNoTurno", () => ({
  provarMfaNoTurno: async () => ({ ok: true }),
}));

vi.mock("@/lib/clipboard", () => ({ copyToClipboard: async () => true }));

import { VinculoDeTelefone } from "@/app/app/settings/security/_vinculo";

const NUMERO = "+5511987654321";
const NUMERO_LEGIVEL = "+55 11 98765-4321";
const NUMERO_MASCARADO = "+55 11 *****-4321";

function wrap(ui: React.ReactNode) {
  return <QueryClientProvider client={new QueryClient()}>{ui}</QueryClientProvider>;
}

function montar(estado: {
  isLoading?: boolean;
  isError?: boolean;
  data?: unknown;
}) {
  listaMock.mockReturnValue({
    isLoading: false,
    isError: false,
    refetch: vi.fn(),
    ...estado,
  });
  return render(wrap(<VinculoDeTelefone mfaEnrolled />));
}

describe("VinculoDeTelefone", () => {
  beforeEach(() => {
    listaMock.mockReset();
  });

  it("sem segundo fator, manda ativar a verificação em vez de oferecer atalho por senha", () => {
    listaMock.mockReturnValue({ isLoading: false, isError: false, refetch: vi.fn(), data: [] });
    render(wrap(<VinculoDeTelefone mfaEnrolled={false} />));

    expect(screen.getByText(/falta ativar a verificação em duas etapas/i)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /gerar código de vínculo/i })).not.toBeInTheDocument();
  });

  it("explica o que fazer quando não há vínculo", () => {
    montar({ data: [] });
    expect(screen.getByText(/nenhum telefone vinculado/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /gerar código de vínculo/i })).toBeInTheDocument();
  });

  it("mostra carregamento em vez de tela vazia", () => {
    montar({ isLoading: true });
    expect(screen.getByText(/carregando o telefone vinculado/i)).toBeInTheDocument();
  });

  it("mostra erro com ação de tentar de novo", () => {
    montar({ isError: true });
    expect(screen.getByText(/não foi possível ler o vínculo/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /tentar novamente/i })).toBeInTheDocument();
  });

  it("na lista, o pedido pendente aparece mascarado — o número inteiro não vaza", () => {
    montar({
      data: [
        {
          id: "v1",
          phone_e164: NUMERO,
          phone_masked: NUMERO_MASCARADO,
          status: "pending",
          created_at: new Date().toISOString(),
          approved_at: null,
          revoked_at: null,
        },
      ],
    });

    expect(screen.getByText(NUMERO_MASCARADO)).toBeInTheDocument();
    expect(screen.queryByText(NUMERO_LEGIVEL)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /revisar e aprovar/i })).toBeInTheDocument();
  });

  it("ao revisar a aprovação, o número inteiro aparece para conferência", () => {
    montar({
      data: [
        {
          id: "v1",
          phone_e164: NUMERO,
          phone_masked: NUMERO_MASCARADO,
          status: "pending",
          created_at: new Date().toISOString(),
          approved_at: null,
          revoked_at: null,
        },
      ],
    });

    fireEvent.click(screen.getByRole("button", { name: /revisar e aprovar/i }));

    expect(screen.getByText(NUMERO_LEGIVEL)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /aprovar este número/i })).toBeInTheDocument();
  });

  it("vínculo ativo mostra o número mascarado e a ação de revogar", () => {
    montar({
      data: [
        {
          id: "v2",
          phone_e164: NUMERO,
          phone_masked: NUMERO_MASCARADO,
          status: "active",
          created_at: new Date().toISOString(),
          approved_at: new Date().toISOString(),
          revoked_at: null,
        },
      ],
    });

    expect(screen.getByText("Ativo")).toBeInTheDocument();
    expect(screen.getByText(NUMERO_MASCARADO)).toBeInTheDocument();
    expect(screen.queryByText(NUMERO_LEGIVEL)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /revogar vínculo/i })).toBeInTheDocument();
  });
});
