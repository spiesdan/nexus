-- ============================================================================
-- 0400 — Estado do BFF de domínio da Expedição (P1): token curto Fleetbase só
--        no servidor do BFF (A-03b), metadados de arquivos/provas privados
--        (C-04), bucket privado `expedicao-provas` e expurgo L5 dos tokens.
--
-- ─── POR QUE ESTA MIGRATION EXISTE ─────────────────────────────────────────
--
-- A próxima fatia do BFF `/api/v1/expedicao-bff/**` precisa de estado mínimo
-- no Postgres do Nexus:
--
--   1. `expedicao_bff_tokens_fleetbase`: guarda CIFRADO o token curto de
--      usuário Fleetbase (TTL 15–30 min), um por sessão `exs_`, com AAD
--      composto `organization_id:session_id` (o ciphertext de uma org/sessão
--      não decifra em outra). Nunca em texto claro, nunca em log, nunca
--      devolvido ao browser; logout/revogação grava `revogado_em`. O CHECK de
--      expiração cobre a renovação dentro da sessão de 20 min (50 min desde a
--      criação da linha + 1 min de folga = 51 min), não só a primeira emissão.
--   2. `expedicao_bff_arquivos`: metadados dos arquivos/provas enviados pelo
--      BFF para o bucket PRIVADO `expedicao-provas` (MIME allowlist, tamanho,
--      sha256, nome sanitizado, posse por organização, `expira_em` obrigatório
--      para retenção L5). Download só por proxy BFF autorizado, sem URL pública.
--   3. Bucket `expedicao-provas`: provisionado de forma idempotente e privado
--      (`public=false`, 8 MiB, allowlist JPEG/PNG/WebP/PDF), sem policy de
--      `storage.objects` para anon/authenticated (só service role).
--   4. `fn_expedicao_bff_tokens_expurgar`: expurgo L5 em lotes dos tokens
--      expirados/revogados além do prazo (fail-closed para prazo/limite nulo ou
--      <=0), chamado pelo cron `data-retention` junto do expurgo dos arquivos.
--
-- ─── RLS E GRANTS ──────────────────────────────────────────────────────────
--
-- As duas tabelas nascem com RLS ligada e SEM policy: anon e authenticated não
-- recebem grant algum; somente `service_role` (BFF) lê/escreve com filtro
-- explícito de `organization_id`. A função nova tem EXECUTE revogado de
-- public/anon/authenticated e concedido só a service_role. Aditiva e
-- idempotente: roda em install e update; o apêndice no baseline entra antes
-- da varredura anon.
-- ============================================================================

-- ─── 1. Token curto Fleetbase por sessão do BFF (A-03b) ────────────────────
create table if not exists public.expedicao_bff_tokens_fleetbase (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  session_id uuid not null references public.expedicao_sso_sessoes (id) on delete cascade,
  token_cifrado bytea not null,
  token_iv bytea not null,
  token_tag bytea not null,
  token_kid text not null,
  expira_em timestamptz not null,
  revogado_em timestamptz,
  revogado_motivo text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint expedicao_bff_tokens_fleetbase_session_key unique (session_id),
  constraint expedicao_bff_tokens_fleetbase_org_id_key unique (organization_id, id),
  constraint expedicao_bff_tokens_fleetbase_cifra_formato check (
    octet_length(token_cifrado) between 8 and 8192
    and octet_length(token_iv) = 12
    and octet_length(token_tag) = 16
    and char_length(btrim(token_kid)) between 1 and 64
  ),
  constraint expedicao_bff_tokens_fleetbase_expira_check check (
    expira_em > created_at
    and expira_em <= created_at + interval '51 minutes'
  ),
  constraint expedicao_bff_tokens_fleetbase_revogado_check check (
    (revogado_em is null and revogado_motivo is null)
    or (
      revogado_em is not null
      and revogado_motivo is not null
      and char_length(btrim(revogado_motivo)) between 1 and 200
    )
  )
);

comment on table public.expedicao_bff_tokens_fleetbase is
  'Token curto de usuário Fleetbase (TTL 15–30 min, A-03b) guardado CIFRADO por sessão exs_ do BFF (0400/P1). AES-256-GCM com AAD organization_id:session_id; nunca em texto claro/log/browser; revogado em logout/revogação. Service role apenas (RLS sem policy).';
comment on column public.expedicao_bff_tokens_fleetbase.expira_em is
  'Expiração do token curto Fleetbase (teto de 30 min por emissão; até 50 min desde created_at porque a renovação acontece dentro da sessão de 20 min; CHECK com 1 min de folga = 51 min; a aplicação valida 900..1800 s).';

create index if not exists expedicao_bff_tokens_fleetbase_org_idx
  on public.expedicao_bff_tokens_fleetbase (organization_id);
create index if not exists expedicao_bff_tokens_fleetbase_expira_idx
  on public.expedicao_bff_tokens_fleetbase (expira_em);

alter table public.expedicao_bff_tokens_fleetbase enable row level security;

revoke all on table public.expedicao_bff_tokens_fleetbase from public, anon, authenticated;
grant select, insert, update, delete on table public.expedicao_bff_tokens_fleetbase to service_role;

drop trigger if exists trg_expedicao_bff_tokens_fleetbase_updated_at on public.expedicao_bff_tokens_fleetbase;
create trigger trg_expedicao_bff_tokens_fleetbase_updated_at
  before update on public.expedicao_bff_tokens_fleetbase
  for each row execute function public.fn_set_updated_at();

-- ─── 2. Arquivos/provas privados do BFF (C-04) ─────────────────────────────
create table if not exists public.expedicao_bff_arquivos (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  session_id uuid references public.expedicao_sso_sessoes (id) on delete set null,
  enviado_por uuid references auth.users (id) on delete set null,
  bucket text not null default 'expedicao-provas',
  storage_path text not null,
  nome_sanitizado text not null,
  mime text not null,
  tamanho_bytes bigint not null,
  sha256 text not null,
  status text not null default 'ativo',
  expira_em timestamptz not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint expedicao_bff_arquivos_bucket_check check (bucket = 'expedicao-provas'),
  constraint expedicao_bff_arquivos_storage_path_key unique (bucket, storage_path),
  constraint expedicao_bff_arquivos_org_id_key unique (organization_id, id),
  constraint expedicao_bff_arquivos_mime_check check (
    mime = any (array['image/jpeg', 'image/png', 'image/webp', 'application/pdf']::text[])
  ),
  constraint expedicao_bff_arquivos_tamanho_check check (
    tamanho_bytes between 1 and 8388608
  ),
  constraint expedicao_bff_arquivos_sha256_formato check (sha256 ~ '^[0-9a-f]{64}$'),
  constraint expedicao_bff_arquivos_nome_formato check (
    char_length(btrim(nome_sanitizado)) between 1 and 180
    and nome_sanitizado !~ '[/\\]'
    and nome_sanitizado !~ '[[:cntrl:]]'
  ),
  constraint expedicao_bff_arquivos_status_check check (
    status = any (array['ativo', 'quarentena', 'removido']::text[])
  ),
  constraint expedicao_bff_arquivos_expira_check check (expira_em > created_at)
);

comment on table public.expedicao_bff_arquivos is
  'Metadados de arquivos/provas da Expedição enviados pelo BFF ao bucket privado expedicao-provas (0400/P1, C-04). MIME allowlist, limite 8 MiB, sha256, nome sanitizado, posse por organização, expira_em obrigatório (retenção L5); download só por proxy BFF autorizado. Service role apenas (RLS sem policy).';

create index if not exists expedicao_bff_arquivos_org_idx
  on public.expedicao_bff_arquivos (organization_id, created_at desc);
create index if not exists expedicao_bff_arquivos_expira_idx
  on public.expedicao_bff_arquivos (expira_em)
  where status = 'ativo';

alter table public.expedicao_bff_arquivos enable row level security;

revoke all on table public.expedicao_bff_arquivos from public, anon, authenticated;
grant select, insert, update, delete on table public.expedicao_bff_arquivos to service_role;

drop trigger if exists trg_expedicao_bff_arquivos_updated_at on public.expedicao_bff_arquivos;
create trigger trg_expedicao_bff_arquivos_updated_at
  before update on public.expedicao_bff_arquivos
  for each row execute function public.fn_set_updated_at();

-- ─── 3. Bucket privado expedicao-provas (C-04) ─────────────────────────────
-- Idempotente e só service_role: sem policy em storage.objects para anon ou
-- authenticated (o download é sempre o proxy BFF da organização).
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'expedicao-provas',
  'expedicao-provas',
  false,
  8388608,
  array['image/jpeg', 'image/png', 'image/webp', 'application/pdf']
)
on conflict (id) do update
  set public = false,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

-- ─── 4. Expurgo L5 dos tokens curtos Fleetbase em lotes ────────────────────
-- Apaga só tokens com expira_em (ou revogado_em) mais antigos que
-- now() - p_retencao_dias, preservando válidos e recentes; p_retencao_dias ou
-- p_limite nulo/<=0 levanta exceção (fail-closed). Guarda de service_role.
create or replace function public.fn_expedicao_bff_tokens_expurgar(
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
begin
  if p_retencao_dias is null or p_retencao_dias <= 0 or p_limite is null or p_limite <= 0 then
    raise exception 'expedicao_bff_tokens_expurgar: prazo/limite invalido (fail-closed)';
  end if;
  v_corte := now() - make_interval(days => p_retencao_dias);

  delete from public.expedicao_bff_tokens_fleetbase
   where id in (
     select id
       from public.expedicao_bff_tokens_fleetbase
      where expira_em < v_corte
         or (revogado_em is not null and revogado_em < v_corte)
      order by expira_em
      limit p_limite
   );
  get diagnostics v_apagadas = row_count;
  return v_apagadas;
end;
$$;

comment on function public.fn_expedicao_bff_tokens_expurgar(integer, integer) is
  'Expurgo L5 de expedicao_bff_tokens_fleetbase (tokens expirados ou revogados há mais de p_retencao_dias), em lotes de p_limite; fail-closed para prazo/limite nulo/<=0; service_role apenas.';

revoke all on function public.fn_expedicao_bff_tokens_expurgar(integer, integer) from public, anon, authenticated;
grant execute on function public.fn_expedicao_bff_tokens_expurgar(integer, integer) to service_role;

notify pgrst, 'reload schema';
