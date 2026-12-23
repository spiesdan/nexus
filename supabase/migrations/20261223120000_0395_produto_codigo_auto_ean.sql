-- ============================================================================
-- 0395 — EAN/GTIN no catálogo + código automático `P-000001` por organização
--
-- O cadastro de produto passa a aceitar `ean` opcional (GTIN-8/12/13/14,
-- normalizado para dígitos e validado pelo dígito verificador na aplicação) e
-- a gerar `codigo` no servidor quando omitido no POST. `codigo` continua sendo
-- a identidade única por organização e NÃO muda no PATCH.
--
-- `catalog_product_counters` guarda o sequencial por organização (mesmo molde
-- de `commercial_order_counters`): o próximo código é `P-` + 6 dígitos, nunca
-- reutilizado. A tabela é service-role-only (sem policy/grant para anon ou
-- authenticated); o único escritor é `fn_proximo_codigo_produto`, que confere
-- membership/plataforma/service_role antes de avançar e pula códigos `P-xxxxxx`
-- já cadastrados (legado/API explícita). O índice único
-- `catalog_products_org_codigo_key` continua sendo a fonte de verdade.
--
-- Aditiva, sem backfill: produção tem 0 EAN e nenhum código `P-XXXXXX` hoje.
-- Importação (planilha/Mercos) não passa por esta geração: mantém a identidade
-- atual (código da planilha ou nome).
-- ============================================================================

alter table public.catalog_products add column if not exists ean text;

alter table public.catalog_products
  drop constraint if exists catalog_products_ean_formato;
alter table public.catalog_products
  add constraint catalog_products_ean_formato
  check (
    ean is null
    or ean ~ '^([0-9]{8}|[0-9]{12}|[0-9]{13}|[0-9]{14})$'
  );

create unique index if not exists catalog_products_org_ean_key
  on public.catalog_products (organization_id, ean)
  where ean is not null;

create table if not exists public.catalog_product_counters (
  organization_id uuid primary key references public.organizations (id) on delete cascade,
  ultimo_numero integer not null default 0,
  updated_at timestamptz not null default now(),
  constraint catalog_product_counters_ultimo_nao_negativo check (ultimo_numero >= 0)
);

alter table public.catalog_product_counters enable row level security;

-- Sem policy: leitura/escrita só pelo servidor (service_role). O RPC definer
-- abaixo escreve como dono e confere a organização do chamador.
revoke all on table public.catalog_product_counters from public;
revoke all on table public.catalog_product_counters from anon;
revoke all on table public.catalog_product_counters from authenticated;
grant select, insert, update, delete on table public.catalog_product_counters to service_role;

create or replace function public.fn_proximo_codigo_produto(p_org uuid)
returns text
  language plpgsql
  security definer
  set search_path to 'public', 'pg_temp'
as $$
declare
  v_numero integer;
  v_codigo text;
begin
  if p_org is null
     or (
       (auth.jwt() ->> 'role') is distinct from 'service_role'
       and not exists (select 1 from public.fn_user_org_ids() where fn_user_org_ids = p_org)
       and not public.fn_is_platform_admin()
     ) then
    raise exception 'produto_codigo_org_invalida' using errcode = '42501';
  end if;

  loop
    insert into public.catalog_product_counters (organization_id, ultimo_numero, updated_at)
    values (p_org, 1, now())
    on conflict (organization_id)
    do update set ultimo_numero = public.catalog_product_counters.ultimo_numero + 1,
                  updated_at = now()
    returning ultimo_numero into v_numero;

    v_codigo := 'P-' || case
      when v_numero < 1000000 then lpad(v_numero::text, 6, '0')
      else v_numero::text
    end;

    exit when not exists (
      select 1 from public.catalog_products cp
       where cp.organization_id = p_org
         and cp.codigo = v_codigo
    );
  end loop;

  return v_codigo;
end;
$$;

alter function public.fn_proximo_codigo_produto(uuid) owner to postgres;

revoke execute on function public.fn_proximo_codigo_produto(uuid) from public, anon;
grant execute on function public.fn_proximo_codigo_produto(uuid) to authenticated, service_role;

comment on table public.catalog_product_counters is
  'Sequencial por organização do código automático de produto (P-000001...). Service-role-only; avança só por fn_proximo_codigo_produto.';
comment on column public.catalog_products.ean is
  'EAN/GTIN do produto (só dígitos; 8, 12, 13 ou 14 com dígito verificador na aplicação). Único por organização quando preenchido.';
comment on function public.fn_proximo_codigo_produto(uuid) is
  'Avança atomicamente o contador de códigos de produto da org e devolve P-000001...; confere membership/plataforma/service_role e pula código já existente no catálogo.';

notify pgrst, 'reload schema';
