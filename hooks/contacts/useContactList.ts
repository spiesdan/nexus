"use client";
import { useInfiniteQuery } from "@tanstack/react-query";
import { apiClient } from "@/lib/api/client";
import { showApiError } from "@/components/feedback/ApiErrorToast";
import type { ContactOrderBy } from "@/lib/schemas/contacts";
import type { Contact } from "@/lib/types/contacts";
import type { CarteiraStatus, ProximaAcaoFiltro } from "@/lib/contacts/carteira";

interface ListResponse {
  data: Contact[];
  meta?: { cursor?: string; has_more?: boolean };
}

export interface ContactListFilters {
  search?: string;
  tag?: string;
  source?: string;
  /** Grafias cruas da cidade canônica escolhida (o filtro usa `IN`). */
  cidade?: string[];
  uf?: string;
  /**
   * Revisão de UF do widget por cidade: só contatos com UF diferente desta
   * (inclui os sem UF). Vem do `revisao.uf` da linha divergente.
   */
  uf_divergente_de?: string;
  /** Filtros da Carteira de Clientes (F1b): status rápido e próxima ação. */
  carteira_status?: CarteiraStatus;
  proxima_acao?: ProximaAcaoFiltro;
  order_by?: ContactOrderBy;
  order_dir?: "asc" | "desc";
  limit?: number;
}

export function useContactList(filters: ContactListFilters) {
  return useInfiniteQuery({
    queryKey: ["contacts", filters],
    initialPageParam: undefined as string | undefined,
    queryFn: async ({ pageParam }) => {
      const qs = new URLSearchParams();
      if (filters.search) qs.set("search", filters.search);
      if (filters.tag) qs.set("tag", filters.tag);
      if (filters.source) qs.set("source", filters.source);
      for (const variante of filters.cidade ?? []) qs.append("cidade", variante);
      if (filters.uf) qs.set("uf", filters.uf);
      if (filters.uf_divergente_de) qs.set("uf_divergente_de", filters.uf_divergente_de);
      if (filters.carteira_status) qs.set("carteira_status", filters.carteira_status);
      if (filters.proxima_acao) qs.set("proxima_acao", filters.proxima_acao);
      if (filters.order_by) qs.set("order_by", filters.order_by);
      if (filters.order_dir) qs.set("order_dir", filters.order_dir);
      if (filters.limit) qs.set("limit", String(filters.limit));
      if (pageParam) qs.set("cursor", pageParam);
      try {
        return await apiClient.get<ListResponse>(`/api/v1/contacts?${qs.toString()}`);
      } catch (err) {
        showApiError(err);
        throw err;
      }
    },
    getNextPageParam: (lastPage) => (lastPage.meta?.has_more ? lastPage.meta.cursor : undefined),
  });
}
