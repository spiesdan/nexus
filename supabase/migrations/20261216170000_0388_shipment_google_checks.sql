-- ============================================================================
-- 0388 — CHECAGEM GOOGLE MAPS POR DESTINO DA CARGA
--
-- Regra do dono (16/12/2026): toda carga passa por checagem de nome+endereço
-- no Google Maps antes de sair para a rua. Esta tabela guarda a evidência por
-- (organização, carga, destino): status, o que foi consultado, o resultado, as
-- coordenadas do Google, a fonte/URL, a evidência (arquivo + sha256), quando e
-- por quem, e a justificativa explícita de exceção quando não há ficha ou
-- quando uma divergência foi aceita com decisão registrada.
--
-- O destino é `shipment_destinations` (0308), um por endereço; a checagem é
-- por carga porque o mesmo endereço pode aparecer em cargas diferentes e cada
-- liberação precisa da sua própria prova. `shipment_order_id` é o pedido de
-- referência (nullable em carga legada), e o índice único garante uma linha
-- por destino dentro da carga.
--
-- `versao` é o CAS da API: quem edita informa a versão lida e o UPDATE só
-- vence se a linha ainda estiver nela; uma escrita concorrente antiga recebe
-- 409 em vez de sobrescrever a checagem de outra pessoa.
-- ============================================================================

create table if not exists public.shipment_destination_google_checks (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  shipment_id uuid not null references public.shipments (id) on delete cascade,
  shipment_order_id uuid references public.shipment_orders (id) on delete set null,
  destination_id uuid not null references public.shipment_destinations (id) on delete cascade,

  status text not null default 'pendente'
    check (status in ('pendente', 'confirmado', 'divergente', 'sem_ficha_google', 'erro')),

  empresa_consultada text,
  endereco_consultado text,
  consulta text,
  resultado_nome text,
  latitude_google double precision,
  longitude_google double precision,
  fonte text,
  url_ref text,
  evidencia_path text,
  evidencia_sha256 text,
  checked_at timestamptz,
  checked_by text,
  justificativa_excecao text,
  criado_em timestamptz not null default now(),
  atualizado_em timestamptz not null default now(),
  versao integer not null default 1,

  -- `sem_ficha_google` só existe com justificativa/fallback escrito: sem isso
  -- virava sinônimo de "não procurei". A divergência aceita por decisão também
  -- carrega a justificativa; o gate lê a mesma regra.
  constraint shipment_destination_google_checks_sem_ficha_justificada
    check (
      status <> 'sem_ficha_google'
      or length(btrim(coalesce(justificativa_excecao, ''))) > 0
    ),
  constraint shipment_destination_google_checks_status_coords
    check (
      (latitude_google is null or latitude_google between -90 and 90)
      and (longitude_google is null or longitude_google between -180 and 180)
    ),
  constraint shipment_destination_google_checks_sha256_formato
    check (evidencia_sha256 is null or evidencia_sha256 ~ '^[a-f0-9]{64}$'),
  constraint shipment_destination_google_checks_versao_min
    check (versao >= 1),
  constraint shipment_destination_google_checks_org_shipment_destino_key
    unique (organization_id, shipment_id, destination_id)
);

-- A coluna `versao` precisa existir também em instalações que já tinham a
-- tabela de uma execução anterior da migration (idempotência do update).
alter table public.shipment_destination_google_checks
  add column if not exists versao integer not null default 1,
  add column if not exists criado_em timestamptz not null default now(),
  add column if not exists atualizado_em timestamptz not null default now();

create index if not exists shipment_destination_google_checks_org_status_idx
  on public.shipment_destination_google_checks (organization_id, status);

create index if not exists shipment_destination_google_checks_shipment_idx
  on public.shipment_destination_google_checks (organization_id, shipment_id);

create index if not exists shipment_destination_google_checks_destination_idx
  on public.shipment_destination_google_checks (destination_id);

alter table public.shipment_destination_google_checks enable row level security;

drop policy if exists shipment_destination_google_checks_select on public.shipment_destination_google_checks;
create policy shipment_destination_google_checks_select on public.shipment_destination_google_checks
  for select using (
    public.fn_is_platform_admin()
    or organization_id in (select public.fn_user_org_ids())
  );

drop policy if exists shipment_destination_google_checks_insert on public.shipment_destination_google_checks;
create policy shipment_destination_google_checks_insert on public.shipment_destination_google_checks
  for insert with check (
    public.fn_is_platform_admin()
    or (
      organization_id in (select public.fn_user_org_ids())
      and public.fn_role_at_least(organization_id, 'agent')
    )
  );

drop policy if exists shipment_destination_google_checks_update on public.shipment_destination_google_checks;
create policy shipment_destination_google_checks_update on public.shipment_destination_google_checks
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

-- Sem delete por papel: a checagem de uma carga liberada é histórico.
revoke all on public.shipment_destination_google_checks from public, anon;
grant select, insert, update on public.shipment_destination_google_checks to authenticated;
grant all on public.shipment_destination_google_checks to service_role;

comment on table public.shipment_destination_google_checks is
  'Checagem Google Maps por destino da carga (0388): evidência e status que liberam a carga para em_rota. Uma linha por (organização, carga, destino); escrita agent+ via API com CAS em versao.';

comment on column public.shipment_destination_google_checks.status is
  'pendente | confirmado | divergente | sem_ficha_google | erro. O gate aceita confirmado e sem_ficha_google (com justificativa); divergente/erro só passam com justificativa_excecao registrada.';

comment on column public.shipment_destination_google_checks.versao is
  'Controle de concorrência otimista (CAS): cada UPDATE exige a versão lida e grava versao+1.';

comment on column public.shipment_destination_google_checks.justificativa_excecao is
  'Justificativa explícita para sem_ficha_google ou para aceitar divergente/erro com decisão registrada.';

notify pgrst, 'reload schema';
