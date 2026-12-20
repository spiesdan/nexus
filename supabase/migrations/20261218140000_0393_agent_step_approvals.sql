-- ============================================================================
-- 0393 — B-7: fila de aprovação por passo para capability `critico`
--
-- Capability `risco: "critico"` executada por agente/Operador não roda mais
-- direto: nasce um item `pending` em `agent_step_approvals`, o humano manager+
-- decide cada passo individualmente e só o `approve` executa o handler uma vez,
-- no servidor, com os args originais revalidados no Zod do catálogo.
--
-- `args` guarda os argumentos ORIGINAIS (podem conter PII: telefone, nome,
-- mensagem) porque são necessários para executar o passo aprovado. Por isso:
--   - a tabela NÃO tem policy de SELECT/INSERT/UPDATE/DELETE para authenticated
--     ou anon; grants de anon/authenticated são revogados; leitura e escrita
--     passam só pela API com service role filtrando organization_id e
--     requireRole("manager");
--   - `args` é apagado (`{}`) em toda decisão (reject/expire) e após execução
--     (approved -> executed/failed);
--   - a anonimização LGPD do contato (B-2) zera `args` e expira pendentes
--     ligados ao contato (contact_id/conversation_id/run_id/job_id e, por
--     fallback, args.contact_id/args.conversation_id).
--
-- Retenção (P-1): pendente expira em 24h; linha resumida (args já apagados)
-- fica 30 dias e é podada pelo cron data-retention. A decisão em si permanece
-- em `api_audit_log` pela política de auditoria.
--
-- A função do trigger LGPD é redefinida aqui (create or replace) para incluir
-- `agent_step_approvals` — a 0392 (B-2) ainda não conhecia a tabela.
-- A cascata RPC `fn_lgpd_cascade_redact_contact` também é redefinida com o mesmo
-- passo (F4: `agent_step_approvals` tem FK para contacts e coluna pessoal).
--
-- Aditiva e idempotente. Sem alterar regra de negócio das tools.
-- ============================================================================

create table if not exists public.agent_step_approvals (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  agent_id uuid references public.ai_agents (id) on delete set null,
  run_id uuid,
  job_id uuid references public.job_queue (id) on delete set null,
  contact_id uuid references public.contacts (id) on delete set null,
  conversation_id uuid references public.conversations (id) on delete set null,
  tool_name text not null,
  -- Argumentos ORIGINAIS do passo: podem ter PII. Nunca vão para log/audit
  -- (lá vai a versão redigida); são zerados na decisão/expiração/anonimização.
  args jsonb not null default '{}'::jsonb,
  args_hash text not null,
  status text not null default 'pending',
  requested_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '24 hours'),
  decided_at timestamptz,
  decided_by_user_id uuid references auth.users (id) on delete set null,
  decision_request_id uuid,
  executed_at timestamptz,
  executed_by_user_id uuid references auth.users (id) on delete set null,
  error_message text,

  constraint agent_step_approvals_status_check
    check (status in ('pending', 'approved', 'rejected', 'expired', 'executed', 'failed')),
  constraint agent_step_approvals_tool_name_check
    check (length(tool_name) > 0),
  constraint agent_step_approvals_args_object
    check (jsonb_typeof(args) = 'object'),
  constraint agent_step_approvals_args_hash_check
    check (length(args_hash) > 0)
);

create index if not exists idx_agent_step_approvals_org_status_expira
  on public.agent_step_approvals (organization_id, status, expires_at);

create index if not exists idx_agent_step_approvals_org_run
  on public.agent_step_approvals (organization_id, run_id, tool_name);

-- Dedup de pedido pendente por (org, run/job reais, conversa/contato, tool,
-- hash) enquanto pending. F2: dois runs/conversas diferentes com os mesmos
-- args são DOIS itens (não podem colapsar no primeiro). Um retry depois de
-- expirado/rejeitado cria novo item (o índice não o alcança).
create unique index if not exists uq_agent_step_approvals_pendente
  on public.agent_step_approvals (
    organization_id,
    coalesce(run_id, '00000000-0000-0000-0000-000000000000'::uuid),
    coalesce(job_id, '00000000-0000-0000-0000-000000000000'::uuid),
    coalesce(conversation_id, '00000000-0000-0000-0000-000000000000'::uuid),
    coalesce(contact_id, '00000000-0000-0000-0000-000000000000'::uuid),
    tool_name,
    args_hash
  )
  where status = 'pending';

alter table public.agent_step_approvals enable row level security;

-- NENHUMA policy para authenticated/anon: por desenho, a tabela não é lida nem
-- escrita via PostgREST com sessão do usuário. Leitura/escrita só pelo servidor
-- (service role) com filtro explícito de organization_id e requireRole manager.
revoke all on table public.agent_step_approvals from public;
revoke all on table public.agent_step_approvals from anon;
revoke all on table public.agent_step_approvals from authenticated;
grant select, insert, update, delete on table public.agent_step_approvals to service_role;

comment on table public.agent_step_approvals is
  'B-7 (migration 0393): fila de aprovação por passo para capabilities criticas do catalogo MCP. args originais só existem até a decisão/execução/anonimização; leitura/escrita só service role (sem policy para authenticated/anon).';
comment on column public.agent_step_approvals.args is
  'Argumentos originais do passo (podem conter PII). Nunca expor em log/audit/resposta; apagados para {} em reject/expire/execução/anonimização LGPD.';
comment on column public.agent_step_approvals.args_hash is
  'SHA-256 hex do payload canonico de args; amarra a aprovação aos argumentos originais. Nunca expor em resposta.';
comment on column public.agent_step_approvals.status is
  'pending -> approved -> executed|failed; pending -> rejected|expired. Item expirado não executa.';
comment on column public.agent_step_approvals.expires_at is
  'Prazo do pendente (24h por padrão no servidor). Após isso não executa nem é decidido.';
comment on column public.agent_step_approvals.error_message is
  'Erro sanitizado (sem PII/conteúdo) quando a execução aprovada falha.';

create or replace function public.fn_redigir_derivados_ia_do_contato_anonimizado()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  update public.messages m
     set media_derived_text = null
   where m.organization_id = new.organization_id
     and m.conversation_id in (
       select c.id
         from public.conversations c
        where c.organization_id = new.organization_id
          and c.contact_id = new.id
     );

  update public.lead_checkpoints
     set rolling_summary = '',
         commitments = '[]'::jsonb,
         objections = '[]'::jsonb,
         next_action = null,
         declaracao = null
   where organization_id = new.organization_id
     and contact_id = new.id;

  update public.lead_notes
     set headline = '[nota anonimizada]',
         body = '[nota anonimizada]',
         embedding = null,
         updated_at = now()
   where organization_id = new.organization_id
     and contact_id = new.id;

  update public.contact_field_proposals
     set valor_proposto = '[anonimizado]',
         valor_anterior = null,
         trecho = null,
         motivo_recusa = null,
         updated_at = now(),
         status = case when status = 'pending' then 'expired' else status end,
         decided_at = case when status = 'pending' then now() else decided_at end
   where organization_id = new.organization_id
     and contact_id = new.id;

  update public.flywheel_judge_verdicts v
     set provenance = '{}'::jsonb
   where v.organization_id = new.organization_id
     and (
       v.provenance->>'contact_id' = new.id::text
       or v.trace_id in (
         select jq.id::text
           from public.job_queue jq
          where jq.organization_id = new.organization_id
            and jq.contact_id = new.id
       )
     );

  update public.flywheel_distiller_proposals p
     set content = '[conteudo anonimizado]',
         evidence = '{}'::jsonb,
         target = '[anonimizado]'
   where p.organization_id = new.organization_id
     and jsonb_typeof(p.evidence->'trace_ids') = 'array'
     and exists (
       select 1
         from public.job_queue jq
        where jq.organization_id = new.organization_id
          and jq.contact_id = new.id
          and exists (
            select 1
              from jsonb_array_elements_text(p.evidence->'trace_ids') as tid
             where tid = jq.id::text
          )
     );

  -- B-7: argumentos originais nunca ficam legíveis após anonimizar o contato
  -- ligado ao passo; pendente vira expired com decided_at (CHECK de estados).
  update public.agent_step_approvals a
     set args = '{}'::jsonb,
         status = case when a.status = 'pending' then 'expired' else a.status end,
         decided_at = case when a.status = 'pending' then now() else a.decided_at end
   where a.organization_id = new.organization_id
     and (
       a.contact_id = new.id
       or a.conversation_id in (
         select c.id
           from public.conversations c
          where c.organization_id = new.organization_id
            and c.contact_id = new.id
       )
       or a.job_id in (
         select jq.id
           from public.job_queue jq
          where jq.organization_id = new.organization_id
            and jq.contact_id = new.id
       )
       or a.run_id in (
         select jq.id
           from public.job_queue jq
          where jq.organization_id = new.organization_id
            and jq.contact_id = new.id
       )
       -- F2: passo criado sem conversa (ex.: operador) ainda pode carregar
       -- contact_id/conversation_id nos args; casa por esses campos também.
       or a.args->>'contact_id' = new.id::text
       or a.args->>'conversation_id' in (
         select c.id::text
           from public.conversations c
          where c.organization_id = new.organization_id
            and c.contact_id = new.id
       )
     );

  return new;
end;
$$;

comment on function public.fn_redigir_derivados_ia_do_contato_anonimizado() is
  'B-2/B-7 (migrations 0392/0393): redige derivados de IA e agent_step_approvals na transicao is_anonymized false->true do contato; preserva registro operacional.';

revoke execute on function public.fn_redigir_derivados_ia_do_contato_anonimizado() from public, anon, authenticated;
grant execute on function public.fn_redigir_derivados_ia_do_contato_anonimizado() to service_role;


-- ---------------------------------------------------------------------------
-- F4 (invariants de governanca): `agent_step_approvals` tem FK para contacts e
-- coluna pessoal (tool_name), entao a CASCATA `fn_lgpd_cascade_redact_contact`
-- tambem precisa alcanca-la (o gate le o corpo da cascata, nao o trigger B-2).
-- Corpo identico ao vigente (0071) + passo 8 (agent_step_approvals); a limpeza
-- via trigger B-2 (fn_redigir_derivados_ia_do_contato_anonimizado) continua.
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION "public"."fn_lgpd_cascade_redact_contact"("p_organization_id" "uuid", "p_contact_id" "uuid", "p_request_id" "uuid") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
declare
  v_already bool;
  v_counts jsonb := '{}'::jsonb;
  v_media_paths text[] := '{}';
  v_anon_label text;
  v_count int;
begin
  select is_anonymized into v_already
    from contacts
    where id = p_contact_id and organization_id = p_organization_id;

  if not found then
    raise exception 'contact not found' using errcode = 'P0002';
  end if;

  if v_already then
    return jsonb_build_object('already_anonymized', true, 'counts', v_counts, 'media_paths', v_media_paths);
  end if;

  v_anon_label := 'Cliente Anonimizado #' || substring(p_contact_id::text from 1 for 8);

  -- Collect media storage paths (we only delete what we own — media_storage_path)
  select coalesce(array_agg(distinct media_storage_path) filter (where media_storage_path is not null), '{}')
    into v_media_paths
    from messages
    where organization_id = p_organization_id
      and conversation_id in (
        select id from conversations
          where contact_id = p_contact_id and organization_id = p_organization_id
      );

  -- 1. contacts (irreversible)
  update contacts set
    name = v_anon_label,
    display_name = v_anon_label,
    email = null,
    -- email_normalized NÃO entra: é GENERATED ALWAYS AS (lower(trim(email)))
    -- e o Postgres recusa escrita nela — a linha acima já a zera por derivação.
    -- Com a atribuição, o cascade INTEIRO abortava e nada era anonimizado.
    phone_number = null,
    cpf_encrypted = null,
    cpf_hash = null,
    birthdate = null,
    is_anonymized = true,
    anonymized_at = now(),
    consent = '{}'::jsonb,
    source_metadata = '{}'::jsonb,
    tags = '{}'::text[],
    updated_at = now()
  where id = p_contact_id and organization_id = p_organization_id;
  get diagnostics v_count = row_count;
  v_counts := v_counts || jsonb_build_object('contacts', v_count);

  -- 2. conversations metadata + preview strip
  update conversations set
    metadata = '{}'::jsonb,
    last_message_preview = null,
    updated_at = now()
  where contact_id = p_contact_id and organization_id = p_organization_id;
  get diagnostics v_count = row_count;
  v_counts := v_counts || jsonb_build_object('conversations', v_count);

  -- 3. messages: redact body + null media + strip metadata (preserve status/timestamps/conversation_id)
  update messages set
    body = '[mensagem anonimizada]',
    media_url = null,
    media_mime = null,
    media_size_bytes = null,
    media_storage_path = null,
    metadata = '{}'::jsonb,
    updated_at = now()
  where organization_id = p_organization_id
    and conversation_id in (
      select id from conversations
        where contact_id = p_contact_id and organization_id = p_organization_id
    );
  get diagnostics v_count = row_count;
  v_counts := v_counts || jsonb_build_object('messages', v_count);

  -- 4. crm_lead_activities — strip payload, metadata E reason (migration 0071).
  --    `reason` é texto livre escrito por LLM sobre a conversa do lead: supor que
  --    nunca conterá um nome é a suposição que falha. `evidence` NÃO é limpa —
  --    guarda só ids, e as linhas apontadas são redigidas por conta própria.
  update crm_lead_activities set
    payload = '{}'::jsonb,
    metadata = '{}'::jsonb,
    reason = null
  where organization_id = p_organization_id
    and (
      contact_id = p_contact_id
      or lead_id in (
        select lead_id from crm_lead_links
          where target_kind = 'contact'
            and target_id = p_contact_id
            and organization_id = p_organization_id
      )
      or lead_id in (
        select id from crm_leads
          where contact_id = p_contact_id and organization_id = p_organization_id
      )
    );
  get diagnostics v_count = row_count;
  v_counts := v_counts || jsonb_build_object('activities', v_count);

  -- 5. crm_leads — strip title/description/custom_fields/source_metadata/tags but PRESERVE pipeline/stage/value
  update crm_leads set
    title = v_anon_label,
    description = null,
    custom_fields = '{}'::jsonb,
    source_metadata = '{}'::jsonb,
    tags = '{}'::text[],
    updated_at = now()
  where organization_id = p_organization_id
    and (
      contact_id = p_contact_id
      or id in (
        select lead_id from crm_lead_links
          where target_kind = 'contact'
            and target_id = p_contact_id
            and organization_id = p_organization_id
      )
    );
  get diagnostics v_count = row_count;
  v_counts := v_counts || jsonb_build_object('leads', v_count);

  -- 6. orders — PRESERVE values + status + timestamps. Strip personal fields from payload jsonb
  --    and replace customer_external_id with null (FK-safe; soft de-link). Keep contact_id null.
  update orders set
    payload = (coalesce(payload, '{}'::jsonb))
      - 'customer'
      - 'customer_name'
      - 'customer_email'
      - 'customer_phone'
      - 'shipping_address'
      - 'billing_address'
      - 'contact_identification',
    customer_external_id = null,
    contact_id = null,
    is_anonymized = true,
    updated_at = now()
  where organization_id = p_organization_id
    and contact_id = p_contact_id;
  get diagnostics v_count = row_count;
  v_counts := v_counts || jsonb_build_object('orders', v_count);

  -- 7. enqueue media for async deletion (idempotent via unique (bucket, object_path))
  if array_length(v_media_paths, 1) > 0 then
    insert into storage_redaction_queue (organization_id, request_id, bucket, object_path)
    select p_organization_id, p_request_id, 'whatsapp-media', path
      from unnest(v_media_paths) as path
      where path is not null and length(path) > 0
    on conflict (bucket, object_path) do nothing;
  end if;

  -- 8. agent_step_approvals (B-7): args originais nunca ficam legiveis apos
  --    anonimizar o contato; pendente vira expired com decided_at. Preserva o
  --    registro operacional (id, tool, status, datas/ids). Fallback por
  --    args.contact_id/args.conversation_id cobre passo sem contato/conversa.
  update public.agent_step_approvals a
     set args = '{}'::jsonb,
         status = case when a.status = 'pending' then 'expired' else a.status end,
         decided_at = case when a.status = 'pending' then now() else a.decided_at end
   where a.organization_id = p_organization_id
     and (
       a.contact_id = p_contact_id
       or a.conversation_id in (
         select c.id
           from public.conversations c
          where c.organization_id = p_organization_id
            and c.contact_id = p_contact_id
       )
       or a.job_id in (
         select jq.id
           from public.job_queue jq
          where jq.organization_id = p_organization_id
            and jq.contact_id = p_contact_id
       )
       or a.run_id in (
         select jq.id
           from public.job_queue jq
          where jq.organization_id = p_organization_id
            and jq.contact_id = p_contact_id
       )
       or a.args->>'contact_id' = p_contact_id::text
       or a.args->>'conversation_id' in (
         select c.id::text
           from public.conversations c
          where c.organization_id = p_organization_id
            and c.contact_id = p_contact_id
       )
     );
  get diagnostics v_count = row_count;
  v_counts := v_counts || jsonb_build_object('agent_step_approvals', v_count);

  -- 9. dense audit row
  insert into api_audit_log (organization_id, action, actor_user_id, resource_type, resource_id, metadata, bypassed_rls)
  values (
    p_organization_id,
    'lgpd.redact_executed',
    null,
    'contact',
    p_contact_id,
    jsonb_build_object(
      'cascaded_to', v_counts,
      'media_queued', coalesce(array_length(v_media_paths, 1), 0),
      'request_id', p_request_id
    ),
    true
  );

  return jsonb_build_object(
    'already_anonymized', false,
    'counts', v_counts,
    'media_paths', v_media_paths
  );
end;
$$;

comment on function public.fn_lgpd_cascade_redact_contact(uuid, uuid, uuid) is
  'Cascata LGPD do contato (0019/0071/0393): redige contatos, conversas, mensagens, leads/atividades, pedidos e, desde a 0393 (B-7), agent_step_approvals (args={}, pending->expired com decided_at).';

revoke execute on function public.fn_lgpd_cascade_redact_contact(uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function public.fn_lgpd_cascade_redact_contact(uuid, uuid, uuid) to service_role;

notify pgrst, 'reload schema';
