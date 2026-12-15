-- ============================================================================
-- 0384 — correção de UF do contato: lote, decisão, confirmação e reversão
--
-- A frente (c) troca a escrita diária sem ensaio do cron por um fluxo com
-- ensaio a seco + hash + confirmação do gerente. Duas tabelas novas guardam a
-- trilha por contato (correção e confirmação humana no mesmo histórico) e o
-- lote que agrupou a escrita. A RPC de aplicação repete no WHERE a barreira de
-- NF-e viva/emitida: planejador com bug não grava em contato barrado.
--
-- RLS: membro lê (policy de SELECT); authenticated não escreve; service_role
-- tudo. As funções de escrita são SECURITY DEFINER e só service_role executa.
-- ============================================================================

create table if not exists public.contact_uf_correction_batches (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  criado_por uuid references auth.users(id) on delete set null,
  plano_hash text not null,
  resumo jsonb not null default '{}'::jsonb,
  aplicados integer not null default 0,
  pulados integer not null default 0,
  aplicado_em timestamptz not null default now(),
  revertido_em timestamptz,
  revertido_por uuid references auth.users(id) on delete set null,
  constraint contact_uf_batches_hash_nao_vazio check (length(plano_hash) > 0),
  constraint contact_uf_batches_contas_nao_negativas check (aplicados >= 0 and pulados >= 0)
);

create index if not exists contact_uf_batches_org_aplicado_idx
  on public.contact_uf_correction_batches (organization_id, aplicado_em desc);

create table if not exists public.contact_uf_decisions (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  lote_id uuid references public.contact_uf_correction_batches(id) on delete set null,
  contact_id uuid not null references public.contacts(id) on delete cascade,
  tipo text not null,
  de text,
  para text,
  uf_confirmada text,
  regra text,
  prova jsonb,
  motivo text,
  estado text not null,
  ator_user_id uuid references auth.users(id) on delete set null,
  em timestamptz not null default now(),
  revertida_em timestamptz,
  revertida_por uuid references auth.users(id) on delete set null,
  revogada_em timestamptz,
  revogada_por uuid references auth.users(id) on delete set null,
  constraint contact_uf_decisions_tipo_valido check (tipo in ('correcao', 'confirmacao')),
  constraint contact_uf_decisions_estado_valido check (estado in ('aplicada', 'revertida', 'confirmada', 'revogada')),
  constraint contact_uf_decisions_regra_valida check (regra is null or regra in ('nome_unico_ibge', 'cep_viacep')),
  constraint contact_uf_decisions_forma check (
    (
      tipo = 'correcao'
      and estado in ('aplicada', 'revertida')
      and para is not null
      and uf_confirmada is null
      and lote_id is not null
    )
    or (
      tipo = 'confirmacao'
      and estado in ('confirmada', 'revogada')
      and uf_confirmada is not null
      and de is null
      and para is null
      and regra is null
      and lote_id is null
    )
  )
);

create unique index if not exists contact_uf_decisions_correcao_aplicada_uidx
  on public.contact_uf_decisions (organization_id, contact_id)
  where tipo = 'correcao' and estado = 'aplicada';

create unique index if not exists contact_uf_decisions_confirmacao_confirmada_uidx
  on public.contact_uf_decisions (organization_id, contact_id)
  where tipo = 'confirmacao' and estado = 'confirmada';

create index if not exists contact_uf_decisions_org_contact_em_idx
  on public.contact_uf_decisions (organization_id, contact_id, em desc);

create index if not exists contact_uf_decisions_org_lote_idx
  on public.contact_uf_decisions (organization_id, lote_id);

alter table public.contact_uf_correction_batches enable row level security;
alter table public.contact_uf_decisions enable row level security;

drop policy if exists contact_uf_batches_select on public.contact_uf_correction_batches;
create policy contact_uf_batches_select on public.contact_uf_correction_batches
  for select using (
    (organization_id in (select public.fn_user_org_ids())) or public.fn_is_platform_admin()
  );

drop policy if exists contact_uf_decisions_select on public.contact_uf_decisions;
create policy contact_uf_decisions_select on public.contact_uf_decisions
  for select using (
    (organization_id in (select public.fn_user_org_ids())) or public.fn_is_platform_admin()
  );

revoke all on public.contact_uf_correction_batches from anon, authenticated;
revoke all on public.contact_uf_decisions from anon, authenticated;
grant select on public.contact_uf_correction_batches to authenticated;
grant select on public.contact_uf_decisions to authenticated;
grant all on public.contact_uf_correction_batches to service_role;
grant all on public.contact_uf_decisions to service_role;

comment on table public.contact_uf_correction_batches is
  'Lote de correção de UF do contato: hash do plano, resumo e quem aplicou/reverteu.';
comment on table public.contact_uf_decisions is
  'Decisão por contato (correção ou confirmação humana de homônimo), com prova, autor e reversão.';

-- ─── Contatos com NF-e viva/emitida ────────────────────────────────────────
-- A nota do contato vem de invoices.order_id, invoice_orders.order_id e
-- invoices.extras_fiscais->avulsa->contact_id. Status vivos: autorizada,
-- cancelada e em_emissao (decisão do desenho para a frente (c)).
create or replace function public.fn_contact_uf_contatos_com_nota(p_organization_id uuid)
returns table (contact_id uuid)
language sql
stable
security definer
set search_path = public, pg_temp
as $fn$
  select distinct c.contact_id
    from (
      select co.contact_id
        from public.invoices i
        join public.commercial_orders co
          on co.id = i.order_id and co.organization_id = i.organization_id
       where i.organization_id = p_organization_id
         and i.status in ('autorizada', 'cancelada', 'em_emissao')
         and co.contact_id is not null
      union
      select co.contact_id
        from public.invoices i
        join public.invoice_orders io
          on io.invoice_id = i.id and io.organization_id = i.organization_id
        join public.commercial_orders co
          on co.id = io.order_id and co.organization_id = i.organization_id
       where i.organization_id = p_organization_id
         and i.status in ('autorizada', 'cancelada', 'em_emissao')
         and co.contact_id is not null
      union
      select nullif(i.extras_fiscais #>> '{avulsa,contact_id}', '')::uuid
        from public.invoices i
       where i.organization_id = p_organization_id
         and i.status in ('autorizada', 'cancelada', 'em_emissao')
         and (i.extras_fiscais #>> '{avulsa,contact_id}')
             ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    ) c
   where c.contact_id is not null
   order by c.contact_id;
$fn$;

-- ─── Aplicar lote: CAS + barreira de NF-e no WHERE ─────────────────────────
create or replace function public.fn_contact_uf_aplicar_lote(
  p_organization_id uuid,
  p_criado_por uuid,
  p_plano_hash text,
  p_resumo jsonb,
  p_itens jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $fn$
declare
  v_lote_id uuid;
  v_item jsonb;
  v_contact_id uuid;
  v_de text;
  v_para text;
  v_regra text;
  v_prova jsonb;
  v_motivo text;
  v_aplicados integer := 0;
  v_pulados jsonb := '[]'::jsonb;
  v_linhas integer;
begin
  if p_organization_id is null then
    raise exception 'organization_required';
  end if;
  if jsonb_typeof(coalesce(p_itens, '[]'::jsonb)) <> 'array' then
    raise exception 'itens_invalidos';
  end if;

  insert into public.contact_uf_correction_batches
    (organization_id, criado_por, plano_hash, resumo)
  values
    (p_organization_id, p_criado_por, coalesce(p_plano_hash, ''), coalesce(p_resumo, '{}'::jsonb))
  returning id into v_lote_id;

  for v_item in select value from jsonb_array_elements(coalesce(p_itens, '[]'::jsonb))
  loop
    begin
      v_contact_id := nullif(v_item->>'contact_id', '')::uuid;
    exception when others then
      v_contact_id := null;
    end;
    v_de := nullif(upper(btrim(coalesce(v_item->>'de', ''))), '');
    v_para := nullif(upper(btrim(coalesce(v_item->>'para', ''))), '');
    v_regra := nullif(v_item->>'regra', '');
    v_prova := case
      when v_item ? 'prova' and jsonb_typeof(v_item->'prova') <> 'null' then v_item->'prova'
      else null
    end;

    if v_contact_id is null
       or v_para is null
       or v_regra is null
       or v_regra not in ('nome_unico_ibge', 'cep_viacep') then
      v_pulados := v_pulados || jsonb_build_array(jsonb_build_object(
        'contact_id', coalesce(v_item->>'contact_id', ''),
        'motivo', 'item_invalido'
      ));
      continue;
    end if;

    -- Já existe correção aplicada para este contato (o índice parcial garante
    -- uma só). Não tenta inserir outra: devolve pulado em vez de estourar 23505.
    if exists (
      select 1
        from public.contact_uf_decisions d
       where d.organization_id = p_organization_id
         and d.contact_id = v_contact_id
         and d.tipo = 'correcao'
         and d.estado = 'aplicada'
    ) then
      v_pulados := v_pulados || jsonb_build_array(jsonb_build_object(
        'contact_id', v_contact_id,
        'motivo', 'decisao_ativa'
      ));
      continue;
    end if;

    update public.contacts c
       set uf = v_para,
           updated_at = now()
     where c.organization_id = p_organization_id
       and c.id = v_contact_id
       and coalesce(nullif(upper(btrim(c.uf)), ''), '') = coalesce(v_de, '')
       and c.is_anonymized = false
       and c.is_merged_into is null
       and not exists (
         select 1
           from public.invoices i
          where i.organization_id = p_organization_id
            and i.status in ('autorizada', 'cancelada', 'em_emissao')
            and (
              (
                i.order_id is not null
                and exists (
                  select 1
                    from public.commercial_orders co
                   where co.id = i.order_id
                     and co.organization_id = p_organization_id
                     and co.contact_id = c.id
                )
              )
              or exists (
                select 1
                  from public.invoice_orders io
                  join public.commercial_orders co2
                    on co2.id = io.order_id
                   and co2.organization_id = p_organization_id
                 where io.invoice_id = i.id
                   and io.organization_id = p_organization_id
                   and co2.contact_id = c.id
              )
              or (i.extras_fiscais #>> '{avulsa,contact_id}') = c.id::text
            )
       );
    get diagnostics v_linhas = row_count;

    if v_linhas = 1 then
      insert into public.contact_uf_decisions
        (organization_id, lote_id, contact_id, tipo, de, para, regra, prova, estado, ator_user_id, em)
      values
        (p_organization_id, v_lote_id, v_contact_id, 'correcao', v_de, v_para, v_regra, v_prova,
         'aplicada', p_criado_por, now());
      v_aplicados := v_aplicados + 1;
    else
      if not exists (
        select 1 from public.contacts c
         where c.organization_id = p_organization_id and c.id = v_contact_id
      ) then
        v_motivo := 'nao_encontrado';
      elsif exists (
        select 1 from public.contacts c
         where c.organization_id = p_organization_id
           and c.id = v_contact_id
           and (c.is_anonymized or c.is_merged_into is not null)
      ) then
        v_motivo := 'fora';
      elsif exists (
        select 1 from public.fn_contact_uf_contatos_com_nota(p_organization_id) n
         where n.contact_id = v_contact_id
      ) then
        v_motivo := 'nota_emitida';
      else
        v_motivo := 'cadastro_mudou';
      end if;
      v_pulados := v_pulados || jsonb_build_array(jsonb_build_object(
        'contact_id', v_contact_id,
        'motivo', v_motivo
      ));
    end if;
  end loop;

  update public.contact_uf_correction_batches
     set aplicados = v_aplicados,
         pulados = jsonb_array_length(v_pulados)
   where id = v_lote_id;

  return jsonb_build_object(
    'lote_id', v_lote_id,
    'aplicados', v_aplicados,
    'pulados', v_pulados
  );
end;
$fn$;

-- ─── Reverter uma correção: só onde contacts.uf ainda é o `para` (CAS) ──────
create or replace function public.fn_contact_uf_reverter(
  p_organization_id uuid,
  p_decision_id uuid,
  p_ator uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $fn$
declare
  v_dec public.contact_uf_decisions%rowtype;
  v_linhas integer;
begin
  select *
    into v_dec
    from public.contact_uf_decisions d
   where d.organization_id = p_organization_id
     and d.id = p_decision_id
     and d.tipo = 'correcao'
     and d.estado = 'aplicada'
   for update;

  if not found then
    return jsonb_build_object('revertido', false, 'motivo', 'nao_aplicada');
  end if;

  update public.contacts c
     set uf = v_dec.de,
         updated_at = now()
   where c.organization_id = p_organization_id
     and c.id = v_dec.contact_id
     and coalesce(nullif(upper(btrim(c.uf)), ''), '') = coalesce(upper(v_dec.para), '')
     and c.is_anonymized = false
     and c.is_merged_into is null;
  get diagnostics v_linhas = row_count;

  if v_linhas <> 1 then
    return jsonb_build_object(
      'revertido', false,
      'motivo', 'cadastro_mudou',
      'contact_id', v_dec.contact_id,
      'decision_id', v_dec.id
    );
  end if;

  update public.contact_uf_decisions
     set estado = 'revertida',
         revertida_em = now(),
         revertida_por = p_ator
   where id = v_dec.id
     and organization_id = p_organization_id;

  return jsonb_build_object(
    'revertido', true,
    'contact_id', v_dec.contact_id,
    'de', v_dec.de,
    'para', v_dec.para,
    'decision_id', v_dec.id
  );
end;
$fn$;

-- ─── Reverter lote inteiro: contato alterado no meio não volta e é listado ──
create or replace function public.fn_contact_uf_reverter_lote(
  p_organization_id uuid,
  p_lote_id uuid,
  p_ator uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $fn$
declare
  v_dec record;
  v_r jsonb;
  v_revertidos integer := 0;
  v_pulados jsonb := '[]'::jsonb;
begin
  if not exists (
    select 1 from public.contact_uf_correction_batches b
     where b.organization_id = p_organization_id and b.id = p_lote_id
  ) then
    return jsonb_build_object('lote_id', p_lote_id, 'revertidos', 0, 'pulados', '[]'::jsonb, 'motivo', 'lote_nao_encontrado');
  end if;

  for v_dec in
    select d.id
      from public.contact_uf_decisions d
     where d.organization_id = p_organization_id
       and d.lote_id = p_lote_id
       and d.tipo = 'correcao'
       and d.estado = 'aplicada'
     order by d.id
  loop
    v_r := public.fn_contact_uf_reverter(p_organization_id, v_dec.id, p_ator);
    if (v_r->>'revertido')::boolean then
      v_revertidos := v_revertidos + 1;
    else
      v_pulados := v_pulados || jsonb_build_array(jsonb_build_object(
        'decision_id', v_dec.id,
        'contact_id', v_r->>'contact_id',
        'motivo', v_r->>'motivo'
      ));
    end if;
  end loop;

  update public.contact_uf_correction_batches b
     set revertido_em = coalesce(b.revertido_em, now()),
         revertido_por = coalesce(b.revertido_por, p_ator)
   where b.organization_id = p_organization_id and b.id = p_lote_id;

  return jsonb_build_object(
    'lote_id', p_lote_id,
    'revertidos', v_revertidos,
    'pulados', v_pulados
  );
end;
$fn$;

-- ─── Reversão das correções antigas via api_audit_log ───────────────────────
create or replace function public.fn_contact_uf_reverter_legado(
  p_organization_id uuid,
  p_audit_id uuid,
  p_ator uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $fn$
declare
  v_audit public.api_audit_log%rowtype;
  v_contact_id uuid;
  v_de text;
  v_para text;
  v_linhas integer;
begin
  select *
    into v_audit
    from public.api_audit_log a
   where a.organization_id = p_organization_id
     and a.id = p_audit_id
     and a.action = 'sentinel.correction_applied'
     and a.resource_type = 'contacts'
     and a.metadata->>'origem' = 'fiscal.uf_divergente_do_ibge'
     and a.metadata->>'campo' = 'uf'
   limit 1;

  if not found then
    return jsonb_build_object('revertido', false, 'motivo', 'auditoria_nao_encontrada');
  end if;

  v_contact_id := v_audit.resource_id;
  v_para := nullif(upper(btrim(coalesce(v_audit.metadata->>'depois', ''))), '');
  v_de := nullif(upper(btrim(coalesce(v_audit.metadata->>'antes', ''))), '');

  if v_contact_id is null or v_para is null then
    return jsonb_build_object('revertido', false, 'motivo', 'auditoria_incompleta');
  end if;

  update public.contacts c
     set uf = v_de,
         updated_at = now()
   where c.organization_id = p_organization_id
     and c.id = v_contact_id
     and coalesce(nullif(upper(btrim(c.uf)), ''), '') = v_para
     and c.is_anonymized = false
     and c.is_merged_into is null
     and not exists (
       select 1
         from public.invoices i
        where i.organization_id = p_organization_id
          and i.status in ('autorizada', 'cancelada', 'em_emissao')
          and (
            (
              i.order_id is not null
              and exists (
                select 1 from public.commercial_orders co
                 where co.id = i.order_id
                   and co.organization_id = p_organization_id
                   and co.contact_id = c.id
              )
            )
            or exists (
              select 1
                from public.invoice_orders io
                join public.commercial_orders co2
                  on co2.id = io.order_id
                 and co2.organization_id = p_organization_id
               where io.invoice_id = i.id
                 and io.organization_id = p_organization_id
                 and co2.contact_id = c.id
            )
            or (i.extras_fiscais #>> '{avulsa,contact_id}') = c.id::text
          )
     );
  get diagnostics v_linhas = row_count;

  if v_linhas <> 1 then
    if not exists (
      select 1 from public.contacts c
       where c.organization_id = p_organization_id and c.id = v_contact_id
    ) then
      return jsonb_build_object('revertido', false, 'motivo', 'contato_nao_encontrado', 'contact_id', v_contact_id);
    elsif exists (
      select 1 from public.contacts c
       where c.organization_id = p_organization_id
         and c.id = v_contact_id
         and coalesce(nullif(upper(btrim(c.uf)), ''), '') = v_para
         and exists (
           select 1 from public.fn_contact_uf_contatos_com_nota(p_organization_id) n
            where n.contact_id = v_contact_id
         )
    ) then
      return jsonb_build_object('revertido', false, 'motivo', 'nota_emitida', 'contact_id', v_contact_id);
    else
      return jsonb_build_object('revertido', false, 'motivo', 'cadastro_mudou', 'contact_id', v_contact_id);
    end if;
  end if;

  return jsonb_build_object(
    'revertido', true,
    'contact_id', v_contact_id,
    'de', v_para,
    'para', v_de,
    'audit_id', p_audit_id
  );
end;
$fn$;

revoke all on function public.fn_contact_uf_contatos_com_nota(uuid) from public, anon, authenticated;
revoke all on function public.fn_contact_uf_aplicar_lote(uuid, uuid, text, jsonb, jsonb) from public, anon, authenticated;
revoke all on function public.fn_contact_uf_reverter(uuid, uuid, uuid) from public, anon, authenticated;
revoke all on function public.fn_contact_uf_reverter_lote(uuid, uuid, uuid) from public, anon, authenticated;
revoke all on function public.fn_contact_uf_reverter_legado(uuid, uuid, uuid) from public, anon, authenticated;

grant execute on function public.fn_contact_uf_contatos_com_nota(uuid) to service_role;
grant execute on function public.fn_contact_uf_aplicar_lote(uuid, uuid, text, jsonb, jsonb) to service_role;
grant execute on function public.fn_contact_uf_reverter(uuid, uuid, uuid) to service_role;
grant execute on function public.fn_contact_uf_reverter_lote(uuid, uuid, uuid) to service_role;
grant execute on function public.fn_contact_uf_reverter_legado(uuid, uuid, uuid) to service_role;

notify pgrst, 'reload schema';
