-- ============================================================================
-- 0390 — RASCUNHO DE NOTA AVULSA (NF-E DE VENDA AVULSA)
--
-- Rascunho persistido no servidor da organização, acessível de outro
-- navegador/usuário. Tabela PRÓPRIA (não é invoices.status='rascunho'): o
-- rascunho não tem status fiscal, não entra em fila/numeração/relatórios/
-- financeiro e o descarte é DELETE físico (audit preserva).
--
-- `payload` guarda o envelope parcial do formulário avulsa (schema Zod estrito
-- em lib/schemas/fiscal-invoice-drafts.ts). Os CHECKs são técnicos: objeto,
-- <= 256 KiB e version >= 1. `version` é o CAS da API: cada PATCH exige a
-- versão lida e grava version+1; conflito responde 409 sem sobrescrever.
-- ============================================================================

create table if not exists public.fiscal_invoice_drafts (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  payload jsonb not null default '{}'::jsonb,
  created_by uuid not null references auth.users (id),
  updated_by uuid references auth.users (id),
  version integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  constraint fiscal_invoice_drafts_payload_object
    check (jsonb_typeof(payload) = 'object'),
  constraint fiscal_invoice_drafts_payload_tamanho
    check (octet_length(payload::text) <= 262144),
  constraint fiscal_invoice_drafts_version_min
    check (version >= 1)
);

create index if not exists fiscal_invoice_drafts_org_updated_idx
  on public.fiscal_invoice_drafts (organization_id, updated_at desc);

alter table public.fiscal_invoice_drafts enable row level security;

drop policy if exists fiscal_invoice_drafts_select on public.fiscal_invoice_drafts;
create policy fiscal_invoice_drafts_select on public.fiscal_invoice_drafts
  for select using (
    public.fn_is_platform_admin()
    or organization_id in (select public.fn_user_org_ids())
  );

drop policy if exists fiscal_invoice_drafts_insert on public.fiscal_invoice_drafts;
create policy fiscal_invoice_drafts_insert on public.fiscal_invoice_drafts
  for insert with check (
    public.fn_is_platform_admin()
    or (
      organization_id in (select public.fn_user_org_ids())
      and public.fn_role_at_least(organization_id, 'agent')
    )
  );

drop policy if exists fiscal_invoice_drafts_update on public.fiscal_invoice_drafts;
create policy fiscal_invoice_drafts_update on public.fiscal_invoice_drafts
  for update using (
    public.fn_is_platform_admin()
    or (
      organization_id in (select public.fn_user_org_ids())
      and public.fn_role_at_least(organization_id, 'agent')
    )
  )
  with check (
    public.fn_is_platform_admin()
    or (
      organization_id in (select public.fn_user_org_ids())
      and public.fn_role_at_least(organization_id, 'agent')
    )
  );

drop policy if exists fiscal_invoice_drafts_delete on public.fiscal_invoice_drafts;
create policy fiscal_invoice_drafts_delete on public.fiscal_invoice_drafts
  for delete using (
    public.fn_is_platform_admin()
    or (
      organization_id in (select public.fn_user_org_ids())
      and public.fn_role_at_least(organization_id, 'agent')
    )
  );

revoke all on public.fiscal_invoice_drafts from public, anon;
grant select, insert, update, delete on public.fiscal_invoice_drafts to authenticated;
grant all on public.fiscal_invoice_drafts to service_role;

comment on table public.fiscal_invoice_drafts is
  'Rascunho de NF-e de venda avulsa (0390): payload jsonb parcial do formulário, compartilhado na organização; não é nota fiscal e não entra em fila/numeração/relatórios.';

comment on column public.fiscal_invoice_drafts.payload is
  'Envelope parcial validado por lib/schemas/fiscal-invoice-drafts.ts; limites técnicos: objeto JSON <= 256 KiB.';

comment on column public.fiscal_invoice_drafts.version is
  'Controle de concorrência otimista (CAS): cada PATCH exige a versão lida e grava version+1.';

notify pgrst, 'reload schema';
