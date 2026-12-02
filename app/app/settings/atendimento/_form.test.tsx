import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/api/client", () => ({
  apiClient: { get: vi.fn(), patch: vi.fn(), post: vi.fn(), delete: vi.fn() },
}));
vi.mock("@/components/nexus-ui/feedback/nexus-toast", () => ({
  nexusToast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() },
}));
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (texto: string) => texto }));

import { nexusToast } from "@/components/nexus-ui/feedback/nexus-toast";
import { apiClient } from "@/lib/api/client";
import { AtendimentoForm } from "./_form";

const INICIAL = {
  mode: "manual" as const,
  max_retries: 3,
  backoff_seconds: 60,
  visibility_mode: "all" as const,
};

const SESSOES = [
  {
    id: "sessao-comercial",
    display_name: "Comercial",
    phone_number: "+5547999998888",
    status: "WORKING",
  },
  {
    id: "sessao-caida",
    display_name: "Expedição",
    phone_number: null,
    status: "STOPPED",
  },
];

/** O bloco novo não depende do formulário de distribuição; ele só carrega a
 * lista de números e salva a escolha na rota dedicada. */
describe("AtendimentoForm — PDF do pedido pelo WhatsApp", () => {
  beforeEach(() => {
    vi.mocked(apiClient.get).mockReset();
    vi.mocked(apiClient.patch).mockReset();
    vi.mocked(nexusToast.success).mockReset();
    vi.mocked(apiClient.get).mockResolvedValue({ data: SESSOES } as never);
    vi.mocked(apiClient.patch).mockResolvedValue({ data: {} } as never);
  });

  it("lista número e estado da conexão, e salva o channel_session_id", async () => {
    const usuario = userEvent.setup();
    render(<AtendimentoForm initial={INICIAL} orcamentoPdf={{ channel_session_id: null }} />);

    const select = (await screen.findByLabelText("Número que envia o PDF")) as HTMLSelectElement;
    await waitFor(() => expect(select.textContent).toContain("+5547999998888 · conectado"));
    expect(select.textContent).toContain("Compartilhamento manual");

    await usuario.selectOptions(select, "sessao-comercial");
    await usuario.click(screen.getByTestId("salvar-orcamento-pdf"));

    await waitFor(() =>
      expect(apiClient.patch).toHaveBeenCalledWith("/api/v1/settings/orcamento-pdf", {
        channel_session_id: "sessao-comercial",
      }),
    );
    expect(nexusToast.success).toHaveBeenCalledWith("Número do PDF salvo.");
  });

  it("sem número configurado, a reserva manual aparece como opção", async () => {
    render(<AtendimentoForm initial={INICIAL} orcamentoPdf={{ channel_session_id: null }} />);

    const select = (await screen.findByLabelText("Número que envia o PDF")) as HTMLSelectElement;
    expect(select.value).toBe("");
    expect(screen.getByText(/o envio cai no compartilhamento manual/)).toBeTruthy();
  });

  it("sem nenhum canal conectado, diz onde conectar", async () => {
    vi.mocked(apiClient.get).mockResolvedValue({ data: [] } as never);
    render(<AtendimentoForm initial={INICIAL} orcamentoPdf={{ channel_session_id: null }} />);

    expect(await screen.findByTestId("orcamento-pdf-sem-canal")).toBeTruthy();
    expect(screen.getByText(/Nenhum número conectado/)).toBeTruthy();
  });
});
