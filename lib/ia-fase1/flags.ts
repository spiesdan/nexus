import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";

/**
 * FLAGS POR RECURSO DA IA FASE 1 (Plano 05 / G-IA1).
 *
 * Default seguro = TODAS DESLIGADAS. A configuração vive em
 * `organizations.settings.ia_fase1` (jsonb já existente; sem tabela/schema
 * novo) e cada recurso (o01, o02, o08) só liga com `true` explícito. Desligar
 * não apaga dado nenhum; as rotas respondem 403 e as telas escondem o botão.
 * O PATCH exige `requireRole("manager")` e é auditado.
 */
export const RECURSOS_IA_FASE1 = ["o01", "o02", "o08"] as const;
export type RecursoIaFase1 = (typeof RECURSOS_IA_FASE1)[number];

export interface FlagsIaFase1 {
  o01: boolean;
  o02: boolean;
  o08: boolean;
}

export const FLAGS_IA_FASE1_PADRAO: FlagsIaFase1 = {
  o01: false,
  o02: false,
  o08: false,
};

export const flagsIaFase1PatchSchema = z
  .object({
    o01: z.boolean().optional(),
    o02: z.boolean().optional(),
    o08: z.boolean().optional(),
  })
  .strict();

export function lerFlagsIaFase1(settings: unknown): FlagsIaFase1 {
  const raw = settings && typeof settings === "object" ? (settings as Record<string, unknown>) : {};
  const bloco =
    raw.ia_fase1 && typeof raw.ia_fase1 === "object"
      ? (raw.ia_fase1 as Record<string, unknown>)
      : {};
  return {
    o01: bloco.o01 === true,
    o02: bloco.o02 === true,
    o08: bloco.o08 === true,
  };
}

/** Preserva todo o resto de `organizations.settings`; só altera o bloco ia_fase1. */
export function mesclarFlagsNosSettings(
  settings: unknown,
  flags: FlagsIaFase1,
): Record<string, unknown> {
  const base =
    settings && typeof settings === "object" && !Array.isArray(settings)
      ? { ...(settings as Record<string, unknown>) }
      : {};
  return { ...base, ia_fase1: { ...flags } };
}

/** Leitura fail-closed: falha de leitura devolve todas desligadas. */
export async function carregarFlagsIaFase1(
  supabase: SupabaseClient,
  organizationId: string,
): Promise<FlagsIaFase1> {
  try {
    const { data, error } = await supabase
      .from("organizations")
      .select("settings")
      .eq("id", organizationId)
      .maybeSingle();
    if (error) return { ...FLAGS_IA_FASE1_PADRAO };
    return lerFlagsIaFase1((data as { settings?: unknown } | null)?.settings);
  } catch {
    return { ...FLAGS_IA_FASE1_PADRAO };
  }
}
