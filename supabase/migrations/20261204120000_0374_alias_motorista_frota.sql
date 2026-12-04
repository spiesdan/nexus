-- 0374 — ALIAS DE MOTORISTA DA FROTA (P1-4).
--
-- A Expedição grava `shipments.motorista_nome` como texto livre; a Frota tem a
-- entidade canônica. O resultado medido: 14 grafias para poucos motoristas
-- ("BILL", "GABRIEL -JB", "canoinhas"), e o filtro por pessoa não acha a carga.
--
-- Decisão de modelo (fechada): NÃO se cria trigger nem coluna normalizada em
-- `shipments`. A leitura agrupa `shipments.motorista_nome` com índice por
-- `(organization_id, motorista_nome)` e LIMIT; o de-para explícito mora aqui.
-- A chave normalizada só AGRUPA — a decisão de vincular é humana e nenhuma
-- linha de `shipments`/`fleet_drivers` é reescrita.
--
-- `driver_id` NULLABLE de propósito: uma linha com driver_id NULL é uma grafia
-- IGNORADA pelo operador ("mantém legado"). A unique por chave garante uma
-- decisão por grafia; o GET exclui da lista toda chave que tem linha aqui.
--
-- Idempotente: roda em install (baseline) e em update (migration).

-- ─── A chave canônica, a MESMA do TS (lib/frota/grafia.ts) ───────────────────
--
-- trim → espaços colapsados → minúsculas → sem acento → pontuação vira espaço.
-- Imutável e sem dependência de extensão: `unaccent` não é piso do produto, e
-- `translate` cobre o vocabulário pt-BR que o cadastro usa.
create or replace function public.fn_frota_chave_grafia(p_grafia text)
returns text
language sql
immutable
as $$
  select btrim(
    regexp_replace(
      regexp_replace(
        lower(
          translate(
            btrim(coalesce(p_grafia, '')),
            'áàâãäéèêëíìîïóòôõöúùûüçÁÀÂÃÄÉÈÊËÍÌÎÏÓÒÔÕÖÚÙÛÜÇ',
            'aaaaaeeeeiiiiooooouuuucAAAAAEEEEIIIIOOOOOUUUUC'
          )
        ),
        '[^a-z0-9]+', ' ', 'g'
      ),
      '[[:space:]]+', ' ', 'g'
    )
  )
$$;

comment on function public.fn_frota_chave_grafia(text) is
  'Chave de comparação de grafia de motorista (P1-4): trim, espaços, caixa, acento e pontuação. Só agrupa; não funde cadastros.';

-- ─── A tabela do de-para ─────────────────────────────────────────────────────
create table if not exists public.fleet_driver_aliases (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  -- NULL = grafia ignorada (mantém legado); preenchido = vinculada ao motorista.
  driver_id uuid,
  grafia text not null,
  chave_normalizada text not null,
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- A FK composta impede um alias da org A apontar para motorista da org B mesmo
-- por PostgREST direto (a rota também valida, mas defesa em profundidade).
create unique index if not exists fleet_drivers_org_id_uidx
  on public.fleet_drivers (organization_id, id);

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'fleet_driver_aliases_driver_fkey'
  ) then
    alter table public.fleet_driver_aliases
      add constraint fleet_driver_aliases_driver_fkey
      foreign key (organization_id, driver_id)
      references public.fleet_drivers (organization_id, id)
      on delete cascade;
  end if;
end $$;

create unique index if not exists fleet_driver_aliases_org_chave_key
  on public.fleet_driver_aliases (organization_id, chave_normalizada);

create index if not exists fleet_driver_aliases_org_driver_idx
  on public.fleet_driver_aliases (organization_id, driver_id);

-- O índice que sustenta o agrupamento das grafias não vinculadas. Parcial
-- porque linha sem motorista_nome não entra na leitura.
create index if not exists shipments_org_motorista_nome_idx
  on public.shipments (organization_id, motorista_nome) include (created_at)
  where motorista_nome is not null;

alter table public.fleet_driver_aliases enable row level security;

drop policy if exists "fleet_driver_aliases_select" on public.fleet_driver_aliases;
create policy "fleet_driver_aliases_select" on public.fleet_driver_aliases
  for select using (
    public.fn_is_platform_admin()
    or organization_id in (select public.fn_user_org_ids())
  );

drop policy if exists "fleet_driver_aliases_insert" on public.fleet_driver_aliases;
create policy "fleet_driver_aliases_insert" on public.fleet_driver_aliases
  for insert with check (
    public.fn_is_platform_admin()
    or (
      organization_id in (select public.fn_user_org_ids())
      and public.fn_role_at_least(organization_id, 'manager')
    )
  );

drop policy if exists "fleet_driver_aliases_update" on public.fleet_driver_aliases;
create policy "fleet_driver_aliases_update" on public.fleet_driver_aliases
  for update using (
    public.fn_is_platform_admin()
    or (
      organization_id in (select public.fn_user_org_ids())
      and public.fn_role_at_least(organization_id, 'manager')
    )
  )
  with check (
    public.fn_is_platform_admin()
    or (
      organization_id in (select public.fn_user_org_ids())
      and public.fn_role_at_least(organization_id, 'manager')
    )
  );

drop policy if exists "fleet_driver_aliases_delete" on public.fleet_driver_aliases;
create policy "fleet_driver_aliases_delete" on public.fleet_driver_aliases
  for delete using (
    public.fn_is_platform_admin()
    or (
      organization_id in (select public.fn_user_org_ids())
      and public.fn_role_at_least(organization_id, 'manager')
    )
  );

revoke all on public.fleet_driver_aliases from anon;
revoke all on public.fleet_driver_aliases from authenticated;
grant select, insert, update, delete on public.fleet_driver_aliases to authenticated;
grant all on public.fleet_driver_aliases to service_role;

comment on table public.fleet_driver_aliases is
  'P1-4: de-para humano entre a grafia de shipments.motorista_nome e o motorista canônico da Frota. driver_id NULL = grafia ignorada (mantém legado). Nenhuma carga ou motorista é reescrito.';

-- ─── As grafias não vinculadas, agrupadas e limitadas ─────────────────────────
--
-- SECURITY DEFINER com guarda explícita de membership (`fn_role_at_least`), não
-- INVOKER: com a policy de `shipments` avaliando `fn_role_at_least` por linha,
-- 10 mil cargas custavam ~800 ms. A guarda faz a mesma pergunta uma vez por
-- chamada; `p_org` continua sendo o escopo. A exclusão cobre (1) chave que já
-- tem decisão (vinculada OU ignorada) e (2) grafia que já é o nome canônico de
-- um motorista — essa não é variação, é o cadastro.
create or replace function public.fn_frota_grafias_nao_vinculadas(
  p_org uuid,
  p_limite int default 50
)
returns table (
  grafia text,
  chave_normalizada text,
  contagem bigint,
  ultima_vez timestamptz
)
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
begin
  -- SECURITY DEFINER de propósito: a policy de `shipments` chama
  -- `fn_role_at_least` por linha e transformava 10 mil cargas em ~800 ms. A
  -- guarda abaixo faz a MESMA pergunta uma vez por chamada; `p_org` continua
  -- estreitando o que o chamador já poderia ler. service_role é o cron.
  if coalesce(auth.jwt() ->> 'role', '') <> 'service_role'
     and not public.fn_is_platform_admin()
     and not public.fn_role_at_least(p_org, 'viewer') then
    raise exception 'sem_acesso' using errcode = '42501';
  end if;

  return query
    with g as (
      -- Agrupa o texto CRU primeiro: a normalização roda 14 vezes (uma por
      -- grafia), não uma por carga. O índice (org, motorista_nome) INCLUDE
      -- (created_at) serve a contagem/max como Index Only Scan.
      select s.motorista_nome as grafia,
             count(*)::bigint as contagem,
             max(s.created_at) as ultima_vez
        from public.shipments s
       where s.organization_id = p_org
         and s.motorista_nome is not null
         and btrim(s.motorista_nome) <> ''
       group by s.motorista_nome
    )
    select g.grafia,
           public.fn_frota_chave_grafia(g.grafia) as chave_normalizada,
           g.contagem,
           g.ultima_vez
      from g
     where not exists (
             select 1
               from public.fleet_driver_aliases a
              where a.organization_id = p_org
                and a.chave_normalizada = public.fn_frota_chave_grafia(g.grafia)
           )
       and not exists (
             select 1
               from public.fleet_drivers d
              where d.organization_id = p_org
                and public.fn_frota_chave_grafia(d.nome) = public.fn_frota_chave_grafia(g.grafia)
           )
     order by g.contagem desc, g.ultima_vez desc, g.grafia
     limit least(greatest(coalesce(p_limite, 50), 1), 200);
end
$$;

comment on function public.fn_frota_grafias_nao_vinculadas(uuid, int) is
  'P1-4: grafias de shipments.motorista_nome sem de-para e sem nome canônico equivalente, com contagem e última carga. SECURITY DEFINER com guarda de membership por chamada; índice (organization_id, motorista_nome) INCLUDE (created_at); limitada (default 50, teto 200).';

revoke all on function public.fn_frota_grafias_nao_vinculadas(uuid, int) from public;
revoke all on function public.fn_frota_grafias_nao_vinculadas(uuid, int) from anon;
grant execute on function public.fn_frota_grafias_nao_vinculadas(uuid, int) to authenticated;
grant execute on function public.fn_frota_grafias_nao_vinculadas(uuid, int) to service_role;
