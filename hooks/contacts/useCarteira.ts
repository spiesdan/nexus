"use client";

import { useInfiniteQuery, useQuery } from "@tanstack/react-query";

import { showApiError } from "@/components/feedback/ApiErrorToast";
import { apiClient } from "@/lib/api/client";
import type { CidadeCanonica } from "@/lib/contacts/cidades";
import {
  normalizarResumoCarteira,
  paramsDaApiCarteira,
  type ContatoDaCarteira,
  type FiltrosApiCarteira,
  type ResumoDaCarteira,
} from "@/lib/contacts/carteira";

interface ListaDaCarteiraResponse {
  data: ContatoDaCarteira[];
  meta?: { cursor?: string | null; has_more?: boolean };
}

interface ResumoDaCarteiraResponse {
  data?: unknown;
  grupos?: unknown;
}

interface CidadesResponse {
  data?: CidadeCanonica[];
  meta?: { sem_municipio?: number };
}

const TAMANHO_DA_PAGINA = 25;

/**
 * Cidades canônicas do IBGE + contagem de contatos sem município. Query
 * própria da Carteira para não mudar o formato de `useContactCities` (usado
 * pela lista de Clientes) e ainda assim oferecer a opção "Sem cidade/UF".
 */
export function useCidadesDaCarteira() {
  return useQuery({
    queryKey: ["contact-cities-carteira"],
    queryFn: async () => {
      const r = await apiClient.get<CidadesResponse>("/api/v1/contacts/cidades");
      return {
        cidades: r.data ?? [],
        semMunicipio: r.meta?.sem_municipio ?? 0,
      };
    },
    staleTime: 60_000,
  });
}

/**
 * Lista paginada da Carteira (`GET /api/v1/contacts` com os filtros da
 * carteira). O cursor é o mesmo da lista de Clientes; 25 por página.
 */
export function useCarteira(
  filtros: FiltrosApiCarteira,
  opcoes?: { enabled?: boolean },
) {
  return useInfiniteQuery({
    queryKey: ["carteira", filtros],
    enabled: opcoes?.enabled ?? true,
    initialPageParam: undefined as string | undefined,
    queryFn: async ({ pageParam }) => {
      const qs = paramsDaApiCarteira(filtros, {
        limit: TAMANHO_DA_PAGINA,
        cursor: pageParam,
      });
      try {
        return await apiClient.get<ListaDaCarteiraResponse>(
          `/api/v1/contacts?${qs.toString()}`,
        );
      } catch (err) {
        showApiError(err);
        throw err;
      }
    },
    getNextPageParam: (lastPage) =>
      lastPage.meta?.has_more && lastPage.meta.cursor ? lastPage.meta.cursor : undefined,
  });
}

/**
 * Resumo por cidade/UF (`GET /api/v1/contacts/carteira/resumo`), com os mesmos
 * filtros da lista. Falha aqui não derruba a tela: quem chama recalcula as
 * contagens a partir dos itens carregados.
 */
export function useCarteiraResumo(
  filtros: FiltrosApiCarteira,
  opcoes?: { enabled?: boolean },
) {
  return useQuery({
    queryKey: ["carteira-resumo", filtros],
    enabled: opcoes?.enabled ?? true,
    queryFn: async (): Promise<ResumoDaCarteira[]> => {
      const qs = paramsDaApiCarteira(filtros);
      const resposta = await apiClient.get<ResumoDaCarteiraResponse>(
        `/api/v1/contacts/carteira/resumo?${qs.toString()}`,
      );
      return normalizarResumoCarteira(resposta);
    },
    staleTime: 30_000,
  });
}
