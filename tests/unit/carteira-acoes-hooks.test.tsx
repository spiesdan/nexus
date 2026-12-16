/**
 * HOOKS DE ESCRITA DA CARTEIRA (F2b) — o contrato HTTP que a tela dispara.
 *
 * Single x lote seguem as rotas do backend: status e tentativa em lote por
 * `/bulk` (até 50), tentativa de um cliente pela rota single, próxima ação
 * pelo PATCH do contato. Nada aqui marca contatado por conta própria: quem
 * decide é o payload que a tela confirmou.
 */
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const postMock = vi.hoisted(() => vi.fn());
const patchMock = vi.hoisted(() => vi.fn());

vi.mock("@/lib/api/client", () => ({
  apiClient: {
    post: (...args: unknown[]) => postMock(...args),
    patch: (...args: unknown[]) => patchMock(...args),
  },
}));

import { useCarteiraAcoes } from "@/hooks/contacts/useCarteiraAcoes";
import { ApiError } from "@/lib/api/types";
import type { DadosDaTentativa } from "@/lib/contacts/carteira-acoes";

const TENTATIVA: DadosDaTentativa = {
  tipo: "whatsapp",
  resultado: "Pediu retorno",
  observacao: "  ligar à tarde  ",
  ocorrida_em: "2026-12-16T12:00:00.000Z",
};

function criarQc() {
  return new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
}

function wrapperCom(qc: QueryClient) {
  return function Wrapper({ children }: { children: ReactNode }) {
    return <QueryClientProvider client={qc}>{children}</QueryClientProvider>;
  };
}

beforeEach(() => {
  postMock.mockReset();
  patchMock.mockReset();
});

afterEach(cleanup);

describe("useCarteiraAcoes", () => {
  it("status em lote: POST /contacts/carteira/bulk com ids e status, e invalida a lista", async () => {
    const qc = criarQc();
    const invalidar = vi.spyOn(qc, "invalidateQueries");
    postMock.mockResolvedValueOnce({
      data: { atualizados: ["c1", "c2"], ignorados_anonimizados: ["c3"], nao_encontrados: [] },
    });
    const { result } = renderHook(() => useCarteiraAcoes(), { wrapper: wrapperCom(qc) });

    let r: Awaited<ReturnType<typeof result.current.alterarStatus>> | undefined;
    await act(async () => {
      r = await result.current.alterarStatus(["c1", "c2", "c3"], "contatado");
    });
    await waitFor(() => expect(postMock).toHaveBeenCalledTimes(1));
    expect(postMock).toHaveBeenCalledWith("/api/v1/contacts/carteira/bulk", {
      ids: ["c1", "c2", "c3"],
      carteira_status: "contatado",
    });
    expect(r).toEqual({ ok: true, atualizados: 2, ignorados: 1, naoEncontrados: 0 });
    expect(invalidar).toHaveBeenCalledWith({ queryKey: ["carteira"] });
    expect(invalidar).toHaveBeenCalledWith({ queryKey: ["carteira-resumo"] });
  });

  it("status recusa mais de 50 sem chamar a API", async () => {
    postMock.mockResolvedValue({ data: {} });
    const { result } = renderHook(() => useCarteiraAcoes(), { wrapper: wrapperCom(criarQc()) });
    const ids = Array.from({ length: 51 }, (_, i) => `c-${i}`);
    let r: { ok: boolean; erro?: string } | undefined;
    await act(async () => {
      r = await result.current.alterarStatus(ids, "contatado");
    });
    expect(r?.ok).toBe(false);
    expect(r?.erro).toContain("50");
    expect(postMock).not.toHaveBeenCalled();
  });

  it("tentativa para um cliente usa a rota single (contact_id), sem status implícito", async () => {
    postMock.mockResolvedValueOnce({ data: { id: "at-1" } });
    const { result } = renderHook(() => useCarteiraAcoes(), { wrapper: wrapperCom(criarQc()) });
    let r: { ok: boolean; criados?: number } | undefined;
    await act(async () => {
      r = await result.current.registrarTentativa(["c1"], TENTATIVA);
    });
    expect(postMock).toHaveBeenCalledWith("/api/v1/atividades", {
      contact_id: "c1",
      tipo: "whatsapp",
      resultado: "Pediu retorno",
      observacao: "ligar à tarde",
      ocorrida_em: "2026-12-16T12:00:00.000Z",
    });
    expect(r).toEqual({ ok: true, criados: 1 });
  });

  it("tentativa em lote usa /atividades/bulk e resume os baldes", async () => {
    postMock.mockResolvedValueOnce({
      data: {
        criados: ["c1", "c2"],
        ignorados_anonimizados: ["c3"],
        nao_encontrados: ["c4"],
        erros: [],
      },
    });
    const { result } = renderHook(() => useCarteiraAcoes(), { wrapper: wrapperCom(criarQc()) });
    let r: { ok: boolean; criados?: number; ignorados?: number; naoEncontrados?: number; falhas?: number } | undefined;
    await act(async () => {
      r = await result.current.registrarTentativa(["c1", "c2", "c3", "c4"], TENTATIVA);
    });
    expect(postMock).toHaveBeenCalledWith("/api/v1/atividades/bulk", {
      ids: ["c1", "c2", "c3", "c4"],
      tipo: "whatsapp",
      resultado: "Pediu retorno",
      observacao: "ligar à tarde",
      ocorrida_em: "2026-12-16T12:00:00.000Z",
    });
    expect(r).toEqual({ ok: true, criados: 2, ignorados: 1, naoEncontrados: 1, falhas: 0 });
  });

  it("tentativa em lote também respeita o teto de 50", async () => {
    postMock.mockResolvedValue({ data: {} });
    const { result } = renderHook(() => useCarteiraAcoes(), { wrapper: wrapperCom(criarQc()) });
    const ids = Array.from({ length: 51 }, (_, i) => `c-${i}`);
    let r: { ok: boolean } | undefined;
    await act(async () => {
      r = await result.current.registrarTentativa(ids, TENTATIVA);
    });
    expect(r?.ok).toBe(false);
    expect(postMock).not.toHaveBeenCalled();
  });

  it("próxima ação: PATCH por contato, com data e nota (ou nulos para limpar)", async () => {
    patchMock.mockResolvedValue({ data: {} });
    const { result } = renderHook(() => useCarteiraAcoes(), { wrapper: wrapperCom(criarQc()) });
    await act(async () => {
      await result.current.atualizarProximaAcao(["c1"], {
        em: "2026-12-20",
        nota: "Ligar à tarde",
      });
    });
    expect(patchMock).toHaveBeenCalledWith("/api/v1/contacts/c1", {
      proxima_acao_em: "2026-12-20",
      proxima_acao_nota: "Ligar à tarde",
    });
    await act(async () => {
      await result.current.atualizarProximaAcao(["c1"], { em: null, nota: null });
    });
    expect(patchMock).toHaveBeenLastCalledWith("/api/v1/contacts/c1", {
      proxima_acao_em: null,
      proxima_acao_nota: null,
    });
  });

  it("falha do servidor vira resultado com a mensagem da API (sem lançar)", async () => {
    postMock.mockRejectedValueOnce(
      new ApiError(403, "forbidden", undefined, "req-1", "Sem permissão para alterar."),
    );
    const { result } = renderHook(() => useCarteiraAcoes(), { wrapper: wrapperCom(criarQc()) });
    let r: { ok: boolean; erro?: string } | undefined;
    await act(async () => {
      r = await result.current.alterarStatus(["c1"], "contatado");
    });
    expect(r).toEqual({ ok: false, erro: "Sem permissão para alterar." });
  });
});
