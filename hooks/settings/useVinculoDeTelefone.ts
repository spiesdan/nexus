"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { apiClient } from "@/lib/api/client";
import { ApiError } from "@/lib/api/types";

/**
 * DADOS DO VÍNCULO DE TELEFONE — a única porta entre a tela e a API.
 *
 * Contrato: `docs/architecture/vinculo-telefone-usuario.md`. As rotas de lista,
 * aprovação, recusa e revogação são do PR B do backend e ainda não existem no
 * momento em que esta tela foi escrita; por isso tudo que depende da FORMA da
 * resposta mora aqui, e não espalhado pelo componente. Quando o PR B entrar,
 * se algum nome divergir, muda este arquivo e a tela continua igual.
 *
 * O que o contrato NÃO fixa (e está assumido, não inventado às cegas):
 *   - a lista vem no envelope padrão `{ data }`, como toda rota `/api/v1`;
 *     aceitamos `data` como array ou como `{ phone_links | vinculos | links }`;
 *   - o telefone vem em `phone_e164` (nome da coluna em `user_phones`);
 *   - a prova de MFA da aprovação é a sessão elevada (TOTP agora) ou a senha
 *     reconfirmada no corpo — a mesma regra do ato 1.
 */

export type StatusDoVinculo = "pending" | "active" | "revoked";

export interface VinculoDeTelefone {
  id: string;
  phone_e164: string;
  status: StatusDoVinculo;
  created_at: string;
  approved_at: string | null;
}

export interface CodigoDeVinculo {
  code: string;
  expires_at: string;
  instructions: string;
}

type ListaCrua =
  | VinculoDeTelefone[]
  | {
      phone_links?: VinculoDeTelefone[];
      vinculos?: VinculoDeTelefone[];
      links?: VinculoDeTelefone[];
    };

function linhasDaLista(data: ListaCrua | null | undefined): VinculoDeTelefone[] {
  if (!data) return [];
  if (Array.isArray(data)) return data;
  return data.phone_links ?? data.vinculos ?? data.links ?? [];
}

export function useVinculosDeTelefone() {
  return useQuery({
    queryKey: ["me", "phone-links"],
    queryFn: async () => {
      const resposta = await apiClient.get<{ data: ListaCrua }>("/api/v1/me/phone-links");
      return linhasDaLista(resposta.data);
    },
    // Vínculo muda por ação do próprio dono (ou por mensagem no WhatsApp, que
    // chega do outro lado). Trinta segundos evita reconsultar a cada foco sem
    // esconder por muito tempo um `pending` recém-criado.
    staleTime: 30_000,
  });
}

export function useEmitirCodigoDeVinculo() {
  return useMutation({
    mutationFn: async (senha?: string) =>
      apiClient.post<{ data: CodigoDeVinculo }>("/api/v1/me/phone-links", {
        ...(senha ? { password: senha } : {}),
      }),
  });
}

/**
 * Aprovar exige MFA fresca. Quem tem TOTP prova antes, nesta sessão
 * (`provarMfaNoTurno`), e o POST vai sem corpo; quem não tem segundo fator
 * reconfirma a senha no MESMO pedido, como manda o contrato.
 */
export function useAprovarVinculo() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, senha }: { id: string; senha?: string }) =>
      apiClient.post<{ data: VinculoDeTelefone }>(
        `/api/v1/me/phone-links/${encodeURIComponent(id)}/approve`,
        senha ? { password: senha } : {},
      ),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["me", "phone-links"] });
    },
  });
}

export function useRecusarVinculo() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) =>
      apiClient.post<{ data: { id: string } }>(
        `/api/v1/me/phone-links/${encodeURIComponent(id)}/reject`,
        {},
      ),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["me", "phone-links"] });
    },
  });
}

export function useRevogarVinculo() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) =>
      apiClient.delete<{ data: { id: string } }>(
        `/api/v1/me/phone-links/${encodeURIComponent(id)}`,
      ),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["me", "phone-links"] });
    },
  });
}

/** `mfa_required` significa "prove de novo"; qualquer outro 403 é recusa. */
export function ehFaltaDeMfa(erro: unknown): boolean {
  return erro instanceof ApiError && erro.status === 403 && erro.code === "mfa_required";
}
