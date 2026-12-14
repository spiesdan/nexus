/**
 * A LISTA DA CONTADORA — classificação do IBS/CBS por NCM.
 *
 * Fonte: decisão de 07/12/2026, com os NCMs do Anexo VIII da LC 214/2025 que a
 * Bill Higiene vende. É lista fechada: NCM fora dela é tributação integral,
 * mesmo que o produto "pareça" de limpeza. O casamento é por NCM EXATO de 8
 * dígitos: 3401.11.10 (sabão comum) não é 3401.11.90 (sabão de toucador).
 *
 * Mora aqui (e não só no script SQL) para a rota, a tela e o teste usarem a
 * MESMA lista. O script `supabase/scripts/2026-12-classificar-ibscbs.sql` é um
 * retrato manual desta lista; mudou o NCM aqui, mude lá também.
 */

/** NCM (8 dígitos) → descrição. CST 200 + cClassTrib 200035, redução de 60%. */
export const NCM_REDUCAO_200035: Record<string, string> = {
  "34011190": "Sabões de toucador",
  "33061000": "Dentifrícios",
  "96032100": "Escovas de dentes",
  "48181000": "Papel higiênico",
  "38089419": "Água sanitária",
  "34011900": "Sabões em barra",
  "96190000": "Fraldas e artigos higiênicos",
};

export interface ClassificacaoDoItem {
  cst: "200" | "000";
  cclassTrib: "200035" | "000001";
  /** Redução da alíquota do item (%); 60 nos produtos do Anexo VIII. */
  reducao: number | null;
}

/** Só os dígitos: o NCM pode chegar formatado ("3401.11.90"). */
export function normalizarNcm(ncm: string | null | undefined): string {
  return (ncm ?? "").replace(/\D/g, "");
}

export function classificacaoDoNcm(ncm: string | null | undefined): ClassificacaoDoItem {
  const digitos = normalizarNcm(ncm);
  return digitos in NCM_REDUCAO_200035
    ? { cst: "200", cclassTrib: "200035", reducao: 60 }
    : { cst: "000", cclassTrib: "000001", reducao: null };
}
