/**
 * GET|POST /api/v1/cron/relatorio-diario — o relatório das 18:00 no WhatsApp do dono.
 *
 * O tick roda a cada 10 minutos, mas quem decide se envia é a organização:
 * `settings.relatorio_diario.ativo`, hora local >= 18:00 e a linha do dia em
 * `daily_report_sends` (unique organização+dia). Assim o relatório sai no
 * primeiro tick depois das 18:00 do fuso da organização — e um envio que falhou
 * é tentado de novo no mesmo dia, em vez de sumir até amanhã.
 *
 * Auth: mesmo contrato dos demais crons (Bearer INTERNAL_CRON_SECRET|
 * INTERNAL_SECRET, fail-closed). O resumo só aparece no log quando houve
 * efeito; silêncio de tick sem envio é saúde.
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { ok, fail } from "@/lib/api/wrappers";
import { env } from "@/lib/env";
import { logger } from "@/lib/logger";
import { enviarRelatorioDiario, type ResultadoDoEnvio } from "@/lib/relatorios/diario-envio";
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

  const admin = createAdminClient();
  // Só organizações que ligaram o relatório; a chave é a mesma que o envio lê.
  const { data: organizacoes, error } = await admin
    .from("organizations")
    .select("id")
    .eq("settings->relatorio_diario->>ativo", "true");

  if (error) {
    logger.error("[relatorio-diario.cron] organizations", { error: error.message, requestId });
    return fail("internal_error", "Erro ao listar as organizações.", 500, { requestId });
  }

  const resultados: ResultadoDoEnvio[] = [];
  for (const org of (organizacoes ?? []) as Array<{ id: string }>) {
    try {
      resultados.push(await enviarRelatorioDiario({ admin, organizationId: org.id }));
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      resultados.push({ organizationId: org.id, status: "falhou", erro: detail });
    }
  }

  const semJanela = resultados.filter((r) => r.status === "sem_janela");
  const resumo = {
    organizacoes: resultados.length,
    enviados: resultados.filter((r) => r.status === "enviado").length,
    falharam: resultados.filter((r) => r.status === "falhou").length,
    aguardando: resultados.filter((r) => r.status === "aguardando" || r.status === "em_andamento").length,
    sem_sessao: resultados.filter((r) => r.status === "sem_sessao").length,
    sem_janela: semJanela.length,
    ja_enviados: resultados.filter((r) => r.status === "ja_enviado").length,
    // O motivo importa tanto quanto a contagem: é o que explica ao dono por que
    // a mensagem não saiu (canal oficial fora da janela de 24h, por exemplo).
    motivos_sem_janela: semJanela.map((r) => ({
      org: r.organizationId,
      motivo: r.erro ?? "motivo não informado",
    })),
  };

  if (resumo.enviados > 0 || resumo.falharam > 0 || semJanela.length > 0) {
    const log = semJanela.length > 0 ? logger.warn : logger.info;
    log("[relatorio-diario.cron] tick", { requestId, ...resumo });
  }

  return ok({ ...resumo, resultados: resultados.map((r) => ({ org: r.organizationId, status: r.status })) }, { requestId });
}

export async function GET(req: NextRequest): Promise<Response> {
  return handle(req);
}

export async function POST(req: NextRequest): Promise<Response> {
  return handle(req);
}
