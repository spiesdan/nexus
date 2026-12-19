import { apiClient } from "@/lib/api/client";

import type { FlagsIaFase1 } from "./flags";

/** Lê as flags do tenant ativo; falha fechada = tudo desligado. */
export async function buscarFlagsIaFase1(): Promise<FlagsIaFase1> {
  try {
    const r = await apiClient.get<{ data: FlagsIaFase1 }>("/api/v1/settings/ia-fase1");
    const f = r.data;
    return { o01: f?.o01 === true, o02: f?.o02 === true, o08: f?.o08 === true };
  } catch {
    return { o01: false, o02: false, o08: false };
  }
}
