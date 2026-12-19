/**
 * LGPD export collector — aggregates all personal data the CRM holds about
 * one contact (Art. 18 II — direito de acesso).
 *
 * CLAUDE.md §LGPD: every query filters `organization_id` programmatically
 * (admin client bypasses RLS). PII is NEVER logged — only ids and counts.
 */

import { createAdminClient } from "@/lib/supabase/admin";
import { logger } from "@/lib/logger";

// ---------------------------------------------------------------------------
// Public types
// ---------------------------------------------------------------------------

export interface ContactSnapshot {
  id: string;
  name: string | null;
  display_name: string | null;
  email: string | null;
  phone_number: string | null;
  cpf_present: boolean;
  birthdate: string | null;
  is_blocked: boolean;
  is_anonymized: boolean;
  consent: Record<string, unknown> | null;
  tags: string[];
  source: string | null;
  source_metadata: Record<string, unknown> | null;
  created_at: string;
  last_activity_at: string | null;
}

export interface ConsentRow {
  scope: string;
  granted: boolean;
  granted_at: string | null;
  source?: string | null;
}

export interface ConversationRow {
  id: string;
  status: string;
  channel: string;
  last_inbound_at: string | null;
  last_message_at: string | null;
  is_group: boolean;
  created_at: string;
}

export interface MessageRow {
  id: string;
  conversation_id: string;
  direction: string;
  type: string;
  status: string;
  body: string | null;
  has_media: boolean;
  sent_at: string | null;
  created_at: string;
}

export interface LeadRow {
  id: string;
  pipeline_id: string;
  stage_id: string;
  title: string | null;
  status: string;
  value_cents: number | null;
  currency: string | null;
  created_at: string;
}

export interface OrderRow {
  id: string;
  external_id: string | null;
  external_provider: string | null;
  status: string;
  total_cents: number | null;
  currency: string | null;
  ordered_at: string | null;
}

export interface ActivityRow {
  id: string;
  lead_id: string | null;
  type: string;
  source_module: string | null;
  performed_at: string;
}

/**
 * Compromisso da agenda do titular.
 *
 * As colunas são as MESMAS que a migration 0184 redige ao anonimizar — e não é
 * coincidência: o que se apaga a pedido do titular é exatamente o que se
 * entrega a pedido dele. `starts_at`/`ends_at`/`status` a 0184 PRESERVA (é
 * registro de operação da clínica), e ainda assim entram aqui: o Art. 18 II é
 * sobre o que a organização sabe A RESPEITO DELE, e "houve consulta em tal dia"
 * é a informação mais legível que este export carrega.
 */
export interface AppointmentRow {
  id: string;
  title: string | null;
  description: string | null;
  notes: string | null;
  location_details: string | null;
  cancellation_reason: string | null;
  starts_at: string;
  ends_at: string;
  time_zone: string;
  status: string;
}

/**
 * Captação por webhook — de onde a pessoa veio.
 *
 * ⚠️ ESTA NÃO É DA ENTREGA DO CALENDÁRIO. Ela apareceu porque o gate novo
 * (`tests/unit/lgpd-exporta-o-que-redige.test.ts`) DERIVA a lista das duas
 * pontas em vez de escrevê-la: a mesma classe de defeito tinha duas instâncias,
 * e a segunda ninguém sabia que existia. Uma allowlist fixa teria fechado só a
 * que eu já conhecia.
 *
 * As colunas são exatamente as que `fn_redigir_captacoes_do_contato_anonimizado`
 * zera — inclusive `remote_ip` e `user_agent`, que a LGPD trata como dado
 * pessoal e que a organização guarda a respeito do titular.
 */
export interface CaptureRow {
  id: string;
  source_name: string | null;
  outcome: string;
  captured_name: string | null;
  captured_phone: string | null;
  captured_email: string | null;
  fields: unknown;
  utm: unknown;
  remote_ip: string | null;
  user_agent: string | null;
  received_at: string;
}

export interface AuditRow {
  id: string;
  action: string;
  resource_type: string | null;
  resource_id: string | null;
  created_at: string;
}

/**
 * Prospecto descoberto/business prospect vinculado ao titular (0220).
 *
 * Mesma doutrina do bloco de captação: as colunas para cá são as que a 0238
 * REDIGE ao anonimizar (nome, telefone, e-mail, endereço, URLs) MAIS o que ela
 * PRESERVA e que a organização sabe a respeito dele — categoria, cidade,
 * proveedor/external_id (identidade da fonte) e o estado comercial do contato
 * que o titular reputa seu. `provider`/`external_id` não são PII do titular,
 * mas entram por completude de registro: dizer "este fornecedor foi descoberto
 * por ali" é informação sobre a relação.
 */
export interface BusinessProspectRow {
  id: string;
  nome: string | null;
  categoria: string | null;
  telefone: string | null;
  email: string | null;
  website: string | null;
  endereco: string | null;
  cidade: string | null;
  estado: string | null;
  pais: string | null;
  status_comercial: string;
  score: number;
  provider: string;
  external_id: string | null;
  discovered_at: string;
}

/**
 * Nota de entrada (NF-e de fornecedor contra o CNPJ da instalação) em que o
 * titular é a contraparte (0236).
 *
 * A 0238 redige o snapshot do FORNECEDOR (emitente_cnpj → sentinela,
 * emitente_nome, emitente_ie, cobrança) quando o contato é anonimizado. O
 * export entrega o registro de operação PRESERVADO: chave fiscal, número,
 * série, emissão e valor — "houve uma nota X de Y" é a informação do titular.
 * PII de fora: `emitente_cnpj` NÃO entra aqui depois de anonimizado valer
 * sentinêla; o que exportamos é a operação, não a contraparte.
 */
export interface FiscalEntradaRow {
  id: string;
  chave: string;
  numero: number | null;
  serie: string | null;
  dh_emi: string | null;
  valor_total_cents: number;
  status: string;
  manifestacao: string | null;
  created_at: string;
}

/**
 * Conta a pagar vinculada ao titular como fornecedor (0236).
 *
 * A 0238 redige o snapshot `fornecedor_nome`/`fornecedor_cnpj`/`observacoes`.
 * O export entrega o registro financeiro PRESERVADO: parcela, vencimento e
 * valores — o financeiro é registro de operação, e o titular vê o que se sabe
 * a respeito da relação. PII de fora: o CNPJ do fornecedor anonimizado.
 */
export interface FinancialPagavelRow {
  id: string;
  parcela_n: number;
  total_parcelas: number;
  valor_original_cents: number;
  vencimento: string;
  status: string;
  forma_pagamento: string | null;
  created_at: string;
}

/**
 * Proposta de preenchimento de campo formulada por IA sobre o titular.
 *
 * A redação B-2 (0392) alcança esta tabela (quando a 0123 ainda não apagou a
 * proposta) e o Art. 18 II entrega o que se sabe: valor proposto, trecho de
 * origem, status e decisão.
 */
export interface ContactFieldProposalRow {
  id: string;
  campo: string;
  valor_proposto: string;
  valor_anterior: string | null;
  trecho: string | null;
  status: string;
  proposed_at: string;
  decided_at: string | null;
  motivo_recusa: string | null;
}

/**
 * Checkpoint de memória de lead (resumo rolante, objeções, compromissos).
 * A redação B-2 zera os textos; o export entrega o que restou do registro
 * mais os campos operacionais preservados (seq, created_at).
 */
export interface LeadCheckpointRow {
  id: string;
  seq: number;
  rolling_summary: string;
  commitments: unknown;
  objections: unknown;
  next_action: string | null;
  declaracao: unknown;
  foco_produto: unknown;
  created_at: string;
}

/**
 * Nota gerada sobre o lead. A redação B-2 limpa `headline`/`body` e zera o
 * `embedding`; o export entrega o texto (ou o marcador de anonimizado).
 */
export interface LeadNoteRow {
  id: string;
  headline: string;
  body: string;
  created_at: string;
  updated_at: string;
}

/**
 * Pedido de aprovação humana de passo crítico de agente (B-7, 0393).
 *
 * O export entrega o registro de operação: qual tool foi pedida, status,
 * datas e o resultado da decisão. `args` guarda os argumentos originais
 * enquanto pendente, mas é zerado pelo fluxo (decisão/expiração/LGPD B-2);
 * `args_hash` é controle interno e não vai para o titular.
 */
export interface AgentStepApprovalRow {
  id: string;
  run_id: string | null;
  job_id: string | null;
  conversation_id: string | null;
  tool_name: string;
  args: unknown;
  status: string;
  requested_at: string;
  expires_at: string;
  decided_at: string | null;
  decision_request_id: string | null;
  executed_at: string | null;
  error_message: string | null;
}

export interface ExportPayload {
  request_id: string;
  organization_id: string;
  /**
   * Razão social do CONTROLADOR (`organizations.legal_name`, `NOT NULL` em
   * `supabase/baseline.sql:1749`). É o que o rodapé do relatório imprime — e é
   * de propósito que NÃO é a marca: ver `lib/lgpd/pdf-renderer.tsx`.
   */
  organization_legal_name: string;
  /** Nome fantasia. Não vai para o rodapé; existe para o JSON do export. */
  organization_display_name: string;
  /** Encarregado da organização. `null` cai em `env.LGPD_DPO_EMAIL`. */
  dpo_email: string | null;
  generated_at: string;
  no_local_footprint: boolean;
  contact: ContactSnapshot | null;
  consents: ConsentRow[];
  conversations: ConversationRow[];
  messages_count_total: number;
  messages_recent: MessageRow[];
  leads: LeadRow[];
  orders: OrderRow[];
  activities: ActivityRow[];
  appointments: AppointmentRow[];
  webhook_captures: CaptureRow[];
  business_prospects: BusinessProspectRow[];
  fiscal_entradas: FiscalEntradaRow[];
  financial_pagaveis: FinancialPagavelRow[];
  contact_field_proposals: ContactFieldProposalRow[];
  lead_checkpoints: LeadCheckpointRow[];
  lead_notes: LeadNoteRow[];
  agent_step_approvals: AgentStepApprovalRow[];
  audit_log_extract: AuditRow[];
}

// ---------------------------------------------------------------------------
// collectExportData
// ---------------------------------------------------------------------------

interface CollectArgs {
  organizationId: string;
  requestId: string;
  contactId: string | null;
  externalCustomerId: string | null;
}

const RECENT_MESSAGES_LIMIT = 100;
const AUDIT_LIMIT = 200;

/** A identidade JURÍDICA da organização — quem responde pelos dados. */
interface Controlador {
  legal_name: string;
  display_name: string;
  dpo_email: string | null;
}

/**
 * Lê o controlador. NUNCA lança e nunca inventa: se a leitura falhar, os campos
 * saem vazios e o rodapé mostra o traço de campo ausente. Abortar o export
 * seria trocar um rodapé feio por um SLA legal de D+7 estourado; preencher com
 * o nome do produto seria escrever a entidade errada num documento jurídico.
 */
async function lerControlador(
  admin: ReturnType<typeof createAdminClient>,
  organizationId: string,
  requestId: string,
): Promise<Controlador> {
  const vazio: Controlador = { legal_name: "", display_name: "", dpo_email: null };
  const { data, error } = await admin
    .from("organizations")
    .select("legal_name, display_name, dpo_email")
    .eq("id", organizationId)
    .maybeSingle();
  if (error || !data) {
    logger.warn("[lgpd-export-worker] organization load failed", {
      request_id: requestId,
      error: error?.message ?? "not_found",
    });
    return vazio;
  }
  return {
    legal_name: data.legal_name ?? "",
    display_name: data.display_name ?? "",
    dpo_email: data.dpo_email ?? null,
  };
}

export async function collectExportData(args: CollectArgs): Promise<ExportPayload> {
  const admin = createAdminClient();
  const { organizationId, requestId, externalCustomerId } = args;
  // ANTES do primeiro `return`: o caminho "nenhum dado localizado" também gera
  // um relatório entregue ao titular, e ele precisa nomear o controlador igual.
  const controlador = await lerControlador(admin, organizationId, requestId);
  let contactId = args.contactId;

  // Resolve contact_id when only external customer id is provided.
  if (!contactId && externalCustomerId) {
    const { data, error } = await admin
      .from("contacts")
      .select("id")
      .eq("organization_id", organizationId)
      .eq("source", "nuvemshop")
      .eq("source_metadata->>nuvemshop_customer_id", externalCustomerId)
      .maybeSingle();
    if (error) {
      logger.warn("[lgpd-export-worker] resolve-by-external failed", {
        request_id: requestId,
        error: error.message,
      });
    }
    if (data) contactId = data.id;
  }

  // No contact AND no external customer -> empty footprint.
  if (!contactId && !externalCustomerId) {
    return emptyPayload(requestId, organizationId, controlador);
  }

  // Contact snapshot (PII intentionally retained — this report is the data
  // owner's right of access; only logs/metadata stay sanitized).
  let contact: ContactSnapshot | null = null;
  if (contactId) {
    const { data, error } = await admin
      .from("contacts")
      .select(
        "id, name, display_name, email, phone_number, cpf_encrypted, birthdate, is_blocked, is_anonymized, consent, tags, source, source_metadata, created_at, last_activity_at",
      )
      .eq("organization_id", organizationId)
      .eq("id", contactId)
      .maybeSingle();
    if (error) {
      logger.warn("[lgpd-export-worker] contact load failed", {
        request_id: requestId,
        error: error.message,
      });
    }
    if (data) {
      contact = {
        id: data.id,
        name: data.name ?? null,
        display_name: data.display_name ?? null,
        email: data.email ?? null,
        phone_number: data.phone_number ?? null,
        cpf_present: Boolean(data.cpf_encrypted),
        birthdate: data.birthdate ?? null,
        is_blocked: Boolean(data.is_blocked),
        is_anonymized: Boolean(data.is_anonymized),
        consent: (data.consent as Record<string, unknown> | null) ?? null,
        tags: Array.isArray(data.tags) ? (data.tags as string[]) : [],
        source: data.source ?? null,
        source_metadata: (data.source_metadata as Record<string, unknown> | null) ?? null,
        created_at: data.created_at,
        last_activity_at: data.last_activity_at ?? null,
      };
    }
  }

  // No `consents` table in current schema; legal basis is in contacts.consent JSONB.
  const consents: ConsentRow[] = [];
  if (contact?.consent && typeof contact.consent === "object") {
    for (const [scope, value] of Object.entries(contact.consent)) {
      if (value && typeof value === "object") {
        const v = value as Record<string, unknown>;
        consents.push({
          scope,
          granted: Boolean(v.granted),
          granted_at: typeof v.granted_at === "string" ? v.granted_at : null,
          source: typeof v.source === "string" ? v.source : null,
        });
      } else {
        consents.push({
          scope,
          granted: Boolean(value),
          granted_at: null,
        });
      }
    }
  }

  // Conversations.
  let conversations: ConversationRow[] = [];
  if (contactId) {
    const { data, error } = await admin
      .from("conversations")
      .select("id, status, channel, last_inbound_at, last_message_at, is_group, created_at")
      .eq("organization_id", organizationId)
      .eq("contact_id", contactId)
      .order("last_message_at", { ascending: false, nullsFirst: false })
      .limit(500);
    if (error) {
      logger.warn("[lgpd-export-worker] conversations load failed", {
        request_id: requestId,
        error: error.message,
      });
    } else if (data) {
      conversations = data.map((c) => ({
        id: c.id,
        status: c.status,
        channel: c.channel,
        last_inbound_at: c.last_inbound_at,
        last_message_at: c.last_message_at,
        is_group: Boolean(c.is_group),
        created_at: c.created_at,
      }));
    }
  }

  // Messages — count total + sample recent.
  let messages_count_total = 0;
  let messages_recent: MessageRow[] = [];
  if (contactId) {
    const { count, error: countErr } = await admin
      .from("messages")
      .select("id", { count: "exact", head: true })
      .eq("organization_id", organizationId)
      .eq("contact_id", contactId);
    if (countErr) {
      logger.warn("[lgpd-export-worker] messages count failed", {
        request_id: requestId,
        error: countErr.message,
      });
    } else {
      messages_count_total = count ?? 0;
    }

    const { data, error } = await admin
      .from("messages")
      .select(
        "id, conversation_id, direction, type, status, body, media_url, sent_at, created_at",
      )
      .eq("organization_id", organizationId)
      .eq("contact_id", contactId)
      .order("created_at", { ascending: false })
      .limit(RECENT_MESSAGES_LIMIT);
    if (error) {
      logger.warn("[lgpd-export-worker] messages recent load failed", {
        request_id: requestId,
        error: error.message,
      });
    } else if (data) {
      messages_recent = data.map((m) => ({
        id: m.id,
        conversation_id: m.conversation_id,
        direction: m.direction,
        type: m.type,
        status: m.status,
        body: m.body,
        has_media: Boolean(m.media_url),
        sent_at: m.sent_at,
        created_at: m.created_at,
      }));
    }
  }

  // Leads (direct contact_id FK on crm_leads).
  let leads: LeadRow[] = [];
  if (contactId) {
    const { data, error } = await admin
      .from("crm_leads")
      .select(
        "id, pipeline_id, stage_id, title, status, value_cents, currency, created_at",
      )
      .eq("organization_id", organizationId)
      .eq("contact_id", contactId)
      .order("created_at", { ascending: false })
      .limit(200);
    if (error) {
      logger.warn("[lgpd-export-worker] leads load failed", {
        request_id: requestId,
        error: error.message,
      });
    } else if (data) {
      leads = data;
    }
  }

  // Orders (contact_id when available, otherwise external_customer_id).
  let orders: OrderRow[] = [];
  {
    let q = admin
      .from("orders")
      .select(
        "id, external_id, external_provider, status, total_cents, currency, ordered_at, contact_id, customer_external_id",
      )
      .eq("organization_id", organizationId)
      .order("ordered_at", { ascending: false, nullsFirst: false })
      .limit(500);
    if (contactId) {
      q = q.eq("contact_id", contactId);
    } else if (externalCustomerId) {
      q = q.eq("customer_external_id", externalCustomerId);
    }
    const { data, error } = await q;
    if (error) {
      logger.warn("[lgpd-export-worker] orders load failed", {
        request_id: requestId,
        error: error.message,
      });
    } else if (data) {
      orders = data.map((o) => ({
        id: o.id,
        external_id: o.external_id,
        external_provider: o.external_provider,
        status: o.status,
        total_cents: o.total_cents,
        currency: o.currency,
        ordered_at: o.ordered_at,
      }));
    }
  }

  // Activities — direct contact_id on crm_lead_activities.
  let activities: ActivityRow[] = [];
  if (contactId) {
    const { data, error } = await admin
      .from("crm_lead_activities")
      .select("id, lead_id, type, source_module, performed_at")
      .eq("organization_id", organizationId)
      .eq("contact_id", contactId)
      .order("performed_at", { ascending: false })
      .limit(500);
    if (error) {
      logger.warn("[lgpd-export-worker] activities load failed", {
        request_id: requestId,
        error: error.message,
      });
    } else if (data) {
      activities = data;
    }
  }

  // Agenda — contact_id direto em calendar_appointments.
  //
  // ⚠️ ESTA METADE FALTAVA, e a outra tinha gate. A migration 0184 declarou esta
  // tabela dado pessoal e ligou o trigger de REDAÇÃO; esta branch escreveu
  // `tests/invariants/agenda-lgpd-alcanca.test.ts` com quatro casos para provar
  // a redação — e ninguém acrescentou a agenda ao EXPORT. O titular exercia o
  // Art. 18 II e recebia um relatório que não mencionava nenhuma consulta que
  // ele marcou. Neste repo, redigir e exportar sempre andaram juntos.
  let appointments: AppointmentRow[] = [];
  if (contactId) {
    const { data, error } = await admin
      .from("calendar_appointments")
      .select(
        "id, title, description, notes, location_details, cancellation_reason, starts_at, ends_at, time_zone, status",
      )
      .eq("organization_id", organizationId)
      .eq("contact_id", contactId)
      .order("starts_at", { ascending: false })
      .limit(500);
    if (error) {
      logger.warn("[lgpd-export-worker] appointments load failed", {
        request_id: requestId,
        error: error.message,
      });
    } else if (data) {
      appointments = data;
    }
  }

  // Captação por webhook — a MESMA classe do bloco acima, achada pelo gate.
  let webhook_captures: CaptureRow[] = [];
  if (contactId) {
    const { data, error } = await admin
      .from("webhook_lead_captures")
      .select(
        "id, source_name, outcome, captured_name, captured_phone, captured_email, fields, utm, remote_ip, user_agent, received_at",
      )
      .eq("organization_id", organizationId)
      .eq("contact_id", contactId)
      .order("received_at", { ascending: false })
      .limit(500);
    if (error) {
      logger.warn("[lgpd-export-worker] webhook captures load failed", {
        request_id: requestId,
        error: error.message,
      });
    } else if (data) {
      webhook_captures = data;
    }
  }

  // Prospectos de business discovery (0220) vinculados ao titular.
  let business_prospects: BusinessProspectRow[] = [];
  if (contactId) {
    const { data, error } = await admin
      .from("business_prospects")
      .select(
        "id, nome, categoria, telefone, email, website, endereco, cidade, estado, pais, status_comercial, score, provider, external_id, discovered_at",
      )
      .eq("organization_id", organizationId)
      .eq("contact_id", contactId)
      .order("discovered_at", { ascending: false })
      .limit(200);
    if (error) {
      logger.warn("[lgpd-export-worker] business prospects load failed", {
        request_id: requestId,
        error: error.message,
      });
    } else if (data) {
      business_prospects = data.map((p) => ({
        id: p.id,
        nome: p.nome ?? null,
        categoria: p.categoria ?? null,
        telefone: p.telefone ?? null,
        email: p.email ?? null,
        website: p.website ?? null,
        endereco: p.endereco ?? null,
        cidade: p.cidade ?? null,
        estado: p.estado ?? null,
        pais: p.pais ?? null,
        status_comercial: p.status_comercial,
        score: p.score,
        provider: p.provider,
        external_id: p.external_id ?? null,
        discovered_at: p.discovered_at,
      }));
    }
  }

  // Notas de entrada (0236) em que o titular é a contraparte (fornecedor).
  let fiscal_entradas: FiscalEntradaRow[] = [];
  if (contactId) {
    const { data, error } = await admin
      .from("fiscal_entradas")
      .select(
        "id, chave, numero, serie, dh_emi, valor_total_cents, status, manifestacao, created_at",
      )
      .eq("organization_id", organizationId)
      .eq("contact_id", contactId)
      .order("created_at", { ascending: false })
      .limit(200);
    if (error) {
      logger.warn("[lgpd-export-worker] fiscal entradas load failed", {
        request_id: requestId,
        error: error.message,
      });
    } else if (data) {
      fiscal_entradas = data.map((e) => ({
        id: e.id,
        chave: e.chave,
        numero: e.numero ?? null,
        serie: e.serie ?? null,
        dh_emi: e.dh_emi ?? null,
        valor_total_cents: e.valor_total_cents,
        status: e.status,
        manifestacao: e.manifestacao ?? null,
        created_at: e.created_at,
      }));
    }
  }

  // Contas a pagar (0236) vinculadas ao titular como fornecedor.
  let financial_pagaveis: FinancialPagavelRow[] = [];
  if (contactId) {
    const { data, error } = await admin
      .from("financial_pagaveis")
      .select(
        "id, parcela_n, total_parcelas, valor_original_cents, vencimento, status, forma_pagamento, created_at",
      )
      .eq("organization_id", organizationId)
      .eq("contact_id", contactId)
      .order("vencimento", { ascending: false })
      .limit(200);
    if (error) {
      logger.warn("[lgpd-export-worker] financial pagaveis load failed", {
        request_id: requestId,
        error: error.message,
      });
    } else if (data) {
      financial_pagaveis = data.map((p) => ({
        id: p.id,
        parcela_n: p.parcela_n,
        total_parcelas: p.total_parcelas,
        valor_original_cents: p.valor_original_cents,
        vencimento: p.vencimento,
        status: p.status,
        forma_pagamento: p.forma_pagamento ?? null,
        created_at: p.created_at,
      }));
    }
  }

  // Derivados de IA do contato (B-2, 0392) — o mesmo conjunto que a redação
  // LGPD alcança. O gate `lgpd-exporta-o-que-redige` exige que o export visite
  // toda tabela redigida (Art. 18 II).
  let contact_field_proposals: ContactFieldProposalRow[] = [];
  if (contactId) {
    const { data, error } = await admin
      .from("contact_field_proposals")
      .select(
        "id, campo, valor_proposto, valor_anterior, trecho, status, proposed_at, decided_at, motivo_recusa",
      )
      .eq("organization_id", organizationId)
      .eq("contact_id", contactId)
      .order("proposed_at", { ascending: false })
      .limit(500);
    if (error) {
      logger.warn("[lgpd-export-worker] contact field proposals load failed", {
        request_id: requestId,
        error: error.message,
      });
    } else if (data) {
      contact_field_proposals = data.map((p) => ({
        id: p.id,
        campo: p.campo,
        valor_proposto: p.valor_proposto,
        valor_anterior: p.valor_anterior ?? null,
        trecho: p.trecho ?? null,
        status: p.status,
        proposed_at: p.proposed_at,
        decided_at: p.decided_at ?? null,
        motivo_recusa: p.motivo_recusa ?? null,
      }));
    }
  }

  let lead_checkpoints: LeadCheckpointRow[] = [];
  if (contactId) {
    const { data, error } = await admin
      .from("lead_checkpoints")
      .select(
        "id, seq, rolling_summary, commitments, objections, next_action, declaracao, foco_produto, created_at",
      )
      .eq("organization_id", organizationId)
      .eq("contact_id", contactId)
      .order("created_at", { ascending: false })
      .limit(500);
    if (error) {
      logger.warn("[lgpd-export-worker] lead checkpoints load failed", {
        request_id: requestId,
        error: error.message,
      });
    } else if (data) {
      lead_checkpoints = data.map((c) => ({
        id: c.id,
        seq: c.seq,
        rolling_summary: c.rolling_summary,
        commitments: c.commitments,
        objections: c.objections,
        next_action: c.next_action ?? null,
        declaracao: c.declaracao ?? null,
        foco_produto: c.foco_produto ?? null,
        created_at: c.created_at,
      }));
    }
  }

  let lead_notes: LeadNoteRow[] = [];
  if (contactId) {
    const { data, error } = await admin
      .from("lead_notes")
      .select("id, headline, body, created_at, updated_at")
      .eq("organization_id", organizationId)
      .eq("contact_id", contactId)
      .order("created_at", { ascending: false })
      .limit(500);
    if (error) {
      logger.warn("[lgpd-export-worker] lead notes load failed", {
        request_id: requestId,
        error: error.message,
      });
    } else if (data) {
      lead_notes = data.map((n) => ({
        id: n.id,
        headline: n.headline,
        body: n.body,
        created_at: n.created_at,
        updated_at: n.updated_at,
      }));
    }
  }

  // Aprovações de passos críticos de agente ligadas ao contato (B-7, 0393).
  // O gate `lgpd-exporta-o-que-redige` exige visita a toda tabela que a
  // redação LGPD alcança (Art. 18 II).
  let agent_step_approvals: AgentStepApprovalRow[] = [];
  if (contactId) {
    const { data, error } = await admin
      .from("agent_step_approvals")
      .select(
        "id, run_id, job_id, conversation_id, tool_name, args, status, requested_at, expires_at, decided_at, decision_request_id, executed_at, error_message",
      )
      .eq("organization_id", organizationId)
      .eq("contact_id", contactId)
      .order("requested_at", { ascending: false })
      .limit(500);
    if (error) {
      logger.warn("[lgpd-export-worker] agent step approvals load failed", {
        request_id: requestId,
        error: error.message,
      });
    } else if (data) {
      agent_step_approvals = data.map((a) => ({
        id: a.id,
        run_id: a.run_id ?? null,
        job_id: a.job_id ?? null,
        conversation_id: a.conversation_id ?? null,
        tool_name: a.tool_name,
        args: a.args,
        status: a.status,
        requested_at: a.requested_at,
        expires_at: a.expires_at,
        decided_at: a.decided_at ?? null,
        decision_request_id: a.decision_request_id ?? null,
        executed_at: a.executed_at ?? null,
        error_message: a.error_message ?? null,
      }));
    }
  }

  // Audit log extract (best-effort: rows where metadata.contact_id matches).
  let audit_log_extract: AuditRow[] = [];
  if (contactId) {
    const { data, error } = await admin
      .from("api_audit_log")
      .select("id, action, resource_type, resource_id, created_at, metadata")
      .eq("organization_id", organizationId)
      .or(`resource_id.eq.${contactId},metadata->>contact_id.eq.${contactId}`)
      .order("created_at", { ascending: false })
      .limit(AUDIT_LIMIT);
    if (error) {
      logger.warn("[lgpd-export-worker] audit load failed", {
        request_id: requestId,
        error: error.message,
      });
    } else if (data) {
      audit_log_extract = data.map((a) => ({
        id: a.id,
        action: a.action,
        resource_type: a.resource_type,
        resource_id: a.resource_id,
        created_at: a.created_at,
      }));
    }
  }

  return {
    request_id: requestId,
    organization_id: organizationId,
    organization_legal_name: controlador.legal_name,
    organization_display_name: controlador.display_name,
    dpo_email: controlador.dpo_email,
    generated_at: new Date().toISOString(),
    no_local_footprint: !contact && conversations.length === 0 && orders.length === 0,
    contact,
    consents,
    conversations,
    messages_count_total,
    messages_recent,
    leads,
    orders,
    activities,
    appointments,
    webhook_captures,
    business_prospects,
    fiscal_entradas,
    financial_pagaveis,
    contact_field_proposals,
    lead_checkpoints,
    lead_notes,
    agent_step_approvals,
    audit_log_extract,
  };
}

function emptyPayload(
  requestId: string,
  organizationId: string,
  controlador: Controlador,
): ExportPayload {
  return {
    request_id: requestId,
    organization_id: organizationId,
    organization_legal_name: controlador.legal_name,
    organization_display_name: controlador.display_name,
    dpo_email: controlador.dpo_email,
    generated_at: new Date().toISOString(),
    no_local_footprint: true,
    contact: null,
    consents: [],
    conversations: [],
    messages_count_total: 0,
    messages_recent: [],
    leads: [],
    orders: [],
    activities: [],
    appointments: [],
    webhook_captures: [],
    business_prospects: [],
    fiscal_entradas: [],
    financial_pagaveis: [],
    contact_field_proposals: [],
    lead_checkpoints: [],
    lead_notes: [],
    agent_step_approvals: [],
    audit_log_extract: [],
  };
}
