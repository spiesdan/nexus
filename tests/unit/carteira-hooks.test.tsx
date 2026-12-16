/**
 * HOOKS DA CARTEIRA — URL real das rotas do contrato F1b.
 *
 * `useCarteira` pagina `GET /api/v1/contacts` com os filtros da carteira;
 * `useCarteiraResumo` consulta `GET /api/v1/contacts/carteira/resumo` com o
 * mesmo recorte e normaliza os grupos por cidade/UF.
 */
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const getMock = vi.hoisted(() => vi.fn());

vi.mock("@/lib/api/client", () => ({
  apiClient: { get: (...args: unknown[]) => getMock(...args) },
}));
vi.mock("@/components/feedback/ApiErrorToast", () => ({ showApiError: vi.fn() }));

import { useCarteira, useCarteiraResumo, useCidadesDaCarteira } from "@/hooks/contacts/useCarteira";

function wrapper({ children }: { children: ReactNode }) {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return <QueryClientProvider client={qc}>{children}</QueryClientProvider>;
}

beforeEach(() => {
  getMock.mockReset();
});

afterEach(cleanup);

describe("hooks da Carteira — contrato da API", () => {
  it("useCarteira monta /api/v1/contacts com variantes de cidade, UF, status, ação e paginação", async () => {
    getMock
      .mockResolvedValueOnce({
        data: [{ id: "c-1" }],
        meta: { has_more: true, cursor: "cursor-2" },
      })
      .mockResolvedValueOnce({ data: [{ id: "c-2" }], meta: { has_more: false } });

    const { result } = renderHook(
      () =>
        useCarteira({
          search: "silva",
          cidade: ["Irati", "IRATI"],
          uf: "PR",
          carteira_status: "nao_contatado",
          proxima_acao: "atrasada",
        }),
      { wrapper },
    );

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    const url1 = getMock.mock.calls[0]?.[0] as string;
    expect(url1.startsWith("/api/v1/contacts?")).toBe(true);
    const qs1 = new URLSearchParams(url1.split("?")[1]);
    expect(qs1.get("search")).toBe("silva");
    expect(qs1.getAll("cidade")).toEqual(["Irati", "IRATI"]);
    expect(qs1.get("uf")).toBe("PR");
    expect(qs1.get("carteira_status")).toBe("nao_contatado");
    expect(qs1.get("proxima_acao")).toBe("atrasada");
    expect(qs1.get("limit")).toBe("25");
    expect(qs1.get("cursor")).toBeNull();
    expect(result.current.hasNextPage).toBe(true);

    await act(async () => {
      await result.current.fetchNextPage();
    });
    await waitFor(() => expect(getMock).toHaveBeenCalledTimes(2));
    const url2 = getMock.mock.calls[1]?.[0] as string;
    const qs2 = new URLSearchParams(url2.split("?")[1]);
    expect(qs2.get("cursor")).toBe("cursor-2");
    expect(qs2.get("carteira_status")).toBe("nao_contatado");
  });

  it("useCarteiraResumo consulta a rota do resumo com os mesmos filtros e normaliza os grupos", async () => {
    getMock.mockResolvedValueOnce({
      data: {
        grupos: [
          {
            cidade: "Irati",
            uf: "PR",
            total: 5,
            nao_contatado: 2,
            contatado: 2,
            pedir_retorno: 1,
          },
          { cidade: null, uf: null, total: 1, nao_contatado: 1 },
        ],
      },
    });

    const { result } = renderHook(
      () =>
        useCarteiraResumo({
          cidade: ["Irati", "IRATI"],
          uf: "PR",
          carteira_status: "contatado",
        }),
      { wrapper },
    );

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    const url = getMock.mock.calls[0]?.[0] as string;
    expect(url.startsWith("/api/v1/contacts/carteira/resumo?")).toBe(true);
    const qs = new URLSearchParams(url.split("?")[1]);
    expect(qs.getAll("cidade")).toEqual(["Irati", "IRATI"]);
    expect(qs.get("uf")).toBe("PR");
    expect(qs.get("carteira_status")).toBe("contatado");
    expect(qs.get("limit")).toBeNull();
    expect(qs.get("cursor")).toBeNull();

    const grupos = result.current.data ?? [];
    expect(grupos).toHaveLength(2);
    expect(grupos[0]).toMatchObject({
      rotulo: "Irati/PR",
      total: 5,
      nao_contatado: 2,
      contatado: 2,
      pedir_retorno: 1,
    });
    expect(grupos[1]!.rotulo).toBe("Sem cidade/UF");
  });

  it("useCidadesDaCarteira devolve cidades canônicas e sem_municipio", async () => {
    getMock.mockResolvedValueOnce({
      data: [{ nome: "Irati", uf: "PR", rotulo: "Irati/PR", variantes: ["Irati"] }],
      meta: { sem_municipio: 4 },
    });
    const { result } = renderHook(() => useCidadesDaCarteira(), { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(getMock.mock.calls[0]?.[0]).toBe("/api/v1/contacts/cidades");
    expect(result.current.data).toEqual({
      cidades: [{ nome: "Irati", uf: "PR", rotulo: "Irati/PR", variantes: ["Irati"] }],
      semMunicipio: 4,
    });
  });
});
