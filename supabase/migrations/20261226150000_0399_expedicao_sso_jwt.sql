-- ============================================================================
-- 0399 — SSO da Expedição (P1): anti-replay de jti e sessões curtas do BFF.
--
-- ─── POR QUE ESTA MIGRATION EXISTE ─────────────────────────────────────────
--
-- O Nexus é o IdP da Expedição (A-03; parecer Segurança §2.2): emite uma
-- asserção JWT assimétrica curta (exp <= 60 s) para a zona AGPL e o BFF troca
-- essa asserção por um token curto de sessão guardado SÓ no servidor. Esta
-- migration guarda o estado mínimo no Postgres do Nexus para essa troca:
--
--   1. `expedicao_sso_replay`: anti-replay do `jti`. A chave primária lógica
--      é o `jti` único (o mesmo jti em qualquer org é replay); o insert atômico
--      é a própria barreira contra concorrência — segundo uso = 401, sem
--      efeito. Guarda só ids/claims não sensíveis (org, jti, kid, subject,
--      expira_em, consumido_em). TTL de retenção >= exp da asserção; a limpeza
--      dos vencidos fica para o job de retenção (L5), que apaga por
--      `expira_em` sem afetar sessões (as duas tabelas não têm FK entre si).
--   2. `expedicao_sso_sessoes`: token opaco curto (20 min, teto 30 min) preso
--      a organization_id + user_id + papel + company_uuid + scope fechado,
--      com `token_hash` SHA-256 (nunca o token em claro), `jti` da asserção que
--      o emitiu e campos de revogação para logout/rebaixamento (próxima PR do
--      BFF). Allowlist de papel/scope e teto de TTL são CHECK no banco.
--
-- ─── RLS E GRANTS ──────────────────────────────────────────────────────────
--
-- As duas tabelas nascem com RLS ligada e SEM policy: anon e authenticated não
-- têm grant algum (permission denied), só `service_role` (BFF/rota interna)
-- lê/escreve com filtro explícito de `organization_id`. Nenhuma função nova é
-- criada, então não há EXECUTE novo para revogar. Aditiva e idempotente: roda
-- em install e update; o apêndice no baseline entra antes da varredura anon.
-- ============================================================================

-- ─── 1. Anti-replay one-time do jti ────────────────────────────────────────
create table if not exists public.expedicao_sso_replay (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  jti text not null,
  kid text not null,
  subject text not null,
  expira_em timestamptz not null,
  consumido_em timestamptz not null default now(),
  constraint expedicao_sso_replay_jti_key unique (jti),
  constraint expedicao_sso_replay_jti_formato check (
    jti ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
  ),
  constraint expedicao_sso_replay_kid_formato check (
    char_length(btrim(kid)) between 1 and 64
  ),
  constraint expedicao_sso_replay_subject_formato check (
    char_length(btrim(subject)) between 1 and 200
  )
);

comment on table public.expedicao_sso_replay is
  'Anti-replay one-time do jti das asserções SSO Nexus→Expedição (0399/P1, A-03). jti único global; insert atômico no exchange: segundo uso = 401 sem efeito. Só ids/claims não sensíveis; service role apenas (RLS sem policy).';
comment on column public.expedicao_sso_replay.expira_em is
  'exp da asserção (epoch convertido para timestamptz). Retenção >= exp; limpeza dos vencidos pelo job de retenção (L5).';

create index if not exists expedicao_sso_replay_org_idx
  on public.expedicao_sso_replay (organization_id);
create index if not exists expedicao_sso_replay_expira_idx
  on public.expedicao_sso_replay (expira_em);

alter table public.expedicao_sso_replay enable row level security;

revoke all on table public.expedicao_sso_replay from public, anon, authenticated;
grant select, insert, delete on table public.expedicao_sso_replay to service_role;

-- ─── 2. Sessões curtas do BFF (token opaco só como hash) ───────────────────
create table if not exists public.expedicao_sso_sessoes (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  token_hash text not null,
  user_id uuid not null references auth.users (id) on delete cascade,
  papel text not null,
  company_uuid uuid not null,
  scope text[] not null,
  kid text not null,
  jti text not null,
  expira_em timestamptz not null,
  revogado_em timestamptz,
  revogado_motivo text,
  created_at timestamptz not null default now(),
  constraint expedicao_sso_sessoes_token_hash_key unique (token_hash),
  constraint expedicao_sso_sessoes_jti_key unique (jti),
  constraint expedicao_sso_sessoes_token_hash_formato check (
    token_hash ~ '^[0-9a-f]{64}$'
  ),
  constraint expedicao_sso_sessoes_papel_check check (
    papel = any (array['viewer', 'agent', 'manager']::text[])
  ),
  constraint expedicao_sso_sessoes_scope_check check (
    cardinality(scope) between 1 and 4
    and scope <@ array[
      'expedicao:read', 'expedicao:write', 'expedicao:dispatch', 'expedicao:manage'
    ]::text[]
  ),
  constraint expedicao_sso_sessoes_kid_formato check (
    char_length(btrim(kid)) between 1 and 64
  ),
  constraint expedicao_sso_sessoes_jti_formato check (
    jti ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
  ),
  constraint expedicao_sso_sessoes_expira_check check (
    expira_em > created_at
    and expira_em <= created_at + interval '30 minutes'
  ),
  constraint expedicao_sso_sessoes_revogado_check check (
    (revogado_em is null and revogado_motivo is null)
    or (
      revogado_em is not null
      and revogado_motivo is not null
      and char_length(btrim(revogado_motivo)) between 1 and 200
    )
  )
);

comment on table public.expedicao_sso_sessoes is
  'Sessões curtas emitidas pelo exchange SSO interno da Expedição (0399/P1, A-03/A-06). Token opaco só como SHA-256; preso a org+usuário+papel+company+scope fechado; TTL de 15–30 min com revogação para logout/rebaixamento. Service role apenas (RLS sem policy).';
comment on column public.expedicao_sso_sessoes.scope is
  'Allowlist fechada de escopos: expedicao:read/write/dispatch/manage. Sem escopo livre vindo do cliente.';

create index if not exists expedicao_sso_sessoes_org_idx
  on public.expedicao_sso_sessoes (organization_id);
create index if not exists expedicao_sso_sessoes_user_idx
  on public.expedicao_sso_sessoes (user_id, organization_id);
create index if not exists expedicao_sso_sessoes_expira_idx
  on public.expedicao_sso_sessoes (expira_em);

alter table public.expedicao_sso_sessoes enable row level security;

revoke all on table public.expedicao_sso_sessoes from public, anon, authenticated;
grant select, insert, update, delete on table public.expedicao_sso_sessoes to service_role;


-- ─── 3. Expurgo L5 (retenção) das duas tabelas em lotes ────────────────────
-- Apaga só linhas com expira_em < now() - p_retencao_dias, preservando as
-- válidas (inclusive dentro do TTL) e as de qualquer org; p_retencao_dias ou
-- p_limite nulo/<=0 levanta exceção (fail-closed). Guarda de service_role.
create or replace function public.fn_expedicao_sso_expurgar(
  p_retencao_dias integer,
  p_limite integer
)
returns integer
  language plpgsql
  security definer
  set search_path to 'public', 'pg_temp'
as $$
declare
  v_corte timestamptz;
  v_apagadas integer := 0;
  v_n integer := 0;
begin
  if p_retencao_dias is null or p_retencao_dias <= 0 or p_limite is null or p_limite <= 0 then
    raise exception 'expedicao_sso_expurgar: prazo/limite invalido (fail-closed)';
  end if;
  v_corte := now() - make_interval(days => p_retencao_dias);

  delete from public.expedicao_sso_replay
   where id in (
     select id
       from public.expedicao_sso_replay
      where expira_em < v_corte
      order by expira_em
      limit p_limite
   );
  get diagnostics v_n = row_count;
  v_apagadas := v_apagadas + v_n;

  delete from public.expedicao_sso_sessoes
   where id in (
     select id
       from public.expedicao_sso_sessoes
      where expira_em < v_corte
      order by expira_em
      limit p_limite
   );
  get diagnostics v_n = row_count;
  v_apagadas := v_apagadas + v_n;

  return v_apagadas;
end;
$$;

comment on function public.fn_expedicao_sso_expurgar(integer, integer) is
  'Expurgo L5 de expedicao_sso_replay/expedicao_sso_sessoes por expira_em < now()-p_retencao_dias, em lotes de p_limite; fail-closed para prazo/limite nulo/<=0; service_role apenas.';

revoke all on function public.fn_expedicao_sso_expurgar(integer, integer) from public, anon, authenticated;
grant execute on function public.fn_expedicao_sso_expurgar(integer, integer) to service_role;
