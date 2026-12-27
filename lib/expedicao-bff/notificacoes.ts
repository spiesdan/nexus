/**
 * Notificações da Expedição no BFF P2+ (0401):
 *  - POST /api/v1/expedicao/notifications: evento sintético da própria org,
 *    dedupe por (organization_id, event_id), opt-out respeitado sem envio,
 *    contato/usuário/company de outra org → 422 sem revelar dado de B;
 *  - GET /api/v1/expedicao/notifications/:id: leitura escopada à org, 404
 *    uniforme para id de outra org/inexistente; busca opcional `busca`/`q`
 *    devolve só contatos da própria org.
 * Toda consulta usa service role com organization_id explícito da sessão;
 * resposta nunca inclui destinatário/e-mail/token/segredo.
 */
import { randomUUID } from "node:crypto";
import { z } from "zod";

import { createAdminClient } from "@/lib/supabase/admin";

import type { SessaoConsole } from "./console-sessao";

export const corpoNotificacaoSchema = z
  .object({
    event_id: z.string().trim().min(1).max(200).optional(),
    order_id: z.string().trim().min(1).max(120).optional(),
    order_ids: z.array(z.string().trim().min(1).max(120)).max(100).optional(),
    contact_id: z.string().trim().min(1).max(120).optional(),
    contato_id: z.string().trim().min(1).max(120).optional(),
    destinatario: z.string().trim().min(1).max(320).optional(),
    template: z.string().trim().min(1).max(200).optional(),
    company_uuid: z.string().trim().min(1).max(120).optional(),
    organization_id: z.string().trim().min(1).max(120).optional(),
    user_id: z.string().trim().min(1).max(120).optional(),
    push_token: z.string().trim().min(1).max(512).optional(),
    opt_out: z.boolean().optional(),
    synthetic: z.boolean().optional(),
  })
  .strict();

export type CorpoNotificacao = z.infer<typeof corpoNotificacaoSchema>;

export interface NotificacaoResumo {
  id: string;
  event_id: string;
  status: string;
  enviado: boolean;
  opt_out: boolean;
}

export type ResultadoCriarNotificacao =
  | { ok: true; status: 200 | 202; data: NotificacaoResumo & { dedupe?: boolean } }
  | { ok: false; status: 403 | 404 | 422 | 503; codigo: string; mensagem: string };

interface ContatoRow {
  contact_id: string;
  nome: string | null;
  email: string | null;
  opt_out: boolean;
}

interface NotificacaoRow {
  id: string;
  event_id: string;
  status: string;
  enviado: boolean;
  opt_out: boolean;
  created_at?: string;
}

function falha(
  status: 403 | 404 | 422 | 503,
  codigo: string,
  mensagem: string,
): Extract<ResultadoCriarNotificacao, { ok: false }> {
  return { ok: false, status, codigo, mensagem };
}

function resumo(row: NotificacaoRow): NotificacaoResumo {
  return {
    id: row.id,
    event_id: row.event_id,
    status: row.status,
    enviado: row.enviado === true,
    opt_out: row.opt_out === true,
  };
}

export async function criarNotificacaoBff(input: {
  sessao: SessaoConsole;
  corpo: CorpoNotificacao;
  requestId: string;
}): Promise<ResultadoCriarNotificacao> {
  const { sessao, corpo } = input;
  const admin = createAdminClient();

  if (corpo.company_uuid && corpo.company_uuid !== sessao.companyUuid) {
    return falha(422, "validation_failed", "Requisição inválida.");
  }
  if (corpo.company_uuid && !sessao.companyUuid) {
    return falha(422, "validation_failed", "Requisição inválida.");
  }
  if (corpo.organization_id && corpo.organization_id !== sessao.organizationId) {
    return falha(422, "validation_failed", "Requisição inválida.");
  }
  if (corpo.push_token) {
    return falha(422, "validation_failed", "Canal de push indisponível.");
  }
  if (corpo.user_id) {
    const { data, error } = await admin
      .from("user_organizations")
      .select("user_id")
      .eq("organization_id", sessao.organizationId)
      .eq("user_id", corpo.user_id)
      .is("revoked_at", null)
      .maybeSingle();
    if (error) return falha(503, "unavailable", "Notificações indisponíveis.");
    if (!data) return falha(422, "validation_failed", "Requisição inválida.");
  }

  if (corpo.contact_id && corpo.contato_id && corpo.contact_id !== corpo.contato_id) {
    return falha(422, "validation_failed", "Requisição inválida.");
  }
  const contactId = corpo.contact_id ?? corpo.contato_id ?? null;
  let contato: ContatoRow | null = null;
  if (contactId) {
    const { data, error } = await admin
      .from("expedicao_notificacoes_contatos")
      .select("contact_id, nome, email, opt_out")
      .eq("organization_id", sessao.organizationId)
      .eq("contact_id", contactId)
      .maybeSingle();
    if (error) return falha(503, "unavailable", "Notificações indisponíveis.");
    contato = (data as ContatoRow | null) ?? null;
    if (!contato) return falha(422, "validation_failed", "Contato não encontrado.");
    if (
      corpo.destinatario &&
      contato.email &&
      corpo.destinatario.trim().toLowerCase() !== contato.email.trim().toLowerCase()
    ) {
      return falha(422, "validation_failed", "Requisição inválida.");
    }
  }

  const optOut = corpo.opt_out === true || contato?.opt_out === true;
  const eventId = corpo.event_id?.trim() || randomUUID();

  if (corpo.event_id) {
    const { data, error } = await admin
      .from("expedicao_notificacoes")
      .select("id, event_id, status, enviado, opt_out")
      .eq("organization_id", sessao.organizationId)
      .eq("event_id", eventId)
      .maybeSingle();
    if (error) return falha(503, "unavailable", "Notificações indisponíveis.");
    if (data) {
      return { ok: true, status: 200, data: { ...resumo(data as NotificacaoRow), dedupe: true } };
    }
  }

  const novo = {
    id: randomUUID(),
    organization_id: sessao.organizationId,
    event_id: eventId,
    order_id: corpo.order_id ?? null,
    contact_id: contactId,
    template: corpo.template ?? null,
    opt_out: optOut,
    status: optOut ? "opt_out" : "enfileirada",
    enviado: false,
  };
  const { data: inserido, error: erroInsert } = await admin
    .from("expedicao_notificacoes")
    .insert(novo)
    .select("id, event_id, status, enviado, opt_out")
    .maybeSingle();
  if (erroInsert || !inserido) {
    if (erroInsert && (erroInsert as { code?: string }).code === "23505") {
      const { data: existente } = await admin
        .from("expedicao_notificacoes")
        .select("id, event_id, status, enviado, opt_out")
        .eq("organization_id", sessao.organizationId)
        .eq("event_id", eventId)
        .maybeSingle();
      if (existente) {
        return {
          ok: true,
          status: 200,
          data: { ...resumo(existente as NotificacaoRow), dedupe: true },
        };
      }
    }
    return falha(503, "unavailable", "Notificações indisponíveis.");
  }
  return { ok: true, status: 202, data: resumo(inserido as NotificacaoRow) };
}

export type ResultadoLeituraNotificacao =
  | { ok: true; tipo: "notificacao"; data: NotificacaoResumo | null }
  | { ok: true; tipo: "busca"; contatos: Array<{ id: string; nome: string | null }> }
  | { ok: false; status: 503 };

const ID_RE = /^[A-Za-z0-9_-]{1,120}$/;

/** Busca contatos da própria org (nunca de B) ou lê uma notificação por id. */
export async function lerNotificacaoBff(input: {
  sessao: SessaoConsole;
  id: string;
  termoBusca?: string | null;
}): Promise<ResultadoLeituraNotificacao> {
  const { sessao, id, termoBusca } = input;
  const admin = createAdminClient();

  if (typeof termoBusca === "string" && termoBusca.trim().length > 0) {
    const termo = termoBusca.trim().toLowerCase().slice(0, 120);
    const { data, error } = await admin
      .from("expedicao_notificacoes_contatos")
      .select("contact_id, nome, email, opt_out")
      .eq("organization_id", sessao.organizationId)
      .limit(200);
    if (error) return { ok: false, status: 503 };
    const contatos = ((data ?? []) as unknown as ContatoRow[])
      .filter((c) => {
        const nome = (c.nome ?? "").toLowerCase();
        const email = (c.email ?? "").toLowerCase();
        return nome.includes(termo) || email.includes(termo);
      })
      .slice(0, 20)
      .map((c) => ({ id: c.contact_id, nome: c.nome }));
    return { ok: true, tipo: "busca", contatos };
  }

  if (!ID_RE.test(id)) return { ok: true, tipo: "notificacao", data: null };
  const { data, error } = await admin
    .from("expedicao_notificacoes")
    .select("id, event_id, status, enviado, opt_out")
    .eq("organization_id", sessao.organizationId)
    .eq("id", id)
    .maybeSingle();
  if (error) return { ok: false, status: 503 };
  if (!data) return { ok: true, tipo: "notificacao", data: null };
  return { ok: true, tipo: "notificacao", data: resumo(data as NotificacaoRow) };
}
