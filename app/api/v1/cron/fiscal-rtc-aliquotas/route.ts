/**
 * POST /api/v1/cron/fiscal-rtc-aliquotas — rotina mensal do RTC (RFB).
 *
 * Mesmo molde do fiscal-drain: Bearer INTERNAL_CRON_SECRET (ou
 * INTERNAL_SECRET), admin client, resumo JSON. Roda uma vez por mês pelo
 * scheduler da VPS; em dev, `pnpm dev:crons`.
 *
 * Sem `RFB_RTC_ALIQUOTAS_URL` responde `{ configurado: false }` e NÃO grava
 * nada (nem auditoria). Para cada organização com `rtc_modo = 'simples'` e
 * CRT 1, tenta a competência corrente no fuso do estabelecimento e só grava
 * quando a RFB responder `ok`; erro/indisponível é pulado e contado, sem
 * inventar número. Nenhuma escrita em organização fora desse filtro; o token
 * da RFB não vai para resposta, erro nem log.
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { audit } from "@/lib/audit";
import { ok, fail } from "@/lib/api/wrappers";
import { env } from "@/lib/env";
import { competenciaDaEmissao } from "@/lib/fiscal/competencia";
import { consultarAliquotaSn } from "@/lib/fiscal/rfb-aliquotas";
import { derivarLinhaDaRfb } from "@/lib/fiscal/rtc-aliquota-rfb";
import { competenciaDoMesDoDia } from "@/lib/fiscal/rtc-aliquotas";
import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

async function handle(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();

  const auth = req.headers.get("authorization") ?? "";
  const bearer = auth.startsWith("Bearer ") ? auth.slice("Bearer ".length).trim() : "";
  const headerSecret = req.headers.get("x-cron-secret")?.trim() ?? "";
  const provided = bearer || headerSecret;

  const accepted: string[] = [];
  if (env.INTERNAL_CRON_SECRET) accepted.push(env.INTERNAL_CRON_SECRET);
  if (env.INTERNAL_SECRET) accepted.push(env.INTERNAL_SECRET);

  if (accepted.length === 0 || !provided || !accepted.includes(provided)) {
    return fail("forbidden", "Cron secret missing or invalid.", 403, { requestId });
  }

  const url = env.RFB_RTC_ALIQUOTAS_URL.trim();
  if (!url) {
    return ok(
      { configurado: false, organizacoes: 0, gravadas: 0, ignoradas: 0, erros: 0 },
      { requestId },
    );
  }

  try {
    const admin = createAdminClient();
    const { data: configs } = await admin
      .from("fiscal_settings")
      .select("organization_id, emitente_documento, uf, crt")
      .eq("rtc_modo", "simples");
    const organizacoes = (configs ?? []) as unknown as {
      organization_id: string;
      emitente_documento: string | null;
      uf: string | null;
      crt: string | null;
    }[];
    const ids = organizacoes.map((o) => o.organization_id);
    const fusos = new Map<string, string | null>();
    if (ids.length > 0) {
      const { data: orgs } = await admin
        .from("organizations")
        .select("id, timezone")
        .in("id", ids);
      for (const o of (orgs ?? []) as unknown as { id: string; timezone: string | null }[]) {
        fusos.set(o.id, o.timezone);
      }
    }

    const agora = new Date();
    let gravadas = 0;
    let ignoradas = 0;
    let erros = 0;

    for (const cfg of organizacoes) {
      if (cfg.crt !== "1") {
        ignoradas++;
        continue;
      }
      const dia = competenciaDaEmissao(agora, cfg.uf, fusos.get(cfg.organization_id) ?? null);
      const competencia = competenciaDoMesDoDia(dia);
      if (!competencia) {
        erros++;
        continue;
      }
      const consulta = await consultarAliquotaSn({
        cnpj: cfg.emitente_documento ?? "",
        competencia,
        url,
        token: env.RFB_RTC_ALIQUOTAS_TOKEN,
      });
      if (consulta.status !== "ok") {
        erros++;
        continue;
      }
      const derivada = derivarLinhaDaRfb(consulta.pIbsSn, consulta.pCbsSn, competencia);
      if (!derivada) {
        erros++;
        continue;
      }
      const { error } = await admin.from("fiscal_rtc_aliquotas_sn").upsert(
        {
          organization_id: cfg.organization_id,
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
      );
      if (!error) {
        gravadas++;
        await audit({
          organizationId: cfg.organization_id,
          action: "fiscal_rtc_aliquota.upserted",
          resourceType: "fiscal_rtc_aliquotas_sn",
          resourceId: null,
          requestId,
          metadata: { competencia, fonte: "rfb", origem: "cron" },
        });
      } else {
        erros++;
      }
    }

    return ok(
      {
        configurado: true,
        organizacoes: organizacoes.length,
        gravadas,
        ignoradas,
        erros,
      },
      { requestId },
    );
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    logger.error("[fiscal-rtc-aliquotas.cron] threw", { error: detail, requestId });
    return fail("internal_error", detail, 500, { requestId });
  }
}

export async function GET(req: NextRequest): Promise<Response> {
  return handle(req);
}

export async function POST(req: NextRequest): Promise<Response> {
  return handle(req);
}
