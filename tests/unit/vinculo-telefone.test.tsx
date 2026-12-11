import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type * as HookModule from "@/hooks/settings/useVinculoDeTelefone";
import { ApiError } from "@/lib/api/types";

const listaMock = vi.fn();
const {
  aprovarMock,
  recusarMock,
  revogarMock,
  emitirMock,
  provarMock,
  toastErro,
  toastSucesso,
} = vi.hoisted(() => ({
  aprovarMock: vi.fn(),
  recusarMock: vi.fn(),
  revogarMock: vi.fn(),
  emitirMock: vi.fn(),
  provarMock: vi.fn(),
  toastErro: vi.fn(),
  toastSucesso: vi.fn(),
}));

vi.mock("@/hooks/settings/useVinculoDeTelefone", async () => {
  const actual = await vi.importActual<typeof HookModule>(
    "@/hooks/settings/useVinculoDeTelefone",
  );
  return {
    ...actual,
    useVinculosDeTelefone: () => listaMock(),
    useEmitirCodigoDeVinculo: () => ({ mutateAsync: emitirMock, isPending: false }),
    useAprovarVinculo: () => ({ mutateAsync: aprovarMock, isPending: false }),
    useRecusarVinculo: () => ({ mutateAsync: recusarMock, isPending: false }),
    useRevogarVinculo: () => ({ mutateAsync: revogarMock, isPending: false }),
  };
});

vi.mock("@/components/nexus-ui/feedback/nexus-toast", () => ({
  nexusToast: { success: toastSucesso, error: toastErro },
}));

vi.mock("@/components/nexus-ui/forms/ConfirmacaoProvider", () => ({
  useConfirmar: () => async () => true,
}));

vi.mock("@/app/actions/settings/provarMfaNoTurno", () => ({
  provarMfaNoTurno: provarMock,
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

const PENDENTE = {
  id: "v1",
  phone_e164: NUMERO,
  phone_masked: NUMERO_MASCARADO,
  status: "pending",
  created_at: new Date().toISOString(),
  approved_at: null,
  revoked_at: null,
};

const ATIVO = {
  id: "v2",
  phone_e164: NUMERO,
  phone_masked: NUMERO_MASCARADO,
  status: "active",
  created_at: new Date().toISOString(),
  approved_at: new Date().toISOString(),
  revoked_at: null,
};

/** Digita os seis dígitos no campo TOTP do diálogo aberto. */
function digitarCodigo(codigo: string, raiz: HTMLElement = screen.getByRole("dialog")) {
  codigo.split("").forEach((digito, i) => {
    fireEvent.change(within(raiz).getByLabelText(`Dígito ${i + 1}`), {
      target: { value: digito },
    });
  });
}

describe("VinculoDeTelefone", () => {
  beforeEach(() => {
    listaMock.mockReset();
    for (const mock of [aprovarMock, recusarMock, revogarMock, emitirMock, toastErro, toastSucesso]) {
      mock.mockReset();
    }
    provarMock.mockReset();
    provarMock.mockResolvedValue({ ok: true });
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

  it("revogar pede a prova de MFA ANTES de chamar a API", async () => {
    montar({ data: [ATIVO] });

    fireEvent.click(screen.getByRole("button", { name: /revogar vínculo/i }));

    const dialogo = await screen.findByRole("dialog");
    expect(
      within(dialogo).getByText(/confirme com o código do autenticador/i),
    ).toBeInTheDocument();
    // Nada foi revogado ainda: a prova vem primeiro.
    expect(revogarMock).not.toHaveBeenCalled();

    digitarCodigo("123456", dialogo);
    fireEvent.click(within(dialogo).getByRole("button", { name: /revogar vínculo/i }));

    await waitFor(() => expect(revogarMock).toHaveBeenCalledWith("v2"));
    await waitFor(() => expect(toastSucesso).toHaveBeenCalled());
  });

  it("recusar pedido também pede a prova de MFA antes de chamar a API", async () => {
    montar({ data: [PENDENTE] });

    fireEvent.click(screen.getByRole("button", { name: /^recusar$/i }));

    const dialogo = await screen.findByRole("dialog");
    expect(
      within(dialogo).getByText(/confirme com o código do autenticador/i),
    ).toBeInTheDocument();
    expect(recusarMock).not.toHaveBeenCalled();

    digitarCodigo("654321", dialogo);
    fireEvent.click(within(dialogo).getByRole("button", { name: /recusar pedido/i }));

    await waitFor(() => expect(recusarMock).toHaveBeenCalledWith("v1"));
  });

  it("403 mfa_required na revogação mantém a prova aberta, em vez de toast genérico", async () => {
    revogarMock.mockRejectedValueOnce(
      new ApiError(403, "mfa_required", { window_seconds: 300 }, "req-1"),
    );
    montar({ data: [ATIVO] });

    fireEvent.click(screen.getByRole("button", { name: /revogar vínculo/i }));
    const dialogo = await screen.findByRole("dialog");
    digitarCodigo("123456", dialogo);
    fireEvent.click(within(dialogo).getByRole("button", { name: /revogar vínculo/i }));

    await waitFor(() => expect(screen.getByText(/sua confirmação expirou/i)).toBeInTheDocument());
    // O caminho de elevação continua na tela, com o campo para repetir a prova.
    const aindaAberto = screen.getByRole("dialog");
    expect(within(aindaAberto).getByLabelText("Dígito 1")).toBeInTheDocument();
    expect(toastErro).not.toHaveBeenCalledWith(
      expect.stringMatching(/não foi possível concluir agora/i),
    );
  });

  it("ação sem segundo fator cadastrado diz o que fazer, não 'código inválido'", async () => {
    provarMock.mockResolvedValueOnce({ ok: false, error: "mfa_required" });
    montar({ data: [ATIVO] });

    fireEvent.click(screen.getByRole("button", { name: /revogar vínculo/i }));
    const dialogo = await screen.findByRole("dialog");
    digitarCodigo("123456", dialogo);
    fireEvent.click(within(dialogo).getByRole("button", { name: /revogar vínculo/i }));

    await waitFor(() =>
      expect(
        screen.getByText(/ative a verificação em duas etapas para confirmar esta ação/i),
      ).toBeInTheDocument(),
    );
    expect(revogarMock).not.toHaveBeenCalled();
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
