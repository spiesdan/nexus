-- ============================================================================
-- 0401 — Superfícies BFF P2+ da Expedição (driver/notificações/público).
--
-- ─── POR QUE ESTA MIGRATION EXISTE ─────────────────────────────────────────
--
-- As rotas BFF P2+ do contrato G2 v1.16 que não têm equivalente no domínio
-- Fleet-Ops da zona AGPL (driver device/logout, notificações e páginas/rotas
-- públicas de tracking e inspeção) precisam de estado mínimo no Postgres do
-- Nexus. Todas as tabelas são service-role-only (RLS ligada, ZERO policy para
-- anon/authenticated; grants revogados de public/anon/authenticated):
--
--   1. `expedicao_console_sessoes`: sessão de console (cookie `nexus_session`)
--      guardada só como SHA-256, presa a org+usuário, com expiração e revogação;
--      o papel é sempre relido ao vivo em `user_organizations` pelo helper.
--   2. `expedicao_driver_dispositivos`: sessão de dispositivo `ndm_` do
--      motorista no BFF P2+ (só SHA-256; expiração/revogação para logout e
--      reuso negado).
--   3. `expedicao_notificacoes` + `expedicao_notificacoes_contatos`: eventos de
--      notificação com dedupe por `(organization_id, event_id)` e contatos de
--      referência por organização (validação cross-tenant e opt-out). Nenhum
--      contato/destinatário de outra org é aceito.
--   4. `expedicao_tracking_publico`: número público, token/OTP e PIN só como
--      SHA-256, status agregado e eventos sem PII/GPS/coordenadas; usado pelo
--      GET público (helper das páginas) e pelo POST `verify`.
--   5. `expedicao_inspecoes_publicas` + `expedicao_inspecao_respostas`: token
--      forte só como SHA-256, formulário sem URLs privadas e respostas do
--      formulário público.
--
-- Nada aqui altera tabelas existentes. Aditiva e idempotente: roda em install
-- (baseline) e em update (migration); o apêndice no baseline entra antes da
-- varredura anon.
-- ============================================================================

-- ─── 1. Sessão de console (cookie nexus_session; só SHA-256) ───────────────
create table if not exists public.expedicao_console_sessoes (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  token_hash text not null,
  expira_em timestamptz not null,
  revogado_em timestamptz,
  revogado_motivo text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint expedicao_console_sessoes_token_hash_key unique (token_hash),
  constraint expedicao_console_sessoes_token_hash_formato check (token_hash ~ '^[0-9a-f]{64}$'),
  constraint expedicao_console_sessoes_expira_check check (expira_em > created_at),
  constraint expedicao_console_sessoes_revogado_check check (
    (revogado_em is null and revogado_motivo is null)
    or (
      revogado_em is not null
      and revogado_motivo is not null
      and char_length(btrim(revogado_motivo)) between 1 and 200
    )
  )
);

comment on table public.expedicao_console_sessoes is
  'Sessão de console da Expedição (cookie nexus_session, 0401/P2+). Só SHA-256 do token; presa a org+usuário; expiração e revogação; papel relido ao vivo em user_organizations. Service role apenas (RLS sem policy).';

create index if not exists expedicao_console_sessoes_org_idx
  on public.expedicao_console_sessoes (organization_id, user_id);

alter table public.expedicao_console_sessoes enable row level security;

revoke all on table public.expedicao_console_sessoes from public, anon, authenticated;
grant select, insert, update, delete on table public.expedicao_console_sessoes to service_role;

drop trigger if exists trg_expedicao_console_sessoes_updated_at on public.expedicao_console_sessoes;
create trigger trg_expedicao_console_sessoes_updated_at
  before update on public.expedicao_console_sessoes
  for each row execute function public.fn_set_updated_at();

-- ─── 2. Dispositivo do motorista (ndm_) para /api/v1/expedicao/driver/* ────
create table if not exists public.expedicao_driver_dispositivos (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  driver_id text not null,
  token_hash text not null,
  expira_em timestamptz not null,
  revogado_em timestamptz,
  revogado_motivo text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint expedicao_driver_dispositivos_token_hash_key unique (token_hash),
  constraint expedicao_driver_dispositivos_token_hash_formato check (token_hash ~ '^[0-9a-f]{64}$'),
  constraint expedicao_driver_dispositivos_driver_check check (
    char_length(btrim(driver_id)) between 1 and 120
  ),
  constraint expedicao_driver_dispositivos_expira_check check (expira_em > created_at),
  constraint expedicao_driver_dispositivos_revogado_check check (
    (revogado_em is null and revogado_motivo is null)
    or (
      revogado_em is not null
      and revogado_motivo is not null
      and char_length(btrim(revogado_motivo)) between 1 and 200
    )
  )
);

comment on table public.expedicao_driver_dispositivos is
  'Sessão de dispositivo ndm_ do motorista no BFF P2+ da Expedição (0401). Só SHA-256 do token; escopo org+driver; expiração/revogação (logout revoga e reuso é negado). Service role apenas (RLS sem policy).';

create index if not exists expedicao_driver_dispositivos_org_idx
  on public.expedicao_driver_dispositivos (organization_id, driver_id);

alter table public.expedicao_driver_dispositivos enable row level security;

revoke all on table public.expedicao_driver_dispositivos from public, anon, authenticated;
grant select, insert, update, delete on table public.expedicao_driver_dispositivos to service_role;

drop trigger if exists trg_expedicao_driver_dispositivos_updated_at on public.expedicao_driver_dispositivos;
create trigger trg_expedicao_driver_dispositivos_updated_at
  before update on public.expedicao_driver_dispositivos
  for each row execute function public.fn_set_updated_at();

-- ─── 3. Notificações (dedupe por evento) e contatos de referência ──────────
create table if not exists public.expedicao_notificacoes_contatos (
  organization_id uuid not null references public.organizations (id) on delete cascade,
  contato_id text not null,
  nome text,
  email text,
  opt_out boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (organization_id, contato_id),
  constraint expedicao_notificacoes_contatos_id_check check (
    char_length(btrim(contato_id)) between 1 and 120
  )
);

comment on table public.expedicao_notificacoes_contatos is
  'Contatos de referência para validação cross-tenant/opt-out de notificações da Expedição (0401/P2+). Escopo estrito por organization_id; service role apenas (RLS sem policy).';

alter table public.expedicao_notificacoes_contatos enable row level security;

revoke all on table public.expedicao_notificacoes_contatos from public, anon, authenticated;
grant select, insert, update, delete on table public.expedicao_notificacoes_contatos to service_role;

drop trigger if exists trg_expedicao_notificacoes_contatos_updated_at on public.expedicao_notificacoes_contatos;
create trigger trg_expedicao_notificacoes_contatos_updated_at
  before update on public.expedicao_notificacoes_contatos
  for each row execute function public.fn_set_updated_at();

create table if not exists public.expedicao_notificacoes (
  id text primary key,
  organization_id uuid not null references public.organizations (id) on delete cascade,
  event_id text not null,
  order_id text,
  contato_id text,
  template text,
  opt_out boolean not null default false,
  status text not null default 'enfileirada',
  enviado boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint expedicao_notificacoes_evento_key unique (organization_id, event_id),
  constraint expedicao_notificacoes_event_id_check check (
    char_length(btrim(event_id)) between 1 and 200
  ),
  constraint expedicao_notificacoes_status_check check (
    status = any (array['enfileirada', 'opt_out']::text[])
  ),
  constraint expedicao_notificacoes_envio_optout_check check (
    not (opt_out and enviado)
  )
);

comment on table public.expedicao_notificacoes is
  'Eventos de notificação da Expedição (0401/P2+): dedupe por (organization_id, event_id), opt-out respeitado sem envio e nenhum destinatário de outra org. Service role apenas (RLS sem policy).';

create index if not exists expedicao_notificacoes_org_idx
  on public.expedicao_notificacoes (organization_id, created_at desc);

alter table public.expedicao_notificacoes enable row level security;

revoke all on table public.expedicao_notificacoes from public, anon, authenticated;
grant select, insert, update, delete on table public.expedicao_notificacoes to service_role;

drop trigger if exists trg_expedicao_notificacoes_updated_at on public.expedicao_notificacoes;
create trigger trg_expedicao_notificacoes_updated_at
  before update on public.expedicao_notificacoes
  for each row execute function public.fn_set_updated_at();

-- ─── 4. Tracking público (token/OTP e PIN só como SHA-256) ─────────────────
create table if not exists public.expedicao_tracking_publico (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  numero text not null,
  token_hash text not null,
  pin_hash text,
  status text not null default 'em_rota',
  atualizado_em timestamptz not null default now(),
  eventos jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint expedicao_tracking_publico_numero_key unique (numero),
  constraint expedicao_tracking_publico_numero_check check (
    numero ~ '^[A-Za-z0-9._-]{4,80}$'
  ),
  constraint expedicao_tracking_publico_token_hash_formato check (token_hash ~ '^[0-9a-f]{64}$'),
  constraint expedicao_tracking_publico_pin_hash_formato check (
    pin_hash is null or pin_hash ~ '^[0-9a-f]{64}$'
  ),
  constraint expedicao_tracking_publico_status_check check (
    status = any (array['preparando', 'em_rota', 'entregue', 'cancelado']::text[])
  ),
  constraint expedicao_tracking_publico_eventos_check check (jsonb_typeof(eventos) = 'array')
);

comment on table public.expedicao_tracking_publico is
  'Tracking público da Expedição (0401/P2+): número público com token/OTP e PIN só em SHA-256, status agregado e eventos sem PII/GPS/coordenadas; GET usa helper e POST verify devolve 404 uniforme/429. Service role apenas (RLS sem policy).';

alter table public.expedicao_tracking_publico enable row level security;

revoke all on table public.expedicao_tracking_publico from public, anon, authenticated;
grant select, insert, update, delete on table public.expedicao_tracking_publico to service_role;

drop trigger if exists trg_expedicao_tracking_publico_updated_at on public.expedicao_tracking_publico;
create trigger trg_expedicao_tracking_publico_updated_at
  before update on public.expedicao_tracking_publico
  for each row execute function public.fn_set_updated_at();

-- ─── 5. Inspeção pública (token forte só como SHA-256) ─────────────────────
create table if not exists public.expedicao_inspecoes_publicas (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  token_hash text not null,
  form_id text,
  titulo text not null default 'Inspeção',
  descricao text not null default '',
  status text not null default 'ativa',
  expira_em timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint expedicao_inspecoes_publicas_token_hash_key unique (token_hash),
  constraint expedicao_inspecoes_publicas_token_hash_formato check (token_hash ~ '^[0-9a-f]{64}$'),
  constraint expedicao_inspecoes_publicas_status_check check (
    status = any (array['ativa', 'encerrada']::text[])
  ),
  constraint expedicao_inspecoes_publicas_titulo_check check (
    char_length(btrim(titulo)) between 1 and 120
  ),
  constraint expedicao_inspecoes_publicas_descricao_check check (
    char_length(descricao) <= 2000
  )
);

comment on table public.expedicao_inspecoes_publicas is
  'Inspeção pública da Expedição (0401/P2+): token forte só em SHA-256, formulário sem URL de storage privado; token fraco/ausente/expirado não abre o formulário. Service role apenas (RLS sem policy).';

alter table public.expedicao_inspecoes_publicas enable row level security;

revoke all on table public.expedicao_inspecoes_publicas from public, anon, authenticated;
grant select, insert, update, delete on table public.expedicao_inspecoes_publicas to service_role;

drop trigger if exists trg_expedicao_inspecoes_publicas_updated_at on public.expedicao_inspecoes_publicas;
create trigger trg_expedicao_inspecoes_publicas_updated_at
  before update on public.expedicao_inspecoes_publicas
  for each row execute function public.fn_set_updated_at();

create table if not exists public.expedicao_inspecao_respostas (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  inspecao_id uuid not null references public.expedicao_inspecoes_publicas (id) on delete cascade,
  resposta text not null,
  texto text,
  created_at timestamptz not null default now(),
  constraint expedicao_inspecao_respostas_resposta_check check (
    char_length(btrim(resposta)) between 1 and 2000
  ),
  constraint expedicao_inspecao_respostas_texto_check check (
    texto is null or char_length(texto) <= 4000
  )
);

comment on table public.expedicao_inspecao_respostas is
  'Respostas do formulário de inspeção pública da Expedição (0401/P2+); escopo por organization_id e inspeção ativa. Service role apenas (RLS sem policy).';

create index if not exists expedicao_inspecao_respostas_org_idx
  on public.expedicao_inspecao_respostas (organization_id, created_at desc);

alter table public.expedicao_inspecao_respostas enable row level security;

revoke all on table public.expedicao_inspecao_respostas from public, anon, authenticated;
grant select, insert, update, delete on table public.expedicao_inspecao_respostas to service_role;

notify pgrst, 'reload schema';
