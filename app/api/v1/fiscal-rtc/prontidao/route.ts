/**
 * GET /api/v1/fiscal-rtc/prontidao — checklist de ativação/emissão do RTC.
 *
 * Viewer+. Calcula com a função pura `calcularProntidaoRtc` (via loader que
 * respeita organization_id) o que falta na organização, a alíquota do Simples
 * da competência alvo e os produtos ativos com pendência de classificação/
 * cAtivSN efetivos. A mesma prontidão é cobrada no PUT /fiscal-settings quando
 * `rtc_modo` fica diferente de null — a tela bloqueia e o servidor recusa de
 * novo, sem gravar.
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { carregarProntidaoRtc } from "@/lib/fiscal/rtc-prontidao-servidor";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

const COLUNAS_RTC =
  "rtc_modo, rtc_cativsn, rtc_cst, rtc_cclass_trib, rtc_p_ibs_uf, rtc_p_ibs_mun, rtc_p_cbs, crt, uf";

export async function GET(_req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("viewer", { requestId, resource: "fiscal_settings" });
  if (!authz.ok) return authz.response;

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("fiscal_settings")
    .select(COLUNAS_RTC)
    .eq("organization_id", authz.org.orgId)
    .maybeSingle();
  if (error) return fail("internal_error", "Erro ao ler a configuração fiscal.", 500, { requestId });

  const config = (data ?? {}) as unknown as {
    rtc_modo?: string | null;
    rtc_cativsn?: string | null;
    rtc_cst?: string | null;
    rtc_cclass_trib?: string | null;
    rtc_p_ibs_uf?: number | null;
    rtc_p_ibs_mun?: number | null;
    rtc_p_cbs?: number | null;
    crt?: string | null;
    uf?: string | null;
  };

  const prontidao = await carregarProntidaoRtc(supabase, authz.org.orgId, config);
  return ok(prontidao, { requestId });
}
