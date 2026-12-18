/**
 * GET /api/v1/fiscal-rtc-aliquotas — alíquotas do Simples da org (viewer+).
 * PUT /api/v1/fiscal-rtc-aliquotas — cadastra/atualiza a linha do mês (manager+).
 *
 * A tabela `fiscal_rtc_aliquotas_sn` (0380) tem RLS de leitura org e escrita
 * manager+. O PUT NUNCA manda `p_ibs_sn`/`p_cbs_sn` (colunas geradas) nem
 * aceita esses campos no corpo; calcula a linha canônica por
 * `calcularAliquotaSn`, grava a memória de cálculo obrigatória e audita só
 * depois do sucesso. A rotina RFB é manual-first: a fonte manual é o caminho
 * normal da contadora; o gancho RFB vive em `consultar-rfb`.
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { audit } from "@/lib/audit";
import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import {
  calcularAliquotaSn,
  normalizarCompetencia,
  PARTILHA_REFERENCIA_ANEXO_I_2027_2028,
} from "@/lib/fiscal/rtc-aliquotas";
import {
  COLUNAS_DA_ALIQUOTA_RTC,
  colocarAliquotaSnSchema,
  normalizarLinhaAliquotaRtc,
  type LinhaAliquotaRtc,
} from "@/lib/schemas/fiscal-rtc";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export async function GET(_req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("viewer", { requestId, resource: "fiscal_rtc_aliquotas_sn" });
  if (!authz.ok) return authz.response;

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("fiscal_rtc_aliquotas_sn")
    .select(COLUNAS_DA_ALIQUOTA_RTC)
    .eq("organization_id", authz.org.orgId)
    .order("competencia", { ascending: false })
    .limit(240);

  if (error) return fail("internal_error", "Erro ao listar as alíquotas do Simples.", 500, { requestId });

  const linhas = ((data ?? []) as unknown as Record<string, unknown>[]).map(normalizarLinhaAliquotaRtc);
  return ok(linhas, {
    requestId,
    meta: { partilha_referencia: PARTILHA_REFERENCIA_ANEXO_I_2027_2028 },
  });
}

export async function PUT(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("manager", { requestId, resource: "fiscal_rtc_aliquotas_sn" });
  if (!authz.ok) return authz.response;

  const parsed = colocarAliquotaSnSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return fail("validation_failed", "Dados inválidos.", 422, {
      requestId,
      details: parsed.error.flatten().fieldErrors as Record<string, unknown>,
    });
  }
  const competencia = normalizarCompetencia(parsed.data.competencia);
  if (!competencia) {
    return fail("validation_failed", "Competência inválida.", 422, {
      requestId,
      details: { fieldErrors: { competencia: ["Competência inválida (use AAAA-MM-01, AAAA-MM ou MM/AAAA)"] } },
    });
  }

  let calculo: ReturnType<typeof calcularAliquotaSn>;
  try {
    calculo = calcularAliquotaSn({
      aliquotaDas: parsed.data.aliquota_das,
      pIbsPartilha: parsed.data.p_ibs_partilha,
      pCbsPartilha: parsed.data.p_cbs_partilha,
      anexo: parsed.data.anexo ?? null,
      faixa: parsed.data.faixa ?? null,
    });
  } catch (err) {
    return fail("validation_failed", err instanceof Error ? err.message : "Dados inválidos.", 422, {
      requestId,
    });
  }
  if (!calculo.memorial.trim()) {
    return fail("validation_failed", "A memória de cálculo não pode ficar vazia.", 422, { requestId });
  }

  const supabase = await createClient();
  const linhaGravada = {
    organization_id: authz.org.orgId,
    competencia,
    aliquota_das: parsed.data.aliquota_das,
    anexo: parsed.data.anexo ?? null,
    faixa: parsed.data.faixa ?? null,
    p_ibs_partilha: parsed.data.p_ibs_partilha,
    p_cbs_partilha: parsed.data.p_cbs_partilha,
    memoria_calculo: calculo.memorial,
    fonte: "manual",
    observacao: parsed.data.observacao?.trim() ? parsed.data.observacao.trim() : null,
  };
  const { data, error } = await supabase
    .from("fiscal_rtc_aliquotas_sn")
    .upsert(linhaGravada, { onConflict: "organization_id,competencia" })
    .select(COLUNAS_DA_ALIQUOTA_RTC)
    .single();

  if (error || !data) {
    if (error?.code === "23514" || error?.code === "23502") {
      return fail("validation_failed", "Alíquota inválida para gravar.", 422, { requestId });
    }
    return fail("internal_error", "Erro ao salvar a alíquota do Simples.", 500, { requestId });
  }

  const linha = normalizarLinhaAliquotaRtc(data as unknown as Record<string, unknown>);
  await audit({
    organizationId: authz.org.orgId,
    actorUserId: authz.user.id,
    action: "fiscal_rtc_aliquota.upserted",
    resourceType: "fiscal_rtc_aliquotas_sn",
    resourceId: null,
    requestId,
    metadata: { competencia, fonte: "manual" },
  });

  return ok(linha as LinhaAliquotaRtc, { requestId });
}
