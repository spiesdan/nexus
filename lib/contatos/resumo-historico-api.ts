import { apiClient } from "@/lib/api/client";

import type { ResumoHistorico } from "./resumo-historico";

export type MotivoResumoIncorreto = "dado_errado" | "faltou_informacao" | "confuso" | "outro";

/** Busca o resumo efêmero — nada é salvo no servidor. */
export async function buscarResumoHistorico(contactId: string): Promise<ResumoHistorico> {
  const r = await apiClient.get<{ data: ResumoHistorico }>(
    `/api/v1/contacts/${encodeURIComponent(contactId)}/resumo-historico`,
  );
  return r.data;
}

/** Marca "resumo incorreto" sem texto livre — só o motivo fechado. */
export async function enviarResumoIncorreto(
  contactId: string,
  motivo: MotivoResumoIncorreto,
): Promise<void> {
  await apiClient.post(
    `/api/v1/contacts/${encodeURIComponent(contactId)}/resumo-historico`,
    { motivo },
  );
}
