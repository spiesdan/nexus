/**
 * POST /api/v1/fiscal-rtc-aliquotas/consultar-rfb — gancho manual com a RFB.
 *
 * Manager+. Recebe `{ competencia }`, usa o CNPJ do emitente da organização e
 * chama `consultarAliquotaSn`. Sem `RFB_RTC_ALIQUOTAS_URL` responde 422
 * `fiscal_nao_configurado` com o motivo orientando o cadastro manual, SEM
 * criar linha e sem inventar número. Quando a RFB responde `ok`, deriva a
 * linha (aliquota_das + partilha) de forma que o banco reproduza os
 * percentuais efetivos informados, grava com `fonte: 'rfb'` e audita.
 *
 * O token (`RFB_RTC_ALIQUOTAS_TOKEN`) é server-only: não vai para a resposta,
 * para o erro nem para log.
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { audit } from "@/lib/audit";
import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { env } from "@/lib/env";
import { consultarAliquotaSn } from "@/lib/fiscal/rfb-aliquotas";
import { derivarLinhaDaRfb } from "@/lib/fiscal/rtc-aliquota-rfb";
import { normalizarCompetencia } from "@/lib/fiscal/rtc-aliquotas";
import {
  COLUNAS_DA_ALIQUOTA_RTC,
  consultarRfbSchema,
  normalizarLinhaAliquotaRtc,
} from "@/lib/schemas/fiscal-rtc";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("manager", { requestId, resource: "fiscal_rtc_aliquotas_sn" });
  if (!authz.ok) return authz.response;

  const parsed = consultarRfbSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return fail("validation_failed", "Dados inválidos.", 422, {
      requestId,
      details: parsed.error.flatten().fieldErrors as Record<string, unknown>,
    });
  }
  const competencia = normalizarCompetencia(parsed.data.competencia);
  if (!competencia) {
    return fail("validation_failed", "Competência inválida.", 422, { requestId });
  }

  const supabase = await createClient();
  const { data: config } = await supabase
    .from("fiscal_settings")
    .select("emitente_documento")
    .eq("organization_id", authz.org.orgId)
    .maybeSingle();
  const emitente = (config as unknown as { emitente_documento?: string | null } | null)?.emitente_documento ?? null;

  const consulta = await consultarAliquotaSn({
    cnpj: emitente ?? "",
    competencia,
    url: env.RFB_RTC_ALIQUOTAS_URL,
    token: env.RFB_RTC_ALIQUOTAS_TOKEN,
  });

  if (consulta.status === "indisponivel") {
    return fail("fiscal_nao_configurado", consulta.motivo, 422, {
      requestId,
      details: { status: "indisponivel", motivo: consulta.motivo },
    });
  }
  if (consulta.status === "erro") {
    const erroDeCadastro = consulta.motivo.includes("CNPJ do emitente");
    return fail(
      erroDeCadastro ? "fiscal_nao_configurado" : "upstream_unavailable",
      consulta.motivo,
      erroDeCadastro ? 422 : 502,
      {
        requestId,
        details: {
          status: "erro",
          motivo: consulta.motivo,
          ...(consulta.httpStatus !== undefined ? { httpStatus: consulta.httpStatus } : {}),
        },
      },
    );
  }

  const derivada = derivarLinhaDaRfb(consulta.pIbsSn, consulta.pCbsSn, competencia);
  if (!derivada) {
    return fail(
      "upstream_unavailable",
      "A RFB respondeu alíquotas que não fecham na memória de cálculo; cadastre a linha manualmente.",
      502,
      { requestId, details: { status: "erro" } },
    );
  }

  const { data, error } = await supabase
    .from("fiscal_rtc_aliquotas_sn")
    .upsert(
      {
        organization_id: authz.org.orgId,
        competencia,
        aliquota_das: derivada.aliquota_das,
        anexo: null,
        faixa: null,
        p_ibs_partilha: derivada.p_ibs_partilha,
        p_cbs_partilha: derivada.p_cbs_partilha,
        memoria_calculo: derivada.memoria_calculo,
        fonte: "rfb",
        observacao: null,
      },
      { onConflict: "organization_id,competencia" },
    )
    .select(COLUNAS_DA_ALIQUOTA_RTC)
    .single();

  if (error || !data) {
    return fail("internal_error", "Erro ao salvar a alíquota consultada na RFB.", 500, { requestId });
  }

  await audit({
    organizationId: authz.org.orgId,
    actorUserId: authz.user.id,
    action: "fiscal_rtc_aliquota.upserted",
    resourceType: "fiscal_rtc_aliquotas_sn",
    resourceId: null,
    requestId,
    metadata: { competencia, fonte: "rfb" },
  });

  return ok(
    { status: "ok" as const, linha: normalizarLinhaAliquotaRtc(data as unknown as Record<string, unknown>) },
    { requestId },
  );
}
