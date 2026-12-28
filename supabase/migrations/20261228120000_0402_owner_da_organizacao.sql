-- ============================================================================
-- 0402 — Dono da organização (Gerência · Fase 1)
--
-- O dono do CNPJ é uma identidade distinta do papel `admin`: `organizations.owner_user_id`
-- aponta para o usuário responsável (auth.users), preenchido por backfill idempotente
-- (created_by admin ativo e não platform_admin; senão o admin ativo não-platform mais
-- antigo; senão NULL — fail-closed, sem auto-promoção). A função `fn_is_org_owner(p_org)`
-- compara auth.uid() com o dono; platform_admin não tem bypass. Trigger em
-- `user_organizations` impede rebaixar, revogar ou apagar a membership do dono (backstop
-- para qualquer handler/service role). Nenhuma policy nova de dado de negócio nesta fase.
--
-- Aditiva e idempotente; roda em install (baseline) e update (migration). O apêndice no
-- baseline entra ANTES da varredura anon (cria função).
-- ============================================================================

alter table public.organizations
  add column if not exists owner_user_id uuid null;

-- FK sem SET NULL: apagar o usuário dono em auth.users NÃO pode zerar o dono
-- em silêncio; RESTRICT obriga a transferir o dono antes (caminho controlado).
alter table public.organizations
  drop constraint if exists organizations_owner_user_id_fkey;
alter table public.organizations
  add constraint organizations_owner_user_id_fkey
  foreign key (owner_user_id) references auth.users (id) on delete restrict;

comment on column public.organizations.owner_user_id is
  'Dono do CNPJ (Gerência Fase 1): auth.users.id do responsável; backfill idempotente, nunca platform_admin; NULL = sem dono (fail-closed); FK on delete restrict e trigger fn_guard_org_owner_change.';

-- Backfill idempotente (só onde owner_user_id é NULL):
--   1) organizations.created_by se for admin ativo da própria org e não platform_admin;
--   2) senão o admin ativo não-platform mais antigo (created_at, desempate id);
--   3) sem admin ativo elegível → continua NULL.
with ativos as (
  select uo.organization_id, uo.user_id, uo.created_at, uo.id
  from public.user_organizations uo
  where uo.role = 'admin'
    and uo.revoked_at is null
    and not exists (
      select 1 from public.platform_admins pa
      where pa.user_id = uo.user_id and pa.revoked_at is null
    )
),
escolhido as (
  select distinct on (o.id)
    o.id as organization_id,
    coalesce(
      (select a.user_id from ativos a
        where a.organization_id = o.id and a.user_id = o.created_by
        limit 1),
      (select a.user_id from ativos a
        where a.organization_id = o.id
        order by a.created_at asc, a.user_id asc
        limit 1)
    ) as user_id
  from public.organizations o
  where o.owner_user_id is null
)
update public.organizations o
set owner_user_id = e.user_id
from escolhido e
where e.organization_id = o.id
  and e.user_id is not null;

create or replace function public.fn_is_org_owner(p_org uuid)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1
    from public.organizations o
    where o.id = p_org
      and o.owner_user_id is not null
      and o.owner_user_id = auth.uid()
  );
$$;

comment on function public.fn_is_org_owner(uuid) is
  'Dono do CNPJ (Gerência Fase 1): true somente quando auth.uid() = organizations.owner_user_id da org; platform_admin/service_role (auth.uid() null) → false; fail-closed.';

create or replace function public.fn_guard_org_owner_membership()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_old_owner uuid;
  v_new_owner uuid;
begin
  if tg_op = 'DELETE' then
    select o.owner_user_id into v_old_owner
    from public.organizations o
    where o.id = old.organization_id;

    if v_old_owner is not null and old.user_id = v_old_owner then
      raise exception 'owner_membership_protected: o responsável da organização não pode ser removido.'
        using errcode = '23514';
    end if;
    return old;
  end if;

  -- SEG-1409-01: olha o dono da organização de ORIGEM e da de DESTINO. Mover
  -- a membership do dono para outra org (mesmo sendo admin de ambas, ou via
  -- service_role) fica bloqueado; o dono da origem continua protegido contra
  -- rebaixamento/revogação mesmo que o UPDATE troque organization_id/user_id.
  select o.owner_user_id into v_old_owner
  from public.organizations o
  where o.id = old.organization_id;

  select o.owner_user_id into v_new_owner
  from public.organizations o
  where o.id = new.organization_id;

  if (v_old_owner is not null and (old.user_id = v_old_owner or new.user_id = v_old_owner))
     or (v_new_owner is not null and (old.user_id = v_new_owner or new.user_id = v_new_owner)) then
    if new.organization_id <> old.organization_id or new.user_id <> old.user_id then
      raise exception 'owner_membership_protected: o vínculo do responsável da organização não pode ser movido.'
        using errcode = '23514';
    end if;
    if new.role <> 'admin' then
      raise exception 'owner_membership_protected: o responsável da organização não pode ser rebaixado.'
        using errcode = '23514';
    end if;
    if new.revoked_at is not null and new.revoked_at is distinct from old.revoked_at then
      raise exception 'owner_membership_protected: o responsável da organização não pode ser revogado.'
        using errcode = '23514';
    end if;
  end if;

  return new;
end;
$$;

comment on function public.fn_guard_org_owner_membership() is
  'Backstop da Gerência Fase 1: bloqueia rebaixar (role<>admin), revogar (revoked_at) ou apagar a membership do dono de organizations.owner_user_id, inclusive service_role.';

drop trigger if exists trg_guard_org_owner_membership on public.user_organizations;
create trigger trg_guard_org_owner_membership
  before update or delete on public.user_organizations
  for each row execute function public.fn_guard_org_owner_membership();

create or replace function public.fn_guard_org_owner_change()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  -- INSERT: não nasce org já com dono fora do papel postgres (platform_admin
  -- via PostgREST/authenticated e service_role não podem criar org como dona).
  if tg_op = 'INSERT' then
    if new.owner_user_id is not null and current_user <> 'postgres' then
      raise exception 'owner_user_change_protected: organizations.owner_user_id só é gravado pelo caminho controlado da Gerência.'
        using errcode = '23514';
    end if;
    return new;
  end if;

  if new.owner_user_id is distinct from old.owner_user_id then
    -- Só o papel postgres (migration/backfill e futura RPC SECURITY DEFINER da
    -- transferência 1b) muda o dono. platform_admin (authenticated) e
    -- service_role são bloqueados: não existe troca direta via PostgREST/RLS.
    if current_user <> 'postgres' then
      raise exception 'owner_user_change_protected: organizations.owner_user_id só muda pelo caminho controlado da Gerência.'
        using errcode = '23514';
    end if;
  end if;
  return new;
end;
$$;

comment on function public.fn_guard_org_owner_change() is
  'Guarda do dono (Gerência Fase 1): bloqueia INSERT com owner_user_id não nulo e UPDATE de organizations.owner_user_id fora do papel postgres (migration/backfill ou futura RPC SECURITY DEFINER da transferência 1b), inclusive platform_admin via RLS e service_role.';

drop trigger if exists trg_guard_org_owner_change on public.organizations;
create trigger trg_guard_org_owner_change
  before insert or update on public.organizations
  for each row execute function public.fn_guard_org_owner_change();

revoke all on function public.fn_is_org_owner(uuid) from public, anon;
grant execute on function public.fn_is_org_owner(uuid) to authenticated;
grant execute on function public.fn_is_org_owner(uuid) to service_role;

revoke all on function public.fn_guard_org_owner_membership() from public, anon, authenticated;
revoke all on function public.fn_guard_org_owner_change() from public, anon, authenticated;
