-- ============================================================================
-- 0370 — CONDIÇÕES DE PAGAMENTO POR ORGANIZAÇÃO (issue #1032)
--
-- O pedido guardava `forma_pagamento` num enum fixo (a_vista | agendado_30 |
-- agendado_45) e o prazo como texto livre em `condicao_pagamento` ("boleto 45").
-- O dono quer cadastrar as condições dele e só escolher no pedido; o
-- INSTRUMENTO (boleto/cheque/pix/...) passa a ser atributo da condição, e é o
-- que a fase seguinte vai ler para decidir se o recebível nasce na liberação.
--
-- `condicao_pagamento` continua sendo gravado: é legado legível, sem backfill.
-- Nenhum pedido existente é reescrito e nenhum recebível é tocado.
--
-- Unique por (organização, nome) CASE-INSENSITIVE: "Boleto 30" e "boleto 30"
-- são a mesma condição para quem escolhe no pedido; deixar as duas criaria
-- duas opções idênticas na tela. A decisão está no índice `lower(nome)`.
--
-- RLS no molde de `price_tables` (0210): leitura para membro, escrita para
-- manager+. A rota também exige manager no POST/PATCH/DELETE e filtra
-- `organization_id` em toda query; a policy é a segunda camada.
-- ============================================================================

create table if not exists public.payment_conditions (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  nome text not null,
  -- 0 = à vista. Sem teto de negócio no banco: prazo longo é decisão do dono.
  prazo_dias integer not null default 0,
  -- NULL = condição legada (as três de hoje não declaram instrumento).
  instrumento text,
  ativo boolean not null default true,
  ordem integer,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint payment_conditions_nome_obrigatorio check (char_length(trim(nome)) > 0),
  constraint payment_conditions_prazo_nao_negativo check (prazo_dias >= 0),
  constraint payment_conditions_instrumento_valido check (
    instrumento is null
    or instrumento in ('boleto', 'pix', 'cartao', 'dinheiro', 'cheque', 'outro')
  )
);

create unique index if not exists payment_conditions_org_nome_key
  on public.payment_conditions (organization_id, lower(nome));

create index if not exists payment_conditions_org_ativo_idx
  on public.payment_conditions (organization_id, ativo, ordem);

alter table public.payment_conditions enable row level security;

drop policy if exists payment_conditions_select on public.payment_conditions;
create policy payment_conditions_select on public.payment_conditions
  for select using (
    (organization_id in (select public.fn_user_org_ids())) or public.fn_is_platform_admin()
  );

drop policy if exists payment_conditions_write on public.payment_conditions;
create policy payment_conditions_write on public.payment_conditions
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

revoke all on public.payment_conditions from anon;
grant select, insert, update, delete on public.payment_conditions to authenticated;
grant all on public.payment_conditions to service_role;

drop trigger if exists trg_payment_conditions_updated_at on public.payment_conditions;
create trigger trg_payment_conditions_updated_at
  before update on public.payment_conditions
  for each row execute function public.fn_set_updated_at();

-- ─── Seed: as três condições que existem hoje, por organização ─────────────
--
-- Só cria quando a organização não tem NENHUMA condição — quem já cadastrou (ou
-- apagou) não é reescrito. Idempotente: a segunda execução não insere nada.
-- A função é chamada pelo trigger de organização nova e pelo backfill abaixo.

create or replace function public.fn_semear_condicoes_pagamento(p_org uuid)
returns void
language sql
security definer
set search_path = public, pg_temp
as $$
  insert into public.payment_conditions (organization_id, nome, prazo_dias, instrumento, ativo, ordem)
  select p_org, v.nome, v.prazo, null, true, v.ordem
    from (values
      ('À vista', 0, 10),
      ('Agendado 30', 30, 20),
      ('Agendado 45', 45, 30)
    ) as v(nome, prazo, ordem)
   where not exists (
     select 1 from public.payment_conditions c where c.organization_id = p_org
   )
  on conflict do nothing;
$$;

create or replace function public.fn_semear_condicoes_pagamento_na_org_nova()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  perform public.fn_semear_condicoes_pagamento(new.id);
  return new;
end;
$$;

-- Função de trigger não exige EXECUTE de quem dispara o INSERT; a de seed é
-- chamada por ela e pelo backfill, nenhum dos dois passa pelo PostgREST.
revoke execute on function public.fn_semear_condicoes_pagamento(uuid) from public, anon, authenticated;
revoke execute on function public.fn_semear_condicoes_pagamento_na_org_nova() from public, anon, authenticated;
grant execute on function public.fn_semear_condicoes_pagamento(uuid) to service_role;
grant execute on function public.fn_semear_condicoes_pagamento_na_org_nova() to service_role;

drop trigger if exists trg_semear_condicoes_pagamento on public.organizations;
create trigger trg_semear_condicoes_pagamento
  after insert on public.organizations
  for each row
  execute function public.fn_semear_condicoes_pagamento_na_org_nova();

-- Backfill dos clones que já instalaram. O `not exists` de dentro da função é
-- quem impede duplicar e quem não toca em organização que já editou.
do $$
declare o record;
begin
  for o in select id from public.organizations loop
    perform public.fn_semear_condicoes_pagamento(o.id);
  end loop;
end
$$;

comment on function public.fn_semear_condicoes_pagamento(uuid) is
  'Piso de condições de pagamento: À vista, Agendado 30 e Agendado 45, só quando a organização não tem nenhuma. Não sobrescreve o que o dono editou.';

-- ─── Vínculo opcional no pedido ─────────────────────────────────────────────
--
-- `on delete set null`: apagar a condição nunca derruba o pedido, e o texto
-- legado (`condicao_pagamento`) continua sendo a fonte para pedido antigo.
-- Sem backfill: pedido sem vínculo abre e imprime como antes.

alter table public.commercial_orders
  add column if not exists condicao_id uuid references public.payment_conditions(id) on delete set null;

create index if not exists commercial_orders_org_condicao_idx
  on public.commercial_orders (organization_id, condicao_id);

-- ─── RPC de criação com estoque: grava o vínculo e recusa condição de outra org
-- (corpo da 0333 com `condicao_id` e a guarda de tenant; assinatura preservada)

create or replace function public.fn_criar_pedido_com_estoque(
  p_org uuid,
  p_numero integer,
  p_pedido jsonb,
  p_itens jsonb,
  p_chave text default null,
  p_baixar_estoque boolean default true,
  p_ignorar_estoque boolean default false,
  p_permitir_negativo boolean default false
) returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_existente jsonb;
  v_pedido public.commercial_orders;
  v_item jsonb;
  v_afetadas integer;
begin
  if p_org is null or p_numero is null then
    raise exception 'pedido_invalido' using errcode = '22023';
  end if;
  if jsonb_typeof(p_itens) <> 'array' or jsonb_array_length(p_itens) = 0 then
    raise exception 'pedido_sem_itens' using errcode = '22023';
  end if;

  -- Idempotência: mesma chave devolve o pedido que já existe, sem tocar estoque.
  if p_chave is not null then
    select to_jsonb(o) into v_existente
      from public.commercial_orders o
     where o.organization_id = p_org
       and o.chave_sincronizacao = p_chave;
    if v_existente is not null then
      return jsonb_build_object('ja_existia', true, 'pedido', v_existente);
    end if;
  end if;

  -- A condição é da MESMA organização E está ativa: o FK prova existência,
  -- não tenant nem situação. Sem esta guarda, um uuid de outra org ou uma
  -- condição desativada entraria pelo caminho do RPC.
  if nullif(p_pedido->>'condicao_id', '') is not null and not exists (
    select 1 from public.payment_conditions c
     where c.id = (p_pedido->>'condicao_id')::uuid
       and c.organization_id = p_org
       and c.ativo
  ) then
    raise exception 'condicao_pagamento_invalida' using errcode = '22023';
  end if;

  insert into public.commercial_orders (
    organization_id, numero, contact_id, cliente_nome, cliente_documento,
    vendedor_user_id, status, origem, moeda, subtotal_cents, desconto_cents,
    desconto_pct, frete_cents, total_cents, condicao_pagamento, exige_nf,
    forma_pagamento, price_table_id, condicao_id, informacoes_fiscais, observacoes,
    obs_interna, endereco_entrega, transportadora_nome, modalidade_frete,
    previsao_entrega, parcelas, created_by, chave_sincronizacao
  ) values (
    p_org,
    p_numero,
    nullif(p_pedido->>'contact_id', '')::uuid,
    p_pedido->>'cliente_nome',
    nullif(p_pedido->>'cliente_documento', ''),
    nullif(p_pedido->>'vendedor_user_id', '')::uuid,
    coalesce(p_pedido->>'status', 'rascunho'),
    coalesce(p_pedido->>'origem', 'vendedor'),
    coalesce(p_pedido->>'moeda', 'BRL'),
    coalesce((p_pedido->>'subtotal_cents')::int, 0),
    coalesce((p_pedido->>'desconto_cents')::int, 0),
    nullif(p_pedido->>'desconto_pct', '')::numeric,
    coalesce((p_pedido->>'frete_cents')::int, 0),
    coalesce((p_pedido->>'total_cents')::int, 0),
    nullif(p_pedido->>'condicao_pagamento', ''),
    coalesce((p_pedido->>'exige_nf')::boolean, false),
    nullif(p_pedido->>'forma_pagamento', ''),
    nullif(p_pedido->>'price_table_id', '')::uuid,
    nullif(p_pedido->>'condicao_id', '')::uuid,
    nullif(p_pedido->>'informacoes_fiscais', ''),
    nullif(p_pedido->>'observacoes', ''),
    nullif(p_pedido->>'obs_interna', ''),
    nullif(p_pedido->>'endereco_entrega', ''),
    nullif(p_pedido->>'transportadora_nome', ''),
    coalesce(p_pedido->>'modalidade_frete', 'retirada'),
    nullif(p_pedido->>'previsao_entrega', '')::date,
    coalesce(p_pedido->'parcelas', '[]'::jsonb),
    nullif(p_pedido->>'created_by', '')::uuid,
    p_chave
  )
  returning * into v_pedido;

  insert into public.commercial_order_items (
    organization_id, order_id, posicao, product_id, produto_codigo,
    produto_nome, quantidade, preco_unit_cents, desconto_pct, subtotal_cents
  )
  select
    p_org,
    v_pedido.id,
    coalesce((i->>'posicao')::int, (ord - 1)::int),
    nullif(i->>'product_id', '')::uuid,
    coalesce(i->>'produto_codigo', 'AVULSO'),
    coalesce(i->>'produto_nome', 'Item avulso'),
    (i->>'quantidade')::int,
    (i->>'preco_unit_cents')::int,
    coalesce((i->>'desconto_pct')::numeric, 0),
    (i->>'subtotal_cents')::int
  from jsonb_array_elements(p_itens) with ordinality as t(i, ord);

  if p_baixar_estoque then
    for v_item in select value from jsonb_array_elements(p_itens) loop
      if (v_item->>'product_id') is not null then
        if p_ignorar_estoque then
          -- Escape de gerente: a linha sem saldo NÃO é baixada (o saldo fica
          -- intacto); o pedido nasce com o override visível/motivado/auditado.
          update public.catalog_products
             set quantidade = quantidade - (v_item->>'quantidade')::int
           where id = (v_item->>'product_id')::uuid
             and organization_id = p_org
             and controla_estoque
             and quantidade >= (v_item->>'quantidade')::int;
        elsif p_permitir_negativo then
          update public.catalog_products
             set quantidade = quantidade - (v_item->>'quantidade')::int
           where id = (v_item->>'product_id')::uuid
             and organization_id = p_org
             and controla_estoque;
        else
          update public.catalog_products
             set quantidade = quantidade - (v_item->>'quantidade')::int
           where id = (v_item->>'product_id')::uuid
             and organization_id = p_org
             and controla_estoque
             and quantidade >= (v_item->>'quantidade')::int;
          get diagnostics v_afetadas = row_count;
          if v_afetadas = 0 then
            -- 0 linhas = produto controlado sem saldo OU produto inexistente.
            -- Só o primeiro é falha de negócio; o segundo o TS já barrou.
            if exists (
              select 1 from public.catalog_products
               where id = (v_item->>'product_id')::uuid
                 and organization_id = p_org
                 and controla_estoque
            ) then
              raise exception 'estoque_insuficiente:%',
                coalesce(v_item->>'produto_nome', 'item')
                using errcode = 'P0001';
            end if;
          end if;
        end if;
      end if;
    end loop;
  end if;

  return jsonb_build_object('ja_existia', false, 'pedido', to_jsonb(v_pedido));

exception
  when unique_violation then
    -- Corrida entre dois POSTs com a mesma chave: o primeiro venceu; devolve o
    -- dele em vez de criar outro. O rollback já desfez itens/baixa deste.
    if p_chave is not null then
      select to_jsonb(o) into v_existente
        from public.commercial_orders o
       where o.organization_id = p_org
         and o.chave_sincronizacao = p_chave;
      if v_existente is not null then
        return jsonb_build_object('ja_existia', true, 'pedido', v_existente);
      end if;
    end if;
    raise;
end;
$$;

comment on function public.fn_criar_pedido_com_estoque(uuid, integer, jsonb, jsonb, text, boolean, boolean, boolean) is
  'Cria pedido + itens + baixa de estoque na MESMA transação (0333; condicao_id na 0370). Chamada só pelo servidor (service_role), atrás de ORDER_STOCK_ATOMIC. Falha de estoque levanta P0001 estoque_insuficiente:<nome>; condição de pagamento de outra organização ou inativa levanta 22023 condicao_pagamento_invalida; o rollback não deixa pedido nem movimento. p_ignorar_estoque é o escape de gerente (baixa só o saldo coberto).';

revoke execute on function public.fn_criar_pedido_com_estoque(uuid, integer, jsonb, jsonb, text, boolean, boolean, boolean)
  from public, anon, authenticated;
grant execute on function public.fn_criar_pedido_com_estoque(uuid, integer, jsonb, jsonb, text, boolean, boolean, boolean)
  to service_role;

notify pgrst, 'reload schema';
