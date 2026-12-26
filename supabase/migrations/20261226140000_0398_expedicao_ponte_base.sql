-- ============================================================================
-- 0398 — Ponte MIT da Expedição (P1): conexão por org, correspondência de IDs,
--        endpoints de webhook, inbox idempotente e outbox.
--
-- ─── POR QUE ESTA MIGRATION EXISTE ─────────────────────────────────────────
--
-- A nova aba Expedição usa a zona AGPL (Fleetbase/Fleet-Ops) como domínio e o
-- Nexus MIT como BFF/ponte, única porta para a UI. O P1 precisa do estado
-- mínimo no Postgres do Nexus para operar essa fronteira com tenancy T1+T3:
--
--   1. `expedicao_conexoes`: uma company Fleetbase por organização Nexus
--      (unique nos dois lados), origem HTTP opcional por org (gatilho T2 sem
--      reescrever contrato) e credencial por org CIFRADA no app (AES-256-GCM
--      com AAD = organization_id), nunca em texto claro. A chave fica fora do
--      banco (env do servidor).
--   2. `expedicao_correspondencia`: mapa `nexus_id <-> fleetbase_id` por
--      entidade (A-04), único nos dois sentidos dentro da org. Leitura pelo
--      membro da org via RLS; escrita só service role (BFF).
--   3. `expedicao_webhook_endpoints`: endpoint de ingress dedicado por org+modo
--      (C-05). Guarda só o SHA-256 do token opaco da rota e o segredo HMAC
--      cifrado no app (mesma cifra/AAD da org). Gestão só BFF/service role.
--   4. `expedicao_webhook_inbox`: idempotência `(organization_id, event_id)`
--      com hash do payload para detectar o mesmo evento com corpo diferente;
--      estado para retry/dead-letter. Sem PII: só id/tipo/hash/status.
--   5. `expedicao_outbox`: envio idempotente BFF→base por
--      `(organization_id, idempotency_key)` com retry/dead-letter.
--
-- ─── RLS E GRANTS ──────────────────────────────────────────────────────────
--
-- Todas as tabelas nascem com RLS ligada. Só `expedicao_correspondencia` tem
-- leitura para `authenticated` (policy por `fn_user_org_ids()` — motorista
-- fica fora); as demais não têm grant nem policy para anon/authenticated:
-- conexão/segredo/inbox/outbox são exclusivos do BFF via service role, com
-- filtro explícito de `organization_id`. Nenhuma função nova é criada, então
-- não há EXECUTE novo para revogar. Idempotente: roda em install e update.
-- ============================================================================

-- ─── 1. Conexão por organização ────────────────────────────────────────────
create table if not exists public.expedicao_conexoes (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  company_uuid uuid not null,
  origem_url text,
  ativa boolean not null default false,
  credencial_cifrada bytea,
  credencial_iv bytea,
  credencial_tag bytea,
  credencial_kid text,
  credencial_ultimos4 text,
  credencial_rotacionada_em timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint expedicao_conexoes_organization_id_key unique (organization_id),
  constraint expedicao_conexoes_company_uuid_key unique (company_uuid),
  constraint expedicao_conexoes_origem_url_check check (
    origem_url is null
    or (
      char_length(origem_url) between 8 and 500
      and origem_url ~ '^https://[^[:space:]@]+$'
    )
  ),
  constraint expedicao_conexoes_credencial_completa check (
    (credencial_cifrada is null
      and credencial_iv is null
      and credencial_tag is null
      and credencial_kid is null
      and credencial_ultimos4 is null)
    or (credencial_cifrada is not null
      and octet_length(credencial_cifrada) between 8 and 8192
      and octet_length(credencial_iv) = 12
      and octet_length(credencial_tag) = 16
      and credencial_kid is not null
      and char_length(btrim(credencial_kid)) between 1 and 64
      and credencial_ultimos4 is not null
      and char_length(credencial_ultimos4) between 1 and 4)
  )
);

comment on table public.expedicao_conexoes is
  'Conexão BFF Nexus (MIT) x company Fleetbase da organização (0398/P1). Uma company por org; credencial por org cifrada no app (AES-256-GCM, AAD=organization_id, chave fora do banco); service role apenas.';
comment on column public.expedicao_conexoes.origem_url is
  'Origem HTTPS da zona para esta org (opcional). Exige https:// sem userinfo; ao usar no BFF, validar host/DNS e bloquear loopback/link-local/RFC1918/metadata (lib/expedicao-bff/origem.ts). Nulo = origem padrão do servidor; permite T2 por org sem mudar contrato.';
comment on column public.expedicao_conexoes.credencial_ultimos4 is
  'Últimos 4 caracteres da credencial, só para identificação na UI do BFF. Nunca o plaintext.';

create index if not exists expedicao_conexoes_ativa_idx
  on public.expedicao_conexoes (organization_id)
  where ativa;

alter table public.expedicao_conexoes enable row level security;

revoke all on table public.expedicao_conexoes from public, anon, authenticated;
grant select, insert, update, delete on table public.expedicao_conexoes to service_role;

drop trigger if exists trg_expedicao_conexoes_updated_at on public.expedicao_conexoes;
create trigger trg_expedicao_conexoes_updated_at
  before update on public.expedicao_conexoes
  for each row execute function public.fn_set_updated_at();

-- ─── 2. Correspondência Nexus <-> Fleetbase ────────────────────────────────
create table if not exists public.expedicao_correspondencia (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  entidade text not null,
  nexus_id text not null,
  fleetbase_id text not null,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  constraint expedicao_correspondencia_entidade_check check (
    entidade = any (array[
      'organizacao', 'usuario', 'papel', 'pedido_comercial', 'carga',
      'destino', 'comprovante', 'posicao', 'fechamento', 'veiculo', 'motorista'
    ]::text[])
  ),
  constraint expedicao_correspondencia_nexus_id_formato check (
    char_length(btrim(nexus_id)) between 1 and 200
  ),
  constraint expedicao_correspondencia_fleetbase_id_formato check (
    char_length(btrim(fleetbase_id)) between 1 and 200
  ),
  constraint expedicao_correspondencia_metadata_objeto check (
    jsonb_typeof(metadata) = 'object' and octet_length(metadata::text) <= 4096
  ),
  constraint expedicao_correspondencia_nexus_key
    unique (organization_id, entidade, nexus_id),
  constraint expedicao_correspondencia_fleetbase_key
    unique (organization_id, entidade, fleetbase_id)
);

comment on table public.expedicao_correspondencia is
  'Mapa nexus_id <-> fleetbase_id por organização e entidade (0398/P1, A-04). IDs textuais aceitam uuid, papéis e deep links; metadata guarda rótulo/número visível sem PII. Leitura pelo membro da org via RLS; escrita apenas service_role (BFF).';
comment on column public.expedicao_correspondencia.metadata is
  'Metadados mínimos da correspondência (ex.: número visível da carga/rota, rótulo). Objeto JSON <= 4 KiB; sem PII/segredo.';

create index if not exists expedicao_correspondencia_org_idx
  on public.expedicao_correspondencia (organization_id, entidade);

alter table public.expedicao_correspondencia enable row level security;

revoke all on table public.expedicao_correspondencia from public, anon, authenticated;
grant select on table public.expedicao_correspondencia to authenticated;
grant select, insert, update, delete on table public.expedicao_correspondencia to service_role;

drop policy if exists expedicao_correspondencia_select_org on public.expedicao_correspondencia;
create policy expedicao_correspondencia_select_org
  on public.expedicao_correspondencia
  for select
  using (organization_id in (select public.fn_user_org_ids()));

-- ─── 3. Endpoints de webhook (ingress dedicado por org+modo) ───────────────
create table if not exists public.expedicao_webhook_endpoints (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  modo text not null default 'teste',
  rota_token_hash text not null,
  ativo boolean not null default true,
  segredo_cifrado bytea not null,
  segredo_iv bytea not null,
  segredo_tag bytea not null,
  segredo_kid text not null,
  created_at timestamptz not null default now(),
  rotated_at timestamptz,
  updated_at timestamptz not null default now(),
  constraint expedicao_webhook_endpoints_modo_check check (modo = any (array['teste', 'live']::text[])),
  constraint expedicao_webhook_endpoints_org_modo_key unique (organization_id, modo),
  constraint expedicao_webhook_endpoints_rota_token_hash_key unique (rota_token_hash),
  constraint expedicao_webhook_endpoints_rota_hash_formato check (rota_token_hash ~ '^[0-9a-f]{64}$'),
  constraint expedicao_webhook_endpoints_segredo_formato check (
    octet_length(segredo_cifrado) between 8 and 8192
    and octet_length(segredo_iv) = 12
    and octet_length(segredo_tag) = 16
    and char_length(btrim(segredo_kid)) between 1 and 64
  ),
  constraint expedicao_webhook_endpoints_org_id_key unique (organization_id, id)
);

comment on table public.expedicao_webhook_endpoints is
  'Endpoint de webhook ingress por organização e modo (0398/P1, C-05). Só SHA-256 do token opaco da rota; segredo HMAC cifrado no app (AAD=organization_id). Gestão apenas service_role (BFF); nunca exposto ao cliente.';

create index if not exists expedicao_webhook_endpoints_org_ativo_idx
  on public.expedicao_webhook_endpoints (organization_id)
  where ativo;

alter table public.expedicao_webhook_endpoints enable row level security;

revoke all on table public.expedicao_webhook_endpoints from public, anon, authenticated;
grant select, insert, update, delete on table public.expedicao_webhook_endpoints to service_role;

drop trigger if exists trg_expedicao_webhook_endpoints_updated_at on public.expedicao_webhook_endpoints;
create trigger trg_expedicao_webhook_endpoints_updated_at
  before update on public.expedicao_webhook_endpoints
  for each row execute function public.fn_set_updated_at();

-- ─── 4. Inbox idempotente de webhooks ──────────────────────────────────────
create table if not exists public.expedicao_webhook_inbox (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  endpoint_id uuid not null,
  event_id text not null,
  event_type text not null default '',
  payload_hash text not null,
  status text not null default 'recebido',
  tentativas integer not null default 1,
  ultimo_erro text,
  recebido_em timestamptz not null default now(),
  processado_em timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint expedicao_webhook_inbox_org_event_key unique (organization_id, event_id),
  constraint expedicao_webhook_inbox_endpoint_fkey
    foreign key (organization_id, endpoint_id)
    references public.expedicao_webhook_endpoints (organization_id, id)
    on delete cascade,
  constraint expedicao_webhook_inbox_event_id_formato check (
    char_length(event_id) between 1 and 200 and event_id !~ '[[:space:]]'
  ),
  constraint expedicao_webhook_inbox_event_type_formato check (char_length(event_type) <= 200),
  constraint expedicao_webhook_inbox_payload_hash_formato check (payload_hash ~ '^[0-9a-f]{64}$'),
  constraint expedicao_webhook_inbox_status_check check (
    status = any (array['recebido', 'processado', 'falha', 'dead_letter', 'conflito']::text[])
  ),
  constraint expedicao_webhook_inbox_tentativas_check check (tentativas >= 1),
  constraint expedicao_webhook_inbox_erro_formato check (ultimo_erro is null or char_length(ultimo_erro) <= 500)
);

comment on table public.expedicao_webhook_inbox is
  'Inbox idempotente de webhooks base->BFF (0398/P1, C-05): unique (organization_id, event_id), hash do corpo para detectar conflito de payload, estado para retry/dead-letter. Sem PII; service role apenas.';

create index if not exists expedicao_webhook_inbox_org_status_idx
  on public.expedicao_webhook_inbox (organization_id, status, recebido_em);

alter table public.expedicao_webhook_inbox enable row level security;

revoke all on table public.expedicao_webhook_inbox from public, anon, authenticated;
grant select, insert, update, delete on table public.expedicao_webhook_inbox to service_role;

drop trigger if exists trg_expedicao_webhook_inbox_updated_at on public.expedicao_webhook_inbox;
create trigger trg_expedicao_webhook_inbox_updated_at
  before update on public.expedicao_webhook_inbox
  for each row execute function public.fn_set_updated_at();

-- ─── 5. Outbox idempotente BFF -> base ─────────────────────────────────────
create table if not exists public.expedicao_outbox (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  idempotency_key text not null,
  operacao text not null,
  payload jsonb not null default '{}'::jsonb,
  status text not null default 'pendente',
  tentativas integer not null default 0,
  proxima_tentativa_em timestamptz,
  ultimo_erro text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint expedicao_outbox_org_idem_key unique (organization_id, idempotency_key),
  constraint expedicao_outbox_idempotency_formato check (char_length(btrim(idempotency_key)) between 1 and 200),
  constraint expedicao_outbox_operacao_formato check (char_length(btrim(operacao)) between 1 and 120),
  constraint expedicao_outbox_payload_objeto check (jsonb_typeof(payload) = 'object'),
  constraint expedicao_outbox_payload_tamanho check (octet_length(payload::text) <= 65536),
  constraint expedicao_outbox_status_check check (
    status = any (array['pendente', 'enviado', 'falha', 'dead_letter']::text[])
  ),
  constraint expedicao_outbox_tentativas_check check (tentativas between 0 and 50),
  constraint expedicao_outbox_erro_formato check (ultimo_erro is null or char_length(ultimo_erro) <= 500)
);

comment on table public.expedicao_outbox is
  'Outbox idempotente BFF->base (0398/P1): unique (organization_id, idempotency_key), payload mínimo (ids/estado, sem PII), retry/dead-letter; service role apenas.';

create index if not exists expedicao_outbox_pendentes_idx
  on public.expedicao_outbox (status, proxima_tentativa_em)
  where status in ('pendente', 'falha');

alter table public.expedicao_outbox enable row level security;

revoke all on table public.expedicao_outbox from public, anon, authenticated;
grant select, insert, update, delete on table public.expedicao_outbox to service_role;

drop trigger if exists trg_expedicao_outbox_updated_at on public.expedicao_outbox;
create trigger trg_expedicao_outbox_updated_at
  before update on public.expedicao_outbox
  for each row execute function public.fn_set_updated_at();

notify pgrst, 'reload schema';
