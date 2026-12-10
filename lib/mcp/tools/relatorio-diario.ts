/**
 * crm_daily_report — o dia da operação numa leitura só.
 *
 * O relatório em si vive em `lib/relatorios/diario.ts` porque o cron das 18:00
 * entrega exatamente o mesmo payload. Esta tool é a porta do agente; a conta
 * não se repete aqui.
 */
import { z } from "zod";

import { montarRelatorioDiario } from "@/lib/relatorios/diario";

import type { McpToolDefinition } from "../types";

const dataIsoSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "date usa AAAA-MM-DD")
  .refine((v) => {
    const d = new Date(`${v}T00:00:00Z`);
    return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
  }, "date inválida");

const relatorioDiarioInputShape = {
  date: dataIsoSchema
    .optional()
    .describe("Dia do relatório em AAAA-MM-DD, no fuso da organização. Padrão: hoje."),
};

export const crmDailyReport: McpToolDefinition<typeof relatorioDiarioInputShape> = {
  name: "crm_daily_report",
  description:
    "Relatório do dia da operação: pedidos criados, notas emitidas (com impostos do XML), clientes novos, " +
    "conversas atendidas, vendas do dia por cidade e por forma de pagamento, total do mês até agora e " +
    "campanhas ativas com abordagens e respostas. Use quando perguntarem 'como foi o dia', 'o que saiu hoje' " +
    "ou 'como estão as campanhas'. A fonte e a janela vêm no próprio retorno; zero é zero, nunca estimativa.",
  inputSchema: relatorioDiarioInputShape,
  category: "read",
  requiresRole: "agent",
  requiresScope: "mcp:read",
  handler: async (input, ctx) => {
    return montarRelatorioDiario({
      supabase: ctx.supabase,
      orgId: ctx.organizationId,
      dia: input.date,
    });
  },
};
