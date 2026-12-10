-- ============================================================================
-- 0376 — RELATÓRIO DIÁRIO: UM ENVIO POR ORGANIZAÇÃO E POR DIA
--
-- O relatório das 18:00 sai por WhatsApp. Sem uma linha que prove o envio, um
-- retry do cron (ou dois ticks ao mesmo tempo) mandaria a mesma mensagem de novo
-- para o dono — e "quase sempre uma vez" não é uma vez.
--
-- A unique (organization_id, dia) é a trava. O job insere `enviando` antes de
-- falar com o provedor; só grava `enviado` (com message_id) depois do aceite.
-- `falhou` libera a próxima tentativa no mesmo dia; `enviando` recente bloqueia.
--
-- RLS LIGADA E SEM POLICY: só service role toca esta tabela. Não há tela para
-- ela; o log do envio é lido no banco por quem opera a VPS.
-- ============================================================================

create table if not exists public.daily_report_sends (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  -- O dia COMERCIAL da organização (não o UTC do servidor).
  dia date not null,
  status text not null default 'enviando',
  contact_id uuid references public.contacts(id) on delete set null,
  conversation_id uuid references public.conversations(id) on delete set null,
  message_id uuid references public.messages(id) on delete set null,
  erro text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint daily_report_sends_status_check
    check (status in ('enviando', 'enviado', 'falhou')),
  constraint daily_report_sends_org_dia_key unique (organization_id, dia)
);

create index if not exists daily_report_sends_org_updated_idx
  on public.daily_report_sends (organization_id, updated_at desc);

alter table public.daily_report_sends enable row level security;

revoke all on public.daily_report_sends from public, anon, authenticated;
grant all on public.daily_report_sends to service_role;

comment on table public.daily_report_sends is
  'Um envio do relatório diário por organização e dia. Unique (organization_id, dia) é a idempotência; message_id só existe depois do aceite do provedor. Só service role.';

notify pgrst, 'reload schema';
