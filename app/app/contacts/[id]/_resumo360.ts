"use client";
import { useQuery } from "@tanstack/react-query";

import { apiClient } from "@/lib/api/client";

export interface ResumoLead {
  id: string;
  title: string;
  status: string;
  value_cents: number | null;
  updated_at: string;
}

export interface ResumoDemanda {
  id: string;
  aberta_em: string;
  origem: string;
  estado: string;
  proximo_passo: string | null;
}

export interface Resumo360 {
  leads: ResumoLead[];
  demandas: ResumoDemanda[];
  leadsAbertos: number;
}

/**
 * Negócios e demandas do dossiê (cache compartilhado pelas abas).
 *
 * O HISTÓRICO DE COMPRA saiu daqui: ele é calculado no server component
 * (`page.tsx`) e chega por prop. O cliente não recalcula número comercial nem
 * faz uma segunda busca de pedidos só para o cabeçalho.
 */
export function useResumo360(contactId: string) {
  const summary = useQuery({
    queryKey: ["contato", contactId, "crm-summary"],
    queryFn: () =>
      apiClient
        .get<{ data: { leads: ResumoLead[]; demandas: ResumoDemanda[] } }>(
          `/api/v1/contacts/${contactId}/crm-summary`,
        )
        .then((r) => r.data),
  });

  const leads = summary.data?.leads ?? [];
  const resumo: Resumo360 | null = summary.data
    ? {
        leads,
        demandas: summary.data.demandas ?? [],
        leadsAbertos: leads.filter((l) => l.status === "open").length,
      }
    : null;

  return {
    resumo,
    isLoading: summary.isLoading,
    isError: summary.isError,
    refetch: () => void summary.refetch(),
  };
}
