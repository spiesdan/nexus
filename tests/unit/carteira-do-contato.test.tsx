import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Locale } from "date-fns";

const getMock = vi.hoisted(() => vi.fn());
const patchMock = vi.hoisted(() => vi.fn());
const toastMock = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));

vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (chave: string) => chave }));
vi.mock("@/hooks/i18n/useLocaleDeData", async () => {
  const { ptBR } = await import("date-fns/locale");
  return { useLocaleDeData: () => ptBR as Locale };
});
vi.mock("@/lib/api/client", () => ({
  apiClient: {
    get: (...args: unknown[]) => getMock(...args),
    patch: (...args: unknown[]) => patchMock(...args),
  },
}));
vi.mock("@/components/nexus-ui/feedback/nexus-toast", () => ({ nexusToast: toastMock }));

import { CarteiraDoContato } from "@/components/contacts/CarteiraDoContato";
import type { ContatoDaCarteira } from "@/lib/contacts/carteira";

function contato(over: Partial<ContatoDaCarteira> = {}): ContatoDaCarteira {
  return {
    id: "c-1",
    organization_id: "org-1",
    name: null,
    display_name: "Alfa PR",
    email: null,
    email_normalized: null,
    phone_number: null,
    cpf_hash: null,
    cnpj: null,
    birthdate: null,
    tipo_pessoa: null,
    fantasia: null,
    ie: null,
    regime: null,
    logradouro: null,
    numero_end: null,
    complemento: null,
    bairro: null,
    cidade: "Irati",
    uf: "PR",
    cep: null,
    is_blocked: false,
    blocked_reason: null,
    is_anonymized: false,
    anonymized_at: null,
    is_merged_into: null,
    merged_at: null,
    consent: {},
    tags: [],
    source: "manual",
    source_metadata: {},
    limite_credito_cents: null,
    condicao_pagamento: null,
    created_at: "2026-01-01T00:00:00.000Z",
    updated_at: "2026-01-01T00:00:00.000Z",
    last_activity_at: null,
    carteira_status: "pedir_retorno",
    proxima_acao_em: "2026-12-20T15:00:00.000Z",
    proxima_acao_nota: "Ligar de novo",
    ...over,
  };
}

function montar(contact: ContatoDaCarteira, aoMudar = vi.fn()) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={qc}>
      <CarteiraDoContato contactId="c-1" contato={contact} aoMudar={aoMudar} />
    </QueryClientProvider>,
  );
  return { aoMudar };
}

afterEach(() => {
  cleanup();
  getMock.mockReset();
  patchMock.mockReset();
  toastMock.success.mockReset();
});

describe("Carteira no 360° do contato", () => {
  it("exibe status, última tentativa (da atividade mais recente) e próxima ação", async () => {
    getMock.mockResolvedValueOnce({
      data: [
        {
          id: "a-1",
          tipo: "ligacao",
          resultado: "Confirmou o retorno",
          observacao: null,
          ocorrida_em: "2026-12-15T15:00:00.000Z",
          created_at: null,
        },
      ],
    });
    montar(contato());
    const bloco = await screen.findByTestId("carteira-do-contato");
    expect(within(bloco).getByText("Pedir retorno")).toBeInTheDocument();
    expect(within(bloco).getByText("Ligar de novo")).toBeInTheDocument();
    expect(await within(bloco).findByText("Ligação · 15/12/2026")).toBeInTheDocument();
    expect(within(bloco).getByText("Confirmou o retorno")).toBeInTheDocument();
    expect(within(bloco).getByRole("button", { name: "Editar próxima ação" })).toBeInTheDocument();
  });

  it("edita a próxima ação pelo PATCH do contato e avisa a ficha", async () => {
    getMock.mockResolvedValueOnce({ data: [] });
    patchMock.mockResolvedValueOnce({ data: {} });
    const aoMudar = vi.fn();
    montar(contato(), aoMudar);
    const bloco = await screen.findByTestId("carteira-do-contato");
    fireEvent.click(within(bloco).getByRole("button", { name: "Editar próxima ação" }));
    const dialog = await screen.findByTestId("carteira-proxima-dialog");
    fireEvent.change(within(dialog).getByLabelText("Data"), {
      target: { value: "2026-12-23" },
    });
    fireEvent.change(within(dialog).getByLabelText("Nota"), {
      target: { value: "Retornar ligação" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Salvar próxima ação" }));
    await waitFor(() =>
      expect(patchMock).toHaveBeenCalledWith("/api/v1/contacts/c-1", {
        proxima_acao_em: "2026-12-23",
        proxima_acao_nota: "Retornar ligação",
      }),
    );
    await waitFor(() => expect(toastMock.success).toHaveBeenCalled());
    expect(aoMudar).toHaveBeenCalled();
  });

  it("contato anonimizado fica somente leitura (sem botão de editar)", async () => {
    getMock.mockResolvedValueOnce({ data: [] });
    montar(contato({ is_anonymized: true }));
    const bloco = await screen.findByTestId("carteira-do-contato");
    expect(within(bloco).getByText("Pedir retorno")).toBeInTheDocument();
    expect(within(bloco).queryByRole("button", { name: "Editar próxima ação" })).not.toBeInTheDocument();
  });
});
