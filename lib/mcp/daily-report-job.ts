/**
 * JOB DIÁRIO DO RELATÓRIO — 18:00 America/Sao_Paulo.
 *
 * Monta o `crm_daily_report` da organização e envia ao contato "Boss" pelo
 * caminho canônico de mensagem (`ensureConversation` + `sendMessageHandler`).
 *
 * Idempotente por dia: antes de enviar, procura um `event_log` com
 * `event_type = mcp.daily_report.sent` para o mesmo contato e o mesmo `dia`
 * (fuso da organização). Falha de canal NÃO é enviada como sucesso: grava
 * `mcp.daily_report.failed` com o motivo e devolve o status.
 *
 * A janela/template do WhatsApp é do canal: quando ele recusa, o erro é
 * registrado. Nada aqui finge entrega.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import { sendMessageHandler } from "@/app/api/v1/messages/_handler";
import { ensureConversation, sessaoProntaParaEnvio } from "@/lib/automation/start-conversation";
import { diaNoFuso } from "@/lib/comercial/inteligencia";
import { fusoValido } from "@/lib/comercial/visao-do-mes";
import { logger } from "@/lib/logger";
import type { McpContext } from "@/lib/mcp/types";

import { crmDailyReport } from "./tools/comercio";

export const TELEFONE_BOSS = "+5547996751010";
const EVENTO_ENVIADO = "mcp.daily_report.sent";
const EVENTO_FALHOU = "mcp.daily_report.failed";

type Relatorio = Awaited<ReturnType<typeof crmDailyReport.handler>>;

function brl(cents: number): string {
  return new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(cents / 100);
}

function formatarTexto(dia: string, r: Relatorio): string {
  const bruto = r as unknown as {
    atividade: { pedidos_criados: number; notas_emitidas: number; clientes_novos: number; conversas_atendidas: number };
    vendas: { total_cents: number; qtd: number; por_cidade: { cidade: string; total_cents: number; qtd: number }[] };
    mes_ate_agora: { total_cents: number; qtd: number };
    notas: { qtd: number; total_cents: number; impostos_cents: number | null; impostos_motivo: string | null };
    campanhas: { ativas: number; contatos_abordados_hoje: number };
  };
  const cidades = bruto.vendas.por_cidade
    .slice(0, 5)
    .map((c) => `${c.cidade}: ${c.qtd} pedido(s), ${brl(c.total_cents)}`)
    .join("; ");
  return [
    `Relatório do dia ${dia.split("-").reverse().join("/")}`,
    `Pedidos criados: ${bruto.atividade.pedidos_criados} | Vendas: ${bruto.vendas.qtd} pedido(s), ${brl(bruto.vendas.total_cents)}`,
    cidades ? `Por cidade: ${cidades}` : "Por cidade: sem pedidos",
    `Mês até agora: ${bruto.mes_ate_agora.qtd} pedido(s), ${brl(bruto.mes_ate_agora.total_cents)}`,
    `Notas: ${bruto.notas.qtd}, ${brl(bruto.notas.total_cents)}` +
      (bruto.notas.impostos_cents == null
        ? ` (impostos: — ${bruto.notas.impostos_motivo ?? ""})`
        : ` (impostos: ${brl(bruto.notas.impostos_cents)})`),
    `Campanhas ativas: ${bruto.campanhas.ativas} | Contatos abordados hoje: ${bruto.campanhas.contatos_abordados_hoje}`,
  ].join("\n");
}

async function jaEnviado(admin: SupabaseClient, orgId: string, contactId: string, dia: string): Promise<boolean> {
  const { data, error } = await admin
    .from("event_log")
    .select("id")
    .eq("organization_id", orgId)
    .eq("event_type", EVENTO_ENVIADO)
    .eq("entity_id", contactId)
    .contains("metadata", { dia })
    .limit(1);
  if (error) throw new Error(`idempotencia_falhou: ${error.message}`);
  return (data ?? []).length > 0;
}

async function registrar(
  admin: SupabaseClient,
  orgId: string,
  contactId: string,
  dia: string,
  evento: string,
  metadata: Record<string, unknown>,
): Promise<void> {
  const { error } = await admin.from("event_log").insert({
    organization_id: orgId,
    event_type: evento,
    entity_kind: "contacts",
    entity_id: contactId,
    metadata: { dia, ...metadata },
    payload: {},
    // Log, não trabalho: `done` nos dois casos para o drain do event_log nunca
    // reivindicar esta linha (o tipo também não está em handledTypes).
    status: "done",
  });
  if (error) throw new Error(`log_relatorio_falhou: ${error.message}`);
}

export interface ResultadoDoJob {
  enviados: number;
  pulados: number;
  falhas: number;
}

export async function enviarRelatorioDiario(
  admin: SupabaseClient,
  agora = new Date(),
): Promise<ResultadoDoJob> {
  const { data: orgs, error } = await admin
    .from("organizations")
    .select("id, timezone")
    .eq("status", "active");
  if (error) throw new Error(`ler_organizacoes_falhou: ${error.message}`);

  const resultado: ResultadoDoJob = { enviados: 0, pulados: 0, falhas: 0 };
  for (const org of (orgs ?? []) as unknown as { id: string; timezone: string | null }[]) {
    const fuso = fusoValido(org.timezone ?? null);
    const dia = diaNoFuso(agora.toISOString(), fuso);
    const { data: contatos, error: erroContatos } = await admin
      .from("contacts")
      .select("id, display_name, phone_number")
      .eq("organization_id", org.id)
      .or("display_name.ilike.%boss%,phone_number.like.%996751010");
    if (erroContatos) throw new Error(`ler_contato_boss_falhou: ${erroContatos.message}`);
    const contato =
      ((contatos ?? []) as unknown as { id: string; display_name: string | null; phone_number: string | null }[]).find(
        (c) => (c.display_name ?? "").toLowerCase().includes("boss"),
      ) ?? (contatos ?? [])[0];
    if (!contato) continue;

    if (await jaEnviado(admin, org.id, contato.id, dia)) {
      resultado.pulados += 1;
      continue;
    }

    const sessao = await sessaoProntaParaEnvio(admin, org.id);
    if (!sessao) {
      await registrar(admin, org.id, contato.id, dia, EVENTO_FALHOU, { motivo: "sem_sessao_de_canal" });
      resultado.falhas += 1;
      continue;
    }

    try {
      const conversationId = await ensureConversation(admin, org.id, contato.id, sessao);
      const contexto: McpContext = {
        organizationId: org.id,
        role: "agent",
        actor: { type: "webhook_source", id: "mcp-daily-report" },
        apiTokenId: "cron",
        requestId: `mcp-daily-report:${org.id}:${dia}`,
        supabase: admin,
      };
      const relatorio = await crmDailyReport.handler({ data: dia }, contexto);
      const texto = formatarTexto(dia, relatorio);
      await sendMessageHandler(
        admin,
        {
          organization_id: org.id,
          actor: { type: "webhook_source", id: "mcp-daily-report" },
          requestId: `mcp-daily-report:${org.id}:${dia}`,
        },
        { conversation_id: conversationId, type: "text", body: texto },
      );
      await registrar(admin, org.id, contato.id, dia, EVENTO_ENVIADO, { conversation_id: conversationId });
      resultado.enviados += 1;
      logger.info("[mcp.daily-report] enviado", { organization_id: org.id, dia });
    } catch (erro) {
      const motivo = erro instanceof Error ? erro.message.slice(0, 300) : String(erro).slice(0, 300);
      await registrar(admin, org.id, contato.id, dia, EVENTO_FALHOU, { motivo });
      resultado.falhas += 1;
      logger.warn("[mcp.daily-report] falha no envio", { organization_id: org.id, dia, motivo });
    }
  }
  return resultado;
}
