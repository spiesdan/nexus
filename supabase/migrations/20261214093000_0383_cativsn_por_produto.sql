-- ============================================================================
-- 0383 — cAtivSN por item
--
-- O leiaute põe o `cAtivSN` dentro do `gTribSN` de CADA item, e uma nota pode
-- ter mercadoria (01) e item não tributável (90) ao mesmo tempo. A coluna da
-- configuração (0380) continua sendo o padrão; esta vence quando preenchida.
--
-- Só formato no banco: 05–09 são códigos de SERVIÇO e não se aplicam a NF-e de
-- mercadoria — a recusa com mensagem para quem preenche é da aplicação, porque
-- depende do contexto (item ou organização) para nomear o campo.
--
-- Sem default e sem backfill: produto sem código herda o da empresa.
-- ============================================================================

alter table public.catalog_products
  add column if not exists cativsn text;

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'catalog_products_cativsn_formato'
  ) then
    alter table public.catalog_products
      add constraint catalog_products_cativsn_formato
      check (cativsn is null or cativsn ~ '^[0-9]{2}$');
  end if;
end
$$;

comment on column public.catalog_products.cativsn is
  'cAtivSN do item (2 dígitos, NT 2026.005). Nulo = usa o da configuração fiscal.';

notify pgrst, 'reload schema';
