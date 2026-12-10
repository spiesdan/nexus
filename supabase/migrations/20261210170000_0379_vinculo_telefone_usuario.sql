-- 0379 — o vínculo entre o telefone do dono e o usuário da organização.
--
-- Três atos: (1) o app emite um código curto ligado a user + org + sessão;
-- (2) a mensagem do telefone P com o código cria um vínculo `pending`; (3) o
-- app mostra o número e o dono aprova com MFA de novo. Esta migration cobre a
-- estrutura dos três, mas só os atos 1 e 2 escrevem aqui neste PR.
--
-- ─── Por que DUAS tabelas ───────────────────────────────────────────────────
--
-- `user_phone_challenges` guarda a proposta (hash do código, salt, tentativas,
-- validade). `user_phones` guarda o vínculo em si, que nasce no ato 2 e só vira
-- `active` no ato 3. Separá-las deixa o vínculo legível pelo usuário sem expor
-- o material do código, e permite a reentrega do webhook achar o que já foi
-- consumido sem reabrir a proposta.
--
-- ─── RLS ────────────────────────────────────────────────────────────────────
--
-- `authenticated` LÊ os próprios vínculos (a tela precisa mostrar "pendente de
-- aprovação") e NÃO ESCREVE nada. Toda escrita é do servidor (service role):
-- emissão, recebimento e aprovação passam por validação que o PostgREST não
-- faz. `user_phone_challenges` não tem policy nenhuma — nem o próprio usuário
-- lê o hash/salt da proposta.
--
-- ─── PII ────────────────────────────────────────────────────────────────────
--
-- Telefone é dado pessoal: E.164 no banco (`+` e 8..15 dígitos), mascarado em
-- log e auditoria. O código em claro nunca é gravado: só HMAC-SHA256 com salt
-- por proposta e segredo só do servidor.

create table if not exists public.user_phone_challenges (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  -- Sessão de auth em que o código foi pedido (claim `session_id` do JWT).
  session_id uuid,
  -- Discriminador PÚBLICO da proposta (4 chars Crockford, sem I/L/O/U). Não é
  -- segredo: vai na mensagem do WhatsApp (`vincular AB12 123456`) e resolve a
  -- tentativa para UMA proposta. Sem ele, a tentativa errada não era atribuível
  -- e o limite de 3 virava rotacionável.
  public_id text not null check (public_id ~ '^[0-9A-HJKMNP-TV-Z]{4}$'),
  code_hash text not null,
  code_salt text not null,
  attempts integer not null default 0 check (attempts between 0 and 3),
  last_attempt_external_id text,
  status text not null default 'pending' check (status in ('pending', 'consumed', 'expired', 'dead')),
  expires_at timestamptz not null,
  consumed_at timestamptz,
  created_at timestamptz not null default now()
);

comment on table public.user_phone_challenges is
  'Código de vínculo telefone↔usuário: hash HMAC com salt, 6 dígitos, <=10 min, 3 tentativas. O claro nunca é gravado.';

-- Um pending por usuário/org: pedir outro código invalida o anterior.
create unique index if not exists user_phone_challenges_um_pendente_por_usuario
  on public.user_phone_challenges (organization_id, user_id)
  where status = 'pending';

-- O prefixo identifica UMA proposta no mundo inteiro. A colisão é tratada por
-- retry na emissão (4^32 combinações, mas o índice é quem decide).
create unique index if not exists user_phone_challenges_public_id_unico
  on public.user_phone_challenges (public_id);

create index if not exists user_phone_challenges_org_status_idx
  on public.user_phone_challenges (organization_id, status, expires_at);

alter table public.user_phone_challenges enable row level security;

revoke all on table public.user_phone_challenges from anon;
revoke all on table public.user_phone_challenges from authenticated;
grant all on table public.user_phone_challenges to service_role;

create table if not exists public.user_phones (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  phone_e164 text not null check (phone_e164 ~ '^\+\d{8,15}$'),
  status text not null default 'pending' check (status in ('pending', 'active', 'revoked')),
  proof_method text not null default 'whatsapp_code' check (proof_method in ('whatsapp_code')),
  -- `channel_sessions.id` do número que recebeu o código; histórico na troca de número.
  verified_session_id uuid,
  verified_at timestamptz,
  approved_at timestamptz,
  revoked_at timestamptz,
  revoked_reason text,
  created_by_user_id uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- Coerência dos carimbos por estado. `verified_at` NÃO é preenchido no ato 2:
  -- só a aprovação (ato 3) prova a posse do número, e a tela não pode achar que
  -- um pending já está verificado.
  constraint user_phones_status_coerente check (
    (status = 'pending' and verified_at is null and approved_at is null and revoked_at is null)
    or (status = 'active' and verified_at is not null and approved_at is not null and revoked_at is null)
    or (status = 'revoked' and revoked_at is not null)
  )
);

comment on table public.user_phones is
  'Telefone verificado de um usuário na organização. Nasce pending no ato 2; active só após aprovação in-app com MFA (ato 3). Não é fator de login.';
comment on column public.user_phones.verified_session_id is
  'channel_sessions.id do número que recebeu o código — a troca de número da organização não invalida o vínculo.';

-- Um número pertence a UMA pessoa por organização, em pending ou active. O
-- predicado `<> 'revoked'` (e não `= 'active'`) é o que impede duas entregas
-- concorrentes de criarem dois pending do mesmo número.
create unique index if not exists user_phones_numero_unico_por_org
  on public.user_phones (organization_id, phone_e164)
  where status <> 'revoked';

-- Um pending por usuário/org: receber de outro telefone revoga o anterior.
create unique index if not exists user_phones_um_pendente_por_usuario
  on public.user_phones (organization_id, user_id)
  where status = 'pending';

create index if not exists user_phones_org_phone_idx
  on public.user_phones (organization_id, phone_e164);

create index if not exists user_phones_org_user_idx
  on public.user_phones (organization_id, user_id, status);

alter table public.user_phones enable row level security;

revoke all on table public.user_phones from anon;
revoke all on table public.user_phones from authenticated;
grant select on table public.user_phones to authenticated;
grant all on table public.user_phones to service_role;

drop policy if exists "user_phones_select_own" on public.user_phones;
create policy "user_phones_select_own" on public.user_phones
  for select to authenticated
  using (
    user_id = auth.uid()
    and organization_id in (select public.fn_user_org_ids())
  );

drop trigger if exists user_phones_updated_at on public.user_phones;
create trigger user_phones_updated_at
  before update on public.user_phones
  for each row execute function public.fn_set_updated_at();
