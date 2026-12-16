/**
 * CASCA CLIENTE DA CARTEIRA — estado × URL × contrato da API.
 *
 * A URL precisa preservar o recorte (reload/link compartilhado/voltar) e cada
 * mudança de filtro precisa virar os parâmetros certos para `GET /api/v1/contacts`
 * (cidade canônica = variantes IBGE + UF; status; próxima ação; sem cidade).
 */
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const useCarteiraMock = vi.hoisted(() => vi.fn());
const useCarteiraResumoMock = vi.hoisted(() => vi.fn());
const useCidadesMock = vi.hoisted(() => vi.fn());

vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (chave: string) => chave }));
vi.mock("@/hooks/i18n/useLocaleDeData", () => ({ useLocaleDeData: () => undefined }));
vi.mock("@/hooks/contacts/useCarteira", () => ({
  useCarteira: (...args: unknown[]) => useCarteiraMock(...args),
  useCarteiraResumo: (...args: unknown[]) => useCarteiraResumoMock(...args),
  useCidadesDaCarteira: () => useCidadesMock(),
}));

import { CarteiraClient } from "@/app/app/contacts/carteira/_client";
import {
  FILTROS_CARTEIRA_PADRAO,
  lerFiltrosDaCarteira,
  montarQueryCarteira,
  type ContatoDaCarteira,
  type EstadoFiltrosCarteira,
  type FiltrosApiCarteira,
} from "@/lib/contacts/carteira";

const CIDADE_PAIS = [
  {
    nome: "Irati",
    uf: "PR",
    rotulo: "Irati/PR",
    variantes: ["Irati", "IRATI", "Irati, Paraná"],
  },
  { nome: "Irati", uf: "SC", rotulo: "Irati/SC", variantes: ["Irati", "IRATI"] },
];

const UM_CONTATO: ContatoDaCarteira = {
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
  carteira_status: "nao_contatado",
};

function ultimoFiltroApi(): FiltrosApiCarteira {
  return useCarteiraMock.mock.calls.at(-1)?.[0] as FiltrosApiCarteira;
}

function paramsDaUrl(): URLSearchParams {
  return new URLSearchParams(window.location.search);
}

function renderizar(inicial: Partial<EstadoFiltrosCarteira> = {}) {
  const filtros = { ...FILTROS_CARTEIRA_PADRAO, ...inicial };
  return render(
    <CarteiraClient
      inicial={lerFiltrosDaCarteira(new URLSearchParams(montarQueryCarteira(filtros)))}
    />,
  );
}

beforeEach(() => {
  window.history.replaceState({}, "", "/app/contacts/carteira");
  useCidadesMock.mockReset();
  useCidadesMock.mockReturnValue({
    data: { cidades: CIDADE_PAIS, semMunicipio: 2 },
    isLoading: false,
  });
  useCarteiraMock.mockReset();
  useCarteiraMock.mockReturnValue({
    data: { pages: [{ data: [UM_CONTATO], meta: { has_more: false } }] },
    isLoading: false,
    isError: false,
    isFetching: false,
    isFetchingNextPage: false,
    hasNextPage: false,
    isPaused: false,
    refetch: vi.fn(),
    fetchNextPage: vi.fn(),
  });
  useCarteiraResumoMock.mockReset();
  useCarteiraResumoMock.mockReturnValue({
    data: [
      {
        cidade: "Irati",
        uf: "PR",
        rotulo: "Irati/PR",
        total: 1,
        nao_contatado: 1,
        contatado: 0,
        pedir_retorno: 0,
      },
    ],
  });
});

afterEach(cleanup);

describe("Carteira — cliente, URL e contrato da API", () => {
  it("aplica o recorte inicial da URL nos parâmetros da API", () => {
    renderizar({
      busca: "silva",
      cidade: "Irati/PR",
      status: "nao_contatado",
      proximaAcao: "atrasada",
    });

    expect(ultimoFiltroApi()).toEqual({
      search: "silva",
      cidade: ["Irati", "IRATI", "Irati, Paraná"],
      uf: "PR",
      carteira_status: "nao_contatado",
      proxima_acao: "atrasada",
    });
    // Lista e resumo recebem o MESMO recorte.
    expect(useCarteiraResumoMock.mock.calls.at(-1)?.[0]).toEqual(ultimoFiltroApi());
  });

  it("trocar status/agrupar/cidade atualiza a URL preservando os outros filtros", () => {
    renderizar({ cidade: "Irati/PR", status: "nao_contatado", proximaAcao: "atrasada" });

    fireEvent.change(document.getElementById("carteira-status")!, {
      target: { value: "pedir_retorno" },
    });
    expect(ultimoFiltroApi()).toMatchObject({
      cidade: ["Irati", "IRATI", "Irati, Paraná"],
      uf: "PR",
      carteira_status: "pedir_retorno",
      proxima_acao: "atrasada",
    });
    expect(paramsDaUrl().get("cidade")).toBe("Irati/PR");
    expect(paramsDaUrl().get("uf")).toBe("PR");
    expect(paramsDaUrl().get("status")).toBe("pedir_retorno");
    expect(paramsDaUrl().get("acao")).toBe("atrasada");

    // Desligar o agrupamento por rota vai para a URL como agrupar=lista.
    fireEvent.click(screen.getByRole("switch"));
    expect(paramsDaUrl().get("agrupar")).toBe("lista");
    expect(paramsDaUrl().get("status")).toBe("pedir_retorno");

    // Trocar para Irati/SC envia as variantes/UF de SC e mantém o resto.
    fireEvent.change(document.getElementById("carteira-cidade")!, {
      target: { value: "Irati/SC" },
    });
    expect(ultimoFiltroApi()).toMatchObject({
      cidade: ["Irati", "IRATI"],
      uf: "SC",
      carteira_status: "pedir_retorno",
      proxima_acao: "atrasada",
    });
    expect(paramsDaUrl().get("cidade")).toBe("Irati/SC");
    expect(paramsDaUrl().get("uf")).toBe("SC");

    // Remover a cidade mantém status/ação/agrupamento.
    fireEvent.change(document.getElementById("carteira-cidade")!, {
      target: { value: "" },
    });
    expect(ultimoFiltroApi().cidade).toBeUndefined();
    expect(ultimoFiltroApi().uf).toBeUndefined();
    expect(paramsDaUrl().get("cidade")).toBeNull();
    expect(paramsDaUrl().get("uf")).toBeNull();
    expect(paramsDaUrl().get("status")).toBe("pedir_retorno");
    expect(paramsDaUrl().get("acao")).toBe("atrasada");
    expect(paramsDaUrl().get("agrupar")).toBe("lista");
  });

  it("'Sem cidade/UF' vai como sem_cidade=1 e nunca como cidade crua", () => {
    renderizar({ agrupar: "lista" });
    fireEvent.change(document.getElementById("carteira-cidade")!, {
      target: { value: "sem_cidade" },
    });
    expect(ultimoFiltroApi()).toEqual({ sem_cidade: true });
    expect(paramsDaUrl().get("cidade")).toBe("sem_cidade");
    expect(paramsDaUrl().get("uf")).toBeNull();
  });

  it("busca com debounce atualiza a URL e o parâmetro search", async () => {
    renderizar();
    fireEvent.change(screen.getByTestId("carteira-busca"), {
      target: { value: "12345678000195" },
    });
    await waitFor(() => expect(paramsDaUrl().get("busca")).toBe("12345678000195"), {
      timeout: 1500,
    });
    expect(ultimoFiltroApi().search).toBe("12345678000195");
  });

  it("'Limpar filtros' limpa a URL mas preserva o modo de agrupamento escolhido", () => {
    renderizar({
      busca: "silva",
      cidade: "Irati/PR",
      status: "nao_contatado",
      proximaAcao: "atrasada",
      agrupar: "lista",
    });
    fireEvent.click(screen.getByRole("button", { name: "Limpar filtros" }));
    expect(window.location.search).toBe("?agrupar=lista");
    expect(ultimoFiltroApi()).toEqual({});
  });

  it("enquanto as cidades canônicas carregam com cidade na URL, não busca sem o filtro", () => {
    useCidadesMock.mockReturnValue({ data: undefined, isLoading: true });
    renderizar({ cidade: "Irati/PR" });
    expect(useCarteiraMock.mock.calls.at(-1)?.[1]).toEqual({ enabled: false });
    expect(
      screen.getByRole("region", { name: "Carregando clientes da carteira" }),
    ).toBeInTheDocument();
  });
});
