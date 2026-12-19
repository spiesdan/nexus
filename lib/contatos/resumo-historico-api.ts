import { apiClient } from "@/lib/api/client";

import type { ResumoHistorico } from "./resumo-historico";

export type MotivoResumoIncorreto = "dado_errado" | "faltou_informacao" | "confuso" | "outro";

/** Motivos fechados de "Resumo incorreto" (sem texto livre), com rótulo de tela. */
export const MOTIVOS_RESUMO_INCORRETO: ReadonlyArray<{
  id: MotivoResumoIncorreto;
  rotulo: string;
}> = [
  { id: "dado_errado", rotulo: "Dado errado" },
  { id: "faltou_informacao", rotulo: "Faltou informação" },
  { id: "confuso", rotulo: "Confuso" },
  { id: "outro", rotulo: "Outro motivo" },
];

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
