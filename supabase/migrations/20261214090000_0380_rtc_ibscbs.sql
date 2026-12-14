-- ============================================================================
-- 0380 — RTC/IBS-CBS: configuração da reforma por organização
--
-- Sem estas colunas o emissor não tem de onde tirar `cAtivSN`, CST/cClassTrib
-- e a alíquota, e a nota de 2027 sai sem o grupo (é o que a guarda de data faz
-- hoje). As colunas existem para o contador PREENCHER — nenhuma tem default de
-- código ou de alíquota, porque alíquota inventada é tributo errado.
--
-- `rtc_modo`:
--   'simples' — Simples Nacional recolhendo IBS/CBS no DAS (gTribSN);
--   'regular' — Simples que optou pelo regime regular do IBS/CBS (gIBSCBS);
--   null      — não configurado: em 2026 a nota leva o grupo de teste; de
--               01/01/2027 em diante, sai SEM o grupo e com aviso.
--
-- ─── POR QUE A ALÍQUOTA DO SIMPLES NÃO MORA AQUI ──────────────────────────
--
-- No Simples Nacional puro a alíquota do IBS/CBS é a EFETIVA do mês: sai da
-- receita bruta acumulada (RBT12) e do anexo da atividade, e portanto MUDA
-- TODO MÊS — não é a alíquota de referência do regime regular. Guardá-la numa
-- coluna fixa da configuração congelaria o mês em que foi digitada e emitiria
-- tributo errado no mês seguinte.
--
-- Por isso ela vive em `fiscal_rtc_aliquotas_sn`, uma linha por competência,
-- com a alíquota efetiva do DAS, a partilha do ano e a memória de cálculo.
-- O emissor lê a linha do mês da nota; sem linha, a nota de 2027 sai sem o
-- grupo (sem crédito) em vez de com a alíquota do mês anterior.
-- ============================================================================

alter table public.fiscal_settings
  add column if not exists rtc_modo text,
  add column if not exists rtc_cativsn text,
  add column if not exists rtc_cst text,
  add column if not exists rtc_cclass_trib text,
  -- Só para `rtc_modo = 'regular'`: alíquotas do regime regular, que não
  -- dependem do faturamento da empresa.
  add column if not exists rtc_p_ibs_uf numeric(7, 4),
  add column if not exists rtc_p_ibs_mun numeric(7, 4),
  add column if not exists rtc_p_cbs numeric(7, 4);

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'fiscal_settings_rtc_modo_valido'
  ) then
    alter table public.fiscal_settings
      add constraint fiscal_settings_rtc_modo_valido
      check (rtc_modo is null or rtc_modo in ('simples', 'regular'));
  end if;

  if not exists (
    select 1 from pg_constraint where conname = 'fiscal_settings_rtc_cativsn_formato'
  ) then
    alter table public.fiscal_settings
      add constraint fiscal_settings_rtc_cativsn_formato
      check (rtc_cativsn is null or rtc_cativsn ~ '^[0-9]{2}$');
  end if;

  if not exists (
    select 1 from pg_constraint where conname = 'fiscal_settings_rtc_cst_formato'
  ) then
    alter table public.fiscal_settings
      add constraint fiscal_settings_rtc_cst_formato
      check (rtc_cst is null or rtc_cst ~ '^[0-9]{3}$');
  end if;

  if not exists (
    select 1 from pg_constraint where conname = 'fiscal_settings_rtc_cclasstrib_formato'
  ) then
    alter table public.fiscal_settings
      add constraint fiscal_settings_rtc_cclasstrib_formato
      check (rtc_cclass_trib is null or rtc_cclass_trib ~ '^[0-9]{6}$');
  end if;

  -- Configuração pela metade é pior que ausente: o modo ligado sem CST e
  -- cClassTrib não escreve o grupo e o cliente perde o crédito sem ninguém
  -- perceber. No Simples, o `cAtivSN` também é obrigatório (é ele que sai no
  -- item); no regime regular, as três alíquotas é que são obrigatórias.
  if not exists (
    select 1 from pg_constraint where conname = 'fiscal_settings_rtc_completo'
  ) then
    alter table public.fiscal_settings
      add constraint fiscal_settings_rtc_completo
      check (
        rtc_modo is null
        or (
          rtc_cst is not null
          and rtc_cclass_trib is not null
          and (rtc_modo <> 'simples' or rtc_cativsn is not null)
          and (
            rtc_modo <> 'regular'
            or (
              rtc_p_ibs_uf is not null
              and rtc_p_ibs_mun is not null
              and rtc_p_cbs is not null
            )
          )
        )
      );
  end if;
end
$$;

comment on column public.fiscal_settings.rtc_modo is
  'RTC/IBS-CBS: simples (DAS) | regular (regime regular) | null (não configurado).';
comment on column public.fiscal_settings.rtc_cativsn is
  'Código de atividade do Simples (NT 2026.005), hoje por organização.';
comment on column public.fiscal_settings.rtc_p_ibs_uf is
  'pIBSUF — alíquota do IBS estadual no regime regular (%).';
comment on column public.fiscal_settings.rtc_p_ibs_mun is
  'pIBSMun — alíquota do IBS municipal no regime regular (%).';
comment on column public.fiscal_settings.rtc_p_cbs is
  'pCBS — alíquota da CBS no regime regular (%).';

-- ─── Alíquota efetiva do Simples, por competência ──────────────────────────
-- Uma linha por (organização, mês). A alíquota do IBS/CBS no Simples puro é a
-- efetiva do DAS (RBT12 + anexo + faixa) VEZES a partilha do ano para cada
-- tributo: não é um número que se digite solto, e guardá-lo sem a memória
-- esconde de onde veio. As colunas `p_ibs_sn`/`p_cbs_sn` são geradas da
-- multiplicação, então não há como a linha carregar um valor que não fecha.
--
-- `fonte` diz de onde veio: 'rfb' quando a API da Receita responder, 'manual'
-- quando o contador digitou com a memória de cálculo em mãos. Nenhuma linha é
-- criada por default.
create table if not exists public.fiscal_rtc_aliquotas_sn (
  organization_id uuid not null references public.organizations(id) on delete cascade,
  -- Primeiro dia do mês de competência: 2027-01-01, 2027-02-01, ...
  competencia date not null,
  -- Alíquota efetiva do DAS no mês (RBT12 + anexo + faixa).
  aliquota_das numeric(7, 4) not null,
  anexo smallint,
  faixa smallint,
  -- Partilha do ano para cada tributo (% da alíquota efetiva do DAS).
  p_ibs_partilha numeric(7, 4) not null,
  p_cbs_partilha numeric(7, 4) not null,
  -- O que a nota lê. Gerado da multiplicação acima, arredondado a 4 casas.
  p_ibs_sn numeric(7, 4) generated always as
    (round(aliquota_das * p_ibs_partilha / 100, 4)) stored,
  p_cbs_sn numeric(7, 4) generated always as
    (round(aliquota_das * p_cbs_partilha / 100, 4)) stored,
  -- Memória de cálculo legível: "9,45% × 15,33% = 1,4487% (Anexo I, faixa 1)".
  -- Obrigatória: alíquota sem memória é o que este desenho quer impedir.
  memoria_calculo text not null,
  fonte text not null default 'manual',
  observacao text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (organization_id, competencia),
  constraint fiscal_rtc_aliquotas_sn_fonte_valida check (fonte in ('rfb', 'manual')),
  constraint fiscal_rtc_aliquotas_sn_competencia_mes
    check (competencia = date_trunc('month', competencia)::date),
  constraint fiscal_rtc_aliquotas_sn_das_faixa
    check (aliquota_das >= 0 and aliquota_das <= 100),
  constraint fiscal_rtc_aliquotas_sn_anexo_valido
    check (anexo is null or anexo between 1 and 5),
  constraint fiscal_rtc_aliquotas_sn_faixa_valida
    check (faixa is null or faixa between 1 and 6),
  constraint fiscal_rtc_aliquotas_sn_partilha_ibs_faixa
    check (p_ibs_partilha >= 0 and p_ibs_partilha <= 100),
  constraint fiscal_rtc_aliquotas_sn_partilha_cbs_faixa
    check (p_cbs_partilha >= 0 and p_cbs_partilha <= 100),
  constraint fiscal_rtc_aliquotas_sn_memoria_obrigatoria
    check (char_length(trim(memoria_calculo)) > 0)
);

comment on table public.fiscal_rtc_aliquotas_sn is
  'Alíquota efetiva de IBS/CBS do Simples Nacional puro, uma linha por mês, com a partilha e a memória de cálculo. p_ibs_sn/p_cbs_sn são gerados da multiplicação.';

alter table public.fiscal_rtc_aliquotas_sn enable row level security;

drop policy if exists fiscal_rtc_aliquotas_sn_select on public.fiscal_rtc_aliquotas_sn;
create policy fiscal_rtc_aliquotas_sn_select on public.fiscal_rtc_aliquotas_sn
  for select using (
    (organization_id in (select public.fn_user_org_ids())) or public.fn_is_platform_admin()
  );

-- Escrita é `manager` para cima, como `fiscal_settings`: a alíquota entra na
-- nota e no crédito do destinatário, então membro comum não a altera.
drop policy if exists fiscal_rtc_aliquotas_sn_write on public.fiscal_rtc_aliquotas_sn;
create policy fiscal_rtc_aliquotas_sn_write on public.fiscal_rtc_aliquotas_sn
  using (
    public.fn_is_platform_admin()
    or ((organization_id in (select public.fn_user_org_ids()))
        and public.fn_role_at_least(organization_id, 'manager'))
  )
  with check (
    public.fn_is_platform_admin()
    or ((organization_id in (select public.fn_user_org_ids()))
        and public.fn_role_at_least(organization_id, 'manager'))
  );

revoke all on public.fiscal_rtc_aliquotas_sn from public, anon;
grant select, insert, update, delete on public.fiscal_rtc_aliquotas_sn to authenticated;
grant all on public.fiscal_rtc_aliquotas_sn to service_role;

drop trigger if exists trg_fiscal_rtc_aliquotas_sn_updated_at
  on public.fiscal_rtc_aliquotas_sn;
create trigger trg_fiscal_rtc_aliquotas_sn_updated_at
  before update on public.fiscal_rtc_aliquotas_sn
  for each row execute function public.fn_set_updated_at();

notify pgrst, 'reload schema';
