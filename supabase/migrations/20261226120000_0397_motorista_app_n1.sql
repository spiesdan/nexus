-- ============================================================================
-- 0397 — App motorista N1: papel `motorista`, credencial `ndm_`, idempotência
--        por driver, chegada com timestamp e índices de consulta.
--
-- ─── POR QUE ESTA MIGRATION EXISTE ─────────────────────────────────────────
--
-- O Navigator (app motorista) usa Bearer próprio e enxerga somente as cargas
-- atribuídas ao motorista do token. O Nexus não tinha papel humano de campo,
-- credencial bearer escopada por motorista, idempotência por driver nem a hora
-- real do "Cheguei". Esta migration é aditiva, sem backfill:
--
--   1. papel humano `motorista` (rank 0, abaixo de viewer), fora de
--      `fn_user_org_ids()` para não herdar leitura org-flat por cookie/PostgREST;
--   2. `motorista_app_credentials`: tabela nova, separada de `offline_devices`
--      e `api_tokens`, só hash SHA-256, escopo fechado `motorista:app`, TTL web
--      curto (12h no login, teto absoluto de 24h), revogação/rotação, sem
--      grants para anon/authenticated (gestão via service role em rota cookie);
--   3. `motorista_app_idempotency`: unique por (org, driver, endpoint, key),
--      claim atômico e TTL mínimo de 7 dias (a fila offline sobrevive a
--      re-login; a chave é do principal, não do aparelho);
--   4. `shipment_orders.em_atendimento_em`/`em_atendimento_por` (hora/autor
--      reais da chegada) e índices para "minhas cargas", snapshot ativo e
--      posição;
--   5. triggers de revogação em troca/reset de senha, troca/desvinculação em
--      `fleet_drivers` e remoção/rebaixamento em `user_organizations`;
--   6. `fn_motorista_app_expurgar()` para a retenção técnica (LGPD) chamada pelo
--      cron de retenção próprio.
--
-- ─── NUMERAÇÃO ─────────────────────────────────────────────────────────────
--
-- 0396 está reservada à timeline da carga (F1) pelo contrato B1. Esta é a 0397;
-- F3 (publicação) pega o próximo número livre no PR dela, nunca reutiliza 0396.
--
-- ─── RLS ────────────────────────────────────────────────────────────────────
--
-- Nenhuma policy existente é alterada. As duas tabelas novas nascem com RLS
-- ligada e ZERO policy para anon/authenticated: o único caminho é o guard
-- `requireMotoristaApp` (service role) com filtro explícito org+driver. A
-- função do trigger e o expurgo são SECURITY DEFINER com search_path fixo e
-- EXECUTE restrito.
--
-- Idempotente: roda em install (baseline) e em update (migration).
-- ============================================================================

-- ─── 1. Papel humano `motorista` ───────────────────────────────────────────
alter table public.user_organizations
  drop constraint if exists user_organizations_role_check;
alter table public.user_organizations
  add constraint user_organizations_role_check check (
    role = any (array['motorista', 'viewer', 'agent', 'vendedor', 'manager', 'admin']::text[])
  );

create or replace function public.fn_role_at_least(p_org uuid, p_min text)
returns boolean
  language sql stable security definer
  set search_path to 'public', 'pg_temp'
as $$
  with levels(role, lvl) as (
    values
      ('motorista', 0),
      ('viewer', 1),
      ('agent', 2),
      ('vendedor', 2),
      ('manager', 3),
      ('admin', 4)
  )
  select coalesce(
    (select user_lvl.lvl >= min_lvl.lvl
     from levels user_lvl
     join levels min_lvl on min_lvl.role = p_min
     where user_lvl.role = public.fn_user_role_in_org(p_org)),
    false
  );
$$;

revoke execute on function public.fn_role_at_least(uuid, text) from public, anon;
grant execute on function public.fn_role_at_least(uuid, text) to authenticated, service_role;

-- Motorista não é membro do console: fica fora do escopo org-flat das policies.
create or replace function public.fn_user_org_ids()
returns setof uuid
  language sql stable security definer
  set search_path to 'public', 'pg_temp'
as $$
  select organization_id
    from public.user_organizations
   where user_id = auth.uid()
     and revoked_at is null
     and role <> 'motorista';
$$;

revoke execute on function public.fn_user_org_ids() from public, anon;
grant execute on function public.fn_user_org_ids() to authenticated, service_role;

-- ─── 2. Credencial do app motorista (`ndm_`) ───────────────────────────────
create table if not exists public.motorista_app_credentials (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  driver_id uuid not null,
  token_hash text not null,
  token_prefix text not null,
  scope text not null default 'motorista:app',
  nome_aparelho text,
  expires_at timestamptz not null,
  last_seen_at timestamptz,
  last_seen_ip inet,
  revoked_at timestamptz,
  revoked_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint motorista_app_credentials_token_hash_key unique (token_hash),
  constraint motorista_app_credentials_token_hash_formato check (token_hash ~ '^[0-9a-f]{64}$'),
  constraint motorista_app_credentials_token_prefix_formato check (token_prefix ~ '^ndm_[0-9a-f]{8}$'),
  constraint motorista_app_credentials_scope_check check (scope = 'motorista:app'),
  constraint motorista_app_credentials_nome_aparelho_check check (
    nome_aparelho is null or char_length(btrim(nome_aparelho)) between 1 and 100
  ),
  constraint motorista_app_credentials_ttl_check check (
    expires_at > created_at and expires_at <= created_at + interval '24 hours'
  ),
  constraint motorista_app_credentials_driver_fkey
    foreign key (organization_id, driver_id)
    references public.fleet_drivers (organization_id, id)
    on delete cascade
);

comment on table public.motorista_app_credentials is
  'Credencial Bearer do app motorista (0397). Só SHA-256 do token ndm_; escopo fechado motorista:app; TTL web 12h (teto 24h); RLS sem grants para anon/authenticated.';
comment on column public.motorista_app_credentials.token_hash is
  'SHA-256 hex do token ndm_. Plaintext nunca é gravado nem recuperável.';
comment on column public.motorista_app_credentials.last_seen_ip is
  'IP do último uso aceito (observabilidade/segurança). Expurgado após 90 dias por fn_motorista_app_expurgar().';

create index if not exists motorista_app_credentials_org_driver_idx
  on public.motorista_app_credentials (organization_id, driver_id, revoked_at);

create index if not exists motorista_app_credentials_expira_idx
  on public.motorista_app_credentials (expires_at)
  where revoked_at is null;

create index if not exists motorista_app_credentials_org_user_idx
  on public.motorista_app_credentials (organization_id, user_id);

alter table public.motorista_app_credentials enable row level security;

revoke all on table public.motorista_app_credentials from public, anon, authenticated;
grant select, insert, update, delete on table public.motorista_app_credentials to service_role;

drop trigger if exists trg_motorista_app_credentials_updated_at on public.motorista_app_credentials;
create trigger trg_motorista_app_credentials_updated_at
  before update on public.motorista_app_credentials
  for each row execute function public.fn_set_updated_at();

-- ─── 3. Idempotência escopada por motorista ────────────────────────────────
create table if not exists public.motorista_app_idempotency (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  driver_id uuid not null,
  endpoint text not null,
  key text not null,
  request_hash text not null,
  status_code integer not null default 0,
  response_body jsonb,
  expires_at timestamptz not null default (now() + interval '7 days'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint motorista_app_idempotency_escopo_key
    unique (organization_id, driver_id, endpoint, key),
  constraint motorista_app_idempotency_driver_fkey
    foreign key (organization_id, driver_id)
    references public.fleet_drivers (organization_id, id)
    on delete cascade,
  constraint motorista_app_idempotency_hash_formato check (request_hash ~ '^[0-9a-f]{64}$'),
  constraint motorista_app_idempotency_status_faixa check (status_code between 0 and 599),
  constraint motorista_app_idempotency_endpoint_formato check (char_length(btrim(endpoint)) between 1 and 200),
  constraint motorista_app_idempotency_key_formato check (char_length(btrim(key)) between 1 and 200),
  constraint motorista_app_idempotency_ttl_minimo check (expires_at >= created_at + interval '7 days')
);

comment on table public.motorista_app_idempotency is
  'Idempotência da superfície /api/v1/motorista-app/* (0397): unique por org+driver+endpoint+key, TTL mínimo de 7 dias, claim atômico status_code=0; service role apenas.';

create index if not exists motorista_app_idempotency_expira_idx
  on public.motorista_app_idempotency (expires_at);

create index if not exists motorista_app_idempotency_org_driver_idx
  on public.motorista_app_idempotency (organization_id, driver_id, expires_at);

alter table public.motorista_app_idempotency enable row level security;

revoke all on table public.motorista_app_idempotency from public, anon, authenticated;
grant select, insert, update, delete on table public.motorista_app_idempotency to service_role;

drop trigger if exists trg_motorista_app_idempotency_updated_at on public.motorista_app_idempotency;
create trigger trg_motorista_app_idempotency_updated_at
  before update on public.motorista_app_idempotency
  for each row execute function public.fn_set_updated_at();

-- ─── 4. Chegada real + índices de consulta ─────────────────────────────────
alter table public.shipment_orders
  add column if not exists em_atendimento_em timestamptz,
  add column if not exists em_atendimento_por uuid references auth.users (id) on delete set null;

comment on column public.shipment_orders.em_atendimento_em is
  'Instante real em que o motorista chegou no destino (ocorrido_em do app ou PATCH). Nulo em cargas legadas, sem backfill.';
comment on column public.shipment_orders.em_atendimento_por is
  'Usuário que registrou a chegada (chegar). Nulo em cargas legadas.';

create index if not exists shipment_orders_org_motorista_idx
  on public.shipment_orders (organization_id, motorista_id, shipment_id)
  where motorista_id is not null;

create index if not exists shipment_route_versions_org_ativa_idx
  on public.shipment_route_versions (organization_id, shipment_id)
  where ativa;

create index if not exists shipment_positions_org_shipment_em_idx
  on public.shipment_positions (organization_id, shipment_id, em desc);

-- ─── 5. Revogação automática de credenciais ────────────────────────────────
create or replace function public.fn_motorista_app_revogar_por_auth_user()
returns trigger
  language plpgsql security definer
  set search_path to 'public', 'pg_temp'
as $$
declare
  v_old jsonb := to_jsonb(old);
  v_new jsonb := to_jsonb(new);
begin
  -- Compara via jsonb para funcionar também em stubs de banco sem a coluna
  -- encrypted_password; em Supabase real ela existe e a troca/reset revoga.
  if (v_old ->> 'encrypted_password') is distinct from (v_new ->> 'encrypted_password')
     or (v_old ->> 'email') is distinct from (v_new ->> 'email')
     or (v_old ->> 'deleted_at') is distinct from (v_new ->> 'deleted_at') then
    update public.motorista_app_credentials
       set revoked_at = coalesce(revoked_at, now()),
           updated_at = now()
     where user_id = new.id
       and revoked_at is null;
  end if;
  return new;
end;
$$;

create or replace function public.fn_motorista_app_revogar_por_membership()
returns trigger
  language plpgsql security definer
  set search_path to 'public', 'pg_temp'
as $$
declare
  v_org uuid;
  v_user uuid;
begin
  if tg_op = 'DELETE' then
    v_org := old.organization_id;
    v_user := old.user_id;
  else
    -- Só revoga quando o vínculo deixa de ser motorista ativo.
    if new.role = 'motorista' and new.revoked_at is null then
      return new;
    end if;
    v_org := new.organization_id;
    v_user := new.user_id;
  end if;

  update public.motorista_app_credentials
     set revoked_at = coalesce(revoked_at, now()),
         updated_at = now()
   where organization_id = v_org
     and user_id = v_user
     and revoked_at is null;

  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end;
$$;

create or replace function public.fn_motorista_app_revogar_por_driver()
returns trigger
  language plpgsql security definer
  set search_path to 'public', 'pg_temp'
as $$
begin
  if new.user_id is distinct from old.user_id
     or (old.ativo is true and new.ativo is false) then
    update public.motorista_app_credentials
       set revoked_at = coalesce(revoked_at, now()),
           updated_at = now()
     where organization_id = new.organization_id
       and driver_id = new.id
       and revoked_at is null;
  end if;
  return new;
end;
$$;

revoke execute on function public.fn_motorista_app_revogar_por_auth_user() from public, anon, authenticated;
revoke execute on function public.fn_motorista_app_revogar_por_membership() from public, anon, authenticated;
revoke execute on function public.fn_motorista_app_revogar_por_driver() from public, anon, authenticated;

drop trigger if exists trg_motorista_app_revogar_por_auth_user on auth.users;
create trigger trg_motorista_app_revogar_por_auth_user
  after update on auth.users
  for each row execute function public.fn_motorista_app_revogar_por_auth_user();

drop trigger if exists trg_motorista_app_revogar_por_membership on public.user_organizations;
create trigger trg_motorista_app_revogar_por_membership
  after update or delete on public.user_organizations
  for each row execute function public.fn_motorista_app_revogar_por_membership();

drop trigger if exists trg_motorista_app_revogar_por_driver on public.fleet_drivers;
create trigger trg_motorista_app_revogar_por_driver
  after update of user_id, ativo on public.fleet_drivers
  for each row execute function public.fn_motorista_app_revogar_por_driver();

-- ─── 6. Expurgo técnico (LGPD) ─────────────────────────────────────────────
create or replace function public.fn_motorista_app_expurgar()
returns jsonb
  language plpgsql security definer
  set search_path to 'public', 'pg_temp'
as $$
declare
  v_idem integer := 0;
  v_cred integer := 0;
  v_ip integer := 0;
  v_pos integer := 0;
begin
  delete from public.motorista_app_idempotency
   where expires_at < now();
  get diagnostics v_idem = row_count;

  delete from public.motorista_app_credentials
   where (revoked_at is not null and revoked_at < now() - interval '30 days')
      or (expires_at < now() - interval '30 days');
  get diagnostics v_cred = row_count;

  update public.motorista_app_credentials
     set last_seen_ip = null,
         updated_at = now()
   where last_seen_ip is not null
     and last_seen_at is not null
     and last_seen_at < now() - interval '90 days';
  get diagnostics v_ip = row_count;

  -- LGPD (validação jurídica N1): posição é apagada 90 dias após a conclusão
  -- da carga (finished_at), independentemente do teto de 500 pontos/carga.
  delete from public.shipment_positions p
   using public.shipments s
   where p.shipment_id = s.id
     and p.organization_id = s.organization_id
     and s.status = 'concluida'
     and s.finished_at is not null
     and s.finished_at < now() - interval '90 days';
  get diagnostics v_pos = row_count;

  return jsonb_build_object(
    'idempotencia_apagadas', v_idem,
    'credenciais_apagadas', v_cred,
    'ips_limpos', v_ip,
    'posicoes_apagadas', v_pos
  );
end;
$$;

revoke execute on function public.fn_motorista_app_expurgar() from public, anon, authenticated;
grant execute on function public.fn_motorista_app_expurgar() to service_role;
