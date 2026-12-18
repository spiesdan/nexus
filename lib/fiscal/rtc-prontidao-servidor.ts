/**
 * Carrega do banco o que a prontidão precisa e chama a função pura.
 *
 * Sempre com `organization_id` explícito nas consultas; quem chama passa o
 * client (sessão ou admin) e o orgId derivado da autenticação.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import {
  calcularProntidaoRtc,
  competenciaAlvoRtc,
  type ConfigRtcCompleta,
  type ProntidaoRtc,
  type ProdutoParaProntidao,
} from "./rtc-prontidao";

const COLUNAS_DO_PRODUTO_RTC =
  "id, codigo, nome, ncm, cst_ibscbs, cclass_trib, cativsn";

export async function carregarProntidaoRtc(
  supabase: SupabaseClient,
  organizationId: string,
  config: ConfigRtcCompleta,
  opcoes?: { agora?: Date; competenciaAlvo?: string },
): Promise<ProntidaoRtc> {
  const { data: org } = await supabase
    .from("organizations")
    .select("timezone")
    .eq("id", organizationId)
    .maybeSingle();
  const fuso = (org as unknown as { timezone?: string | null } | null)?.timezone ?? null;

  const competenciaAlvo =
    opcoes?.competenciaAlvo ??
    competenciaAlvoRtc(opcoes?.agora ?? new Date(), config.uf ?? null, fuso);

  const { data: produtos } = await supabase
    .from("catalog_products")
    .select(COLUNAS_DO_PRODUTO_RTC)
    .eq("organization_id", organizationId)
    .eq("ativo", true)
    .order("codigo");

  let linha: { p_ibs_sn: number | string; p_cbs_sn: number | string } | null = null;
  if (config.rtc_modo === "simples") {
    const { data } = await supabase
      .from("fiscal_rtc_aliquotas_sn")
      .select("p_ibs_sn, p_cbs_sn")
      .eq("organization_id", organizationId)
      .eq("competencia", competenciaAlvo)
      .maybeSingle();
    linha = (data as unknown as { p_ibs_sn: number | string; p_cbs_sn: number | string } | null) ?? null;
  }

  return calcularProntidaoRtc({
    config,
    produtosAtivos: (produtos ?? []) as unknown as ProdutoParaProntidao[],
    aliquota: { competencia: competenciaAlvo, linha },
    competenciaAlvo,
  });
}
