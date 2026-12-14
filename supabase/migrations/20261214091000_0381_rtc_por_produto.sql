-- ============================================================================
-- 0381 — RTC por produto: CST e cClassTrib do item
--
-- O cClassTrib é da OPERAÇÃO/produto, não da empresa: um item de higiene e
-- limpeza pode ter redução de 60% (200035) e outro não (000001), e os dois
-- convivem na mesma nota. A coluna por organização (0380) fica como padrão;
-- estas duas vencem quando preenchidas.
--
-- Sem default: produto sem classificação continua usando o padrão da empresa,
-- e produto sem nenhum dos dois não inventa código — a nota de 2027 sai sem o
-- grupo (sem crédito) em vez de com classificação chutada.
-- ============================================================================

alter table public.catalog_products
  add column if not exists cst_ibscbs text,
  add column if not exists cclass_trib text;

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'catalog_products_cst_ibscbs_formato'
  ) then
    alter table public.catalog_products
      add constraint catalog_products_cst_ibscbs_formato
      check (cst_ibscbs is null or cst_ibscbs ~ '^[0-9]{3}$');
  end if;

  if not exists (
    select 1 from pg_constraint where conname = 'catalog_products_cclass_trib_formato'
  ) then
    alter table public.catalog_products
      add constraint catalog_products_cclass_trib_formato
      check (cclass_trib is null or cclass_trib ~ '^[0-9]{6}$');
  end if;

  -- Os três primeiros dígitos do cClassTrib são o CST (IT 2025.002). Par que
  -- não combina é rejeição 1024 na SEFAZ; o banco recusa antes. Um dos dois
  -- sozinho continua válido: o item pode sobrescrever só a classificação e
  -- herdar o resto do padrão da empresa.
  if not exists (
    select 1 from pg_constraint where conname = 'catalog_products_cst_cclasstrib_coerentes'
  ) then
    alter table public.catalog_products
      add constraint catalog_products_cst_cclasstrib_coerentes
      check (
        cst_ibscbs is null
        or cclass_trib is null
        or left(cclass_trib, 3) = cst_ibscbs
      );
  end if;
end
$$;

comment on column public.catalog_products.cst_ibscbs is
  'CST do IBS/CBS do item (3 dígitos). Nulo = usa o padrão da configuração fiscal.';
comment on column public.catalog_products.cclass_trib is
  'cClassTrib do IBS/CBS do item (6 dígitos). Nulo = usa o padrão da configuração fiscal.';

notify pgrst, 'reload schema';
