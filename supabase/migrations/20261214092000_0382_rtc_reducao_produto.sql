-- ============================================================================
-- 0382 — RTC: redução de alíquota no item (IBS/CBS do regime regular)
--
-- O `cClassTrib` diz que a operação tem redução (200035: 60% no IBS e na CBS,
-- art. 136 da LC 214/2025), mas o percentual não se deduz do código: a nota
-- precisa informá-lo (`gRed/pRedAliq`) para o destinatário calcular o crédito.
--
-- As colunas são OPCIONAIS e sem default. Item sem redução fica nulo, e a nota
-- não escreve o grupo `gRed` — que é o correto para tributação integral.
--
-- Por que no produto e não na configuração: a redução é da OPERAÇÃO/produto.
-- Numa mesma nota convivem item de higiene com 60% e item comum sem redução;
-- um percentual único por empresa aplicaria redução a quem não tem.
--
-- No Simples puro (`rtc_modo = 'simples'`) estas colunas não são usadas: o
-- IBS/CBS da nota é a alíquota efetiva do DAS (`gTribSN`), que já embute a
-- partilha. Elas existem para o modo `regular`.
-- ============================================================================

alter table public.catalog_products
  add column if not exists p_red_ibs numeric(5, 2),
  add column if not exists p_red_cbs numeric(5, 2);

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'catalog_products_p_red_ibs_faixa'
  ) then
    alter table public.catalog_products
      add constraint catalog_products_p_red_ibs_faixa
      check (p_red_ibs is null or (p_red_ibs >= 0 and p_red_ibs < 100));
  end if;

  if not exists (
    select 1 from pg_constraint where conname = 'catalog_products_p_red_cbs_faixa'
  ) then
    alter table public.catalog_products
      add constraint catalog_products_p_red_cbs_faixa
      check (p_red_cbs is null or (p_red_cbs >= 0 and p_red_cbs < 100));
  end if;
end
$$;

comment on column public.catalog_products.p_red_ibs is
  'Percentual de redução da alíquota do IBS no item (0-99,99). Nulo = sem redução.';
comment on column public.catalog_products.p_red_cbs is
  'Percentual de redução da alíquota da CBS no item (0-99,99). Nulo = sem redução.';

notify pgrst, 'reload schema';
