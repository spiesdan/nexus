/**
 * GET  /api/v1/contacts/[id]/resumo-historico — resumo efêmero (O-02 / Plano 05)
 * POST /api/v1/contacts/[id]/resumo-historico — marca "resumo incorreto"
 *
 * SOMENTE LEITURA para o resumo: nenhum cache/resumo é gravado em
 * `lead_checkpoints`, `lead_notes` ou tabela nova; a resposta existe só na
 * memória do request e na tela. O botão de correção grava apenas telemetria
 * sem PII no logger (motivo fechado + hash do contato); não cria linha em
 * banco nem chama provedor de IA (P-4 continua bloqueando o envio a provedor).
 */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";
import { z } from "zod";

import { ok, fail } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { diaNoFuso } from "@/lib/comercial/inteligencia";
import { fusoDaOrganizacaoNoBanco } from "@/lib/comercial/fuso-da-organizacao";
import {
  montarResumoHistorico,
  type ResumoHistorico,
} from "@/lib/contatos/resumo-historico";
import { hashDaConsulta, registrarConsultaIA } from "@/lib/ai/log-de-consulta";
import { tagDeIdioma } from "@/lib/i18n/datas";
import { IDIOMA_PADRAO } from "@/lib/i18n/idiomas";
import { carregarFlagsIaFase1 } from "@/lib/ia-fase1/flags";
import { logger } from "@/lib/logger";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

const CONTATO_COLS = "id, display_name, name, last_activity_at";
const PEDIDO_COLS = "id, numero, total_cents, status, origem, created_at";
const ATIVIDADE_COLS = "id, type, performed_at";
const CONVERSA_COLS = "id, last_message_at, channel";
const CHECKPOINT_COLS = "id, declaracao, next_action, created_at";
const DEMANDA_COLS = "id, assunto, estado, proximo_passo, aberta_em";

const feedbackSchema = z.object({
  motivo: z.enum(["dado_errado", "faltou_informacao", "confuso", "outro"]),
});

export async function GET(
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("viewer", { requestId, resource: "contacts" });
  if (!authz.ok) return authz.response;

  const { id: contactId } = await ctx.params;
  const supabase = await createClient();
  const flags = await carregarFlagsIaFase1(supabase, authz.org.orgId);
  if (!flags.o02) {
    return fail("forbidden", "Resumo de histórico desligado para esta organização.", 403, { requestId });
  }

  const { data: contato, error: erroContato } = await supabase
    .from("contacts")
    .select(CONTATO_COLS)
    .eq("organization_id", authz.org.orgId)
    .eq("id", contactId)
    .maybeSingle();
  if (erroContato) {
    return fail("internal_error", "Não consegui carregar o cliente agora.", 500, { requestId });
  }
  if (!contato) return fail("not_found", "Contato não encontrado.", 404, { requestId });

  const [pedidos, atividades, conversas, checkpoints, demandas, fuso] = await Promise.all([
    supabase
      .from("commercial_orders")
      .select(PEDIDO_COLS)
      .eq("organization_id", authz.org.orgId)
      .eq("contact_id", contactId)
      .order("created_at", { ascending: false })
      .limit(2000),
    supabase
      .from("crm_lead_activities")
      .select(ATIVIDADE_COLS)
      .eq("organization_id", authz.org.orgId)
      .eq("contact_id", contactId)
      .order("performed_at", { ascending: false })
      .order("id", { ascending: false })
      .limit(1),
    supabase
      .from("conversations")
      .select(CONVERSA_COLS)
      .eq("organization_id", authz.org.orgId)
      .eq("contact_id", contactId)
      .order("last_message_at", { ascending: false, nullsFirst: false })
      .limit(1),
    supabase
      .from("lead_checkpoints")
      .select(CHECKPOINT_COLS)
      .eq("organization_id", authz.org.orgId)
      .eq("contact_id", contactId)
      .order("seq", { ascending: false })
      .limit(1),
    supabase
      .from("demandas")
      .select(DEMANDA_COLS)
      .eq("organization_id", authz.org.orgId)
      .eq("contact_id", contactId)
      .is("fechada_em", null)
      .order("aberta_em", { ascending: true })
      .order("id", { ascending: true })
      .limit(5),
    fusoDaOrganizacaoNoBanco(supabase, authz.org.orgId),
  ]);

  const erro =
    pedidos.error ?? atividades.error ?? conversas.error ?? checkpoints.error ?? demandas.error;
  if (erro) {
    return fail("internal_error", "Não consegui montar o resumo agora.", 500, { requestId });
  }

  const agora = new Date();
  const dados = {
    contact: contato as {
      id: string;
      display_name: string | null;
      name: string | null;
      last_activity_at: string | null;
    },
    pedidos: (pedidos.data ?? []) as Array<{
      id: string;
      numero: number;
      total_cents: number;
      status: string;
      origem: string;
      created_at: string;
    }>,
    ultimaAtividade:
      ((atividades.data ?? [])[0] as
        | { id: string; type: string; performed_at: string }
        | undefined) ?? null,
    ultimaConversa:
      ((conversas.data ?? [])[0] as
        | { id: string; last_message_at: string | null; channel: string }
        | undefined) ?? null,
    checkpoint:
      ((checkpoints.data ?? [])[0] as
        | { id: string; declaracao: unknown; next_action: string | null; created_at: string }
        | undefined) ?? null,
    demandas: (demandas.data ?? []) as Array<{
      id: string;
      assunto: string | null;
      estado: string;
      proximo_passo: string | null;
      aberta_em: string;
    }>,
    hoje: diaNoFuso(agora.toISOString(), fuso),
    fuso,
    geradoEm: agora.toISOString(),
  };

  const resumo: ResumoHistorico = montarResumoHistorico(
    dados,
    tagDeIdioma(authz.user.idioma ?? IDIOMA_PADRAO),
  );
  registrarConsultaIA({
    texto: contactId,
    organizationId: authz.org.orgId,
    userId: authz.user.id,
    role: authz.org.role,
    feature: "o02",
    resultCount: resumo.blocos.length,
  });
  return ok(resumo, { requestId });
}

export async function POST(
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("viewer", { requestId, resource: "contacts" });
  if (!authz.ok) return authz.response;
  const { id: contactId } = await ctx.params;

  const parsed = feedbackSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return fail("validation_failed", "Motivo inválido.", 422, {
      requestId,
      details: parsed.error.flatten().fieldErrors as Record<string, unknown>,
    });
  }

  const supabase = await createClient();
  const flags = await carregarFlagsIaFase1(supabase, authz.org.orgId);
  if (!flags.o02) {
    return fail("forbidden", "Resumo de histórico desligado para esta organização.", 403, { requestId });
  }
  const { data: contato, error } = await supabase
    .from("contacts")
    .select("id")
    .eq("organization_id", authz.org.orgId)
    .eq("id", contactId)
    .maybeSingle();
  if (error) return fail("internal_error", "Não consegui validar o cliente agora.", 500, { requestId });
  if (!contato) return fail("not_found", "Contato não encontrado.", 404, { requestId });

  // Telemetria sem PII: motivo fechado + hash do contato. Não grava em tabela
  // (o resumo é efêmero) e não registra texto livre do usuário.
  try {
    logger.info("[resumo-historico] resumo_incorreto", {
      organization_id: authz.org.orgId,
      contact_id_hash: hashDaConsulta(contactId),
      motivo: parsed.data.motivo,
      request_id: requestId,
    });
  } catch {
    // Pepper inválido: falha fechada, não registra linha nem cai para texto cru.
  }

  return ok({ registrado: true, persistido: false }, { requestId });
}
