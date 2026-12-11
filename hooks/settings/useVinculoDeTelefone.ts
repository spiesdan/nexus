"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { apiClient } from "@/lib/api/client";
import { ApiError } from "@/lib/api/types";

/**
 * DADOS DO VÍNCULO DE TELEFONE — a única porta entre a tela e a API.
 *
 * Contrato FIXADO pelo CTO em 10/12/2026 (docs/architecture/
 * vinculo-telefone-usuario.md):
 *
 *   GET  /api/v1/me/phone-links            → { phone_links: [...] }
 *   POST /api/v1/me/phone-links/:id/approve → corpo { id }
 *   POST /api/v1/me/phone-links/:id/reject  → corpo { id }
 *   POST /api/v1/me/phone-links/:id/revoke  → corpo { id }
 *
 * A prova de MFA NUNCA vai no corpo: vem da sessão com aal2 fresco, que a
 * tela eleva antes com `provarMfaNoTurno`. O servidor recusa sem ela, e esta
 * camada não tenta contornar isso com senha.
 */

export type StatusDoVinculo = "pending" | "active" | "revoked";

export interface VinculoDeTelefone {
  id: string;
  phone_e164: string;
  /** Já mascarado pelo servidor; a lista não recalcula o mascaramento. */
  phone_masked: string;
  status: StatusDoVinculo;
  created_at: string;
  approved_at: string | null;
  revoked_at: string | null;
  /** Validade do código que gerou o pedido; presente quando `pending`. */
  challenge_expires_at?: string | null;
}

export interface CodigoDeVinculo {
  code: string;
  expires_at: string;
  instructions: string;
}

export function useVinculosDeTelefone() {
  return useQuery({
    queryKey: ["me", "phone-links"],
    queryFn: async () => {
      const resposta = await apiClient.get<{ data: { phone_links: VinculoDeTelefone[] } }>(
        "/api/v1/me/phone-links",
      );
      return resposta.data.phone_links ?? [];
    },
    // Vínculo muda por ação do próprio dono (ou por mensagem no WhatsApp, que
    // chega do outro lado). Trinta segundos evita reconsultar a cada foco sem
    // esconder por muito tempo um `pending` recém-criado.
    staleTime: 30_000,
  });
}

/**
 * Emissão do código (ato 1). Esta rota é a do PR #1208 e devolve o código em
 * claro UMA vez: é ele que a pessoa envia pelo WhatsApp da empresa. O código
 * não é persistido no cliente nem aparece em URL/log/toast.
 */
export function useEmitirCodigoDeVinculo() {
  return useMutation({
    mutationFn: async () =>
      apiClient.post<{ data: CodigoDeVinculo }>("/api/v1/me/phone-links", {}),
  });
}

export function useAprovarVinculo() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) =>
      apiClient.post<{ data: VinculoDeTelefone }>(
        `/api/v1/me/phone-links/${encodeURIComponent(id)}/approve`,
        { id },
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
        { id },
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
      apiClient.post<{ data: { id: string } }>(
        `/api/v1/me/phone-links/${encodeURIComponent(id)}/revoke`,
        { id },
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
