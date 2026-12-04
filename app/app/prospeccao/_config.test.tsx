import { render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/api/client", () => ({
  apiClient: { get: vi.fn(), post: vi.fn(), patch: vi.fn(), put: vi.fn(), delete: vi.fn() },
}));
vi.mock("@/components/feedback/ApiErrorToast", () => ({ showApiError: vi.fn() }));
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (texto: string) => texto }));
vi.mock("./_mensagens-por-categoria", () => ({ MensagensPorCategoria: () => null }));

import { apiClient } from "@/lib/api/client";

import { ConfigTab } from "./_config";

/**
 * A TELA DIZ DE QUEM É A CHAVE — o contrato que o QA cobrou no #972.
 *
 * O GET já devolvia `chave_origem`, mas a tela continuava mostrando só
 * "cadastrada/ausente". Aqui o componente real é renderizado e o texto é lido:
 * a origem aparece ao lado de "Chave do Google", sem a chave em si.
 */
function responderCom(origem: "tenant" | "instalacao" | "nenhuma") {
  vi.mocked(apiClient.get).mockImplementation((async (url: string) => {
    if (url.includes("/prospecting/settings")) {
      return {
        data: {
          configurado: true,
          tem_chave: origem !== "nenhuma",
          chave_origem: origem,
          provider_ativo: "google_places",
        },
      };
    }
    return { data: null };
  }) as unknown as typeof apiClient.get);
}

function renderizar() {
  render(<ConfigTab categorias={[]} podeGerenciar />);
}

describe("ConfigTab — origem da chave do Google", () => {
  beforeEach(() => {
    vi.mocked(apiClient.get).mockReset();
  });

  it("tenant aparece como chave da organização", async () => {
    responderCom("tenant");
    renderizar();
    await waitFor(() =>
      expect(screen.getByText(/Chave do Google \(chave da organização\)/)).toBeInTheDocument(),
    );
  });

  it("instalacao aparece como chave da instalação", async () => {
    responderCom("instalacao");
    renderizar();
    await waitFor(() =>
      expect(screen.getByText(/Chave do Google \(chave da instalação\)/)).toBeInTheDocument(),
    );
  });

  it("nenhuma aparece como nenhuma chave, sem prometer cadastro", async () => {
    responderCom("nenhuma");
    renderizar();
    await waitFor(() =>
      expect(screen.getByText(/Chave do Google \(nenhuma chave\)/)).toBeInTheDocument(),
    );
    expect(screen.queryByText(/cadastrada/)).not.toBeInTheDocument();
  });
});
