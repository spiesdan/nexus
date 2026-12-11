"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { apiClient } from "@/lib/api/client";

/**
 * RELATÓRIO DIÁRIO DAS 18:00 — leitura e gravação da configuração.
 *
 * Contrato do Backend (10/12/2026): `GET`/`PATCH /api/v1/settings/relatorio-diario`.
 * O GET devolve o telefone MASCARADO (`keep_last=4`) e, quando nunca houve
 * configuração, `{ ativo: false, telefone: null, nome: null }`.
 *
 * `PATCH` manda só o que mudou: ligar/desligar não pode exigir redigitar o
 * telefone que o GET, de propósito, não devolve inteiro. O telefone completo só
 * viaja quando a pessoa digita um novo.
 */

export interface RelatorioDiarioConfig {
  ativo: boolean;
  /** Mascarado pelo servidor (`+551199999****`); `null` = nunca configurado. */
  telefone: string | null;
  nome: string | null;
}

export interface RelatorioDiarioPatch {
  ativo: boolean;
  /** Só quando a pessoa digitou um número novo, em E.164. */
  telefone?: string;
  nome?: string;
}

export function useRelatorioDiario() {
  return useQuery({
    queryKey: ["settings", "relatorio-diario"],
    queryFn: async () => {
      const resposta = await apiClient.get<{ data: RelatorioDiarioConfig }>(
        "/api/v1/settings/relatorio-diario",
      );
      return resposta.data;
    },
    staleTime: 30_000,
  });
}

export function useSalvarRelatorioDiario() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (patch: RelatorioDiarioPatch) =>
      apiClient.patch<{ data: RelatorioDiarioConfig }>("/api/v1/settings/relatorio-diario", patch),
    onSuccess: (resposta) => {
      qc.setQueryData(["settings", "relatorio-diario"], resposta.data);
    },
  });
}

/**
 * O PATCH aceita o que se digita (`(47) 99675-1010`, `47996751010`,
 * `+5547996751010`) e normaliza no servidor. A checagem local é só para não
 * mandar vazio ou texto: quem decide o formato final é o `normalizePhoneBR`
 * da rota, e o erro dele aparece no campo.
 */
export function telefoneDoRelatorioValido(valor: string): boolean {
  const digitos = valor.replace(/\D/g, "");
  if (digitos.length === 10 || digitos.length === 11) return true;
  if ((digitos.length === 12 || digitos.length === 13) && digitos.startsWith("55")) return true;
  return false;
}
