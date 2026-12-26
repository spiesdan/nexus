-- ============================================================================
-- 0396 — Timeline da carga (B1-2 / F1): função SQL read-only da auditoria.
--
-- ─── POR QUE ESTA MIGRATION EXISTE ─────────────────────────────────────────
--
-- `api_audit_log` tem RLS de SELECT admin-only (policy `audit_log_select`). A
-- timeline da carga (`GET /api/v1/shipments/[id]/timeline`) é lida por
-- `viewer`+, e a decisão do CTO (25/12/2026) foi NÃO afrouxar a RLS do audit:
-- uma função SECURITY DEFINER estreita, read-only, projeta apenas a whitelist
-- segura dos eventos de UMA carga da organização do chamador.
--
-- ─── GARANTIAS (C4 do contrato B1 — verificadas no PR F1) ──────────────────
--
--   1. `organization_id = v_org` em TODA leitura de `api_audit_log` (inclusive
--      nas linhas ligadas por `metadata->>'shipment_id'`/`resource_id`);
--      `p_shipment` fora da org do chamador devolve NULL (a rota responde 404).
--      Platform admin segue a regra existente (`fn_is_platform_admin()`), nunca
--      aceita organização vinda do chamador;
--   2. `p_limite` clampado no SQL: `least(greatest(coalesce(p_limite,100),1),200)`;
--      função `STABLE`, SQL puro, sem montagem dinâmica, esquema qualificado
--      (`public.*`) e `search_path` fixo com `pg_temp`;
--   3. projeção whitelist: nunca devolve `actor_ip`, `actor_user_agent`,
--      `request_id`, metadata bruta, e-mail ou telefone. `ator.nome` só vem de
--      `raw_user_meta_data.full_name/name` de usuário com vínculo na MESMA
--      organização (nunca `auth.users.email`);
--   4. `revoke all ... from public, anon, authenticated, service_role` e
--      `grant execute ... to authenticated` (a rota chama com `createClient()`;
--      sem consumidor real para service_role);
--   5. nenhuma policy nova em `api_audit_log` e nenhuma escrita: a função só
--      lê (SELECT) e não altera schema/tabela.
--
-- ─── CORTE E PRESENÇA (C2/Q — regra 5 e regra 3 do contrato) ───────────────
--
-- A rota aplica ordem+limite DEPOIS de unir auditoria/event_log/estado. Para
-- isso a função devolve duas janelas clampadas em `p_limite` (1..200):
-- `eventos` = os N mais antigos (ordem ASC) e `eventos_fim` = os N mais
-- recentes (ordem DESC), além de `total` e `primeiro_em` de TODOS os eventos.
-- `presencas` resume a existência dos fatos auditados em TODO o conjunto
-- (independente da janela): ações da carga, itens separados/com status, provas
-- e entradas confirmadas. Assim o dedupe estado × auditoria nunca sintetiza um
-- marco para fato auditado que ficou fora da janela, e `ordem=asc` recebe o
-- início real em vez da cauda recente. Nenhuma escrita, nenhum SQL dinâmico.
--
-- ─── NUMERAÇÃO ─────────────────────────────────────────────────────────────
--
-- 0396 = timeline (F1), congelada pelo contrato B1/CTO. A 0397 (app motorista
-- N1) já existe no main e é independente. A publicação (F3) usará o próximo
-- número livre no PR dela, nunca reutiliza 0396.
--
-- Idempotente: roda em install (baseline) e em update (migration).
-- ============================================================================

create or replace function public.fn_expedicao_carga_timeline(
  p_shipment uuid,
  p_limite integer default 100
)
returns jsonb
  language sql
  stable
  security definer
  set search_path to 'public', 'pg_temp'
as $$
  with limite as (
    select least(greatest(coalesce(p_limite, 100), 1), 200) as n
  ),
  contexto as (
    select s.id, s.organization_id
      from public.shipments s
     where s.id = p_shipment
       and (
         public.fn_is_platform_admin()
         or s.organization_id in (select public.fn_user_org_ids())
       )
     limit 1
  ),
  itens as (
    select so.id
      from public.shipment_orders so
      join contexto c
        on c.id = so.shipment_id
       and c.organization_id = so.organization_id
  ),
  provas as (
    select sp.id
      from public.shipment_proofs sp
      join contexto c
        on c.id = sp.shipment_id
       and c.organization_id = sp.organization_id
  ),
  eventos as (
    select a.id,
           a.created_at,
           a.action,
           a.resource_type,
           a.resource_id,
           a.actor_user_id,
           a.metadata
      from public.api_audit_log a
      join contexto c on c.organization_id = a.organization_id
     where a.organization_id = c.organization_id
       and (
         (a.resource_type = 'shipments' and a.resource_id = c.id)
         or (a.metadata ->> 'shipment_id' = c.id::text)
         or (a.resource_type = 'shipment_orders' and a.resource_id in (select id from itens))
         or (a.resource_type = 'shipment_proofs' and a.resource_id in (select id from provas))
       )
  ),
  total as (
    select count(*)::integer as n,
           min(created_at) as primeiro_em
      from eventos
  ),
  inicio as (
    select e.*
      from eventos e
     order by e.created_at asc, e.id asc
     limit (select n from limite)
  ),
  fim as (
    select e.*
      from eventos e
     order by e.created_at desc, e.id desc
     limit (select n from limite)
  ),
  selecionados as (
    select 'inicio'::text as conjunto, i.*
      from inicio i
    union all
    select 'fim'::text as conjunto, f.*
      from fim f
  ),
  projetados as (
    select
      l.conjunto,
      l.id as audit_id,
      l.created_at as em,
      jsonb_build_object(
        'id', 'audit:' || l.id::text,
        'em', l.created_at,
        'tipo', l.action,
        'fonte', 'auditoria',
        'ator', jsonb_build_object(
          'user_id', l.actor_user_id,
          'nome', case
            when membro.user_id is not null then
              nullif(
                btrim(
                  coalesce(
                    u.raw_user_meta_data ->> 'full_name',
                    u.raw_user_meta_data ->> 'name'
                  )
                ),
                ''
              )
            else null
          end
        ),
        'resource', jsonb_build_object('tipo', l.resource_type, 'id', l.resource_id),
        'local', null,
        'evidencia', null,
        'detalhes', jsonb_strip_nulls(jsonb_build_object(
          'status_antes', case when jsonb_typeof(l.metadata -> 'status_antes') in ('string', 'number', 'boolean')
                                then l.metadata -> 'status_antes' end,
          'status_depois', case when jsonb_typeof(l.metadata -> 'status_depois') in ('string', 'number', 'boolean')
                                 then l.metadata -> 'status_depois' end,
          'status', case when jsonb_typeof(l.metadata -> 'status') in ('string', 'number', 'boolean')
                         then l.metadata -> 'status' end,
          'numero', case when jsonb_typeof(l.metadata -> 'numero') in ('string', 'number', 'boolean')
                         then l.metadata -> 'numero' end,
          'destino', case when jsonb_typeof(l.metadata -> 'destino') in ('string', 'number', 'boolean')
                          then l.metadata -> 'destino' end,
          'motivo', case when jsonb_typeof(l.metadata -> 'motivo') in ('string', 'number', 'boolean')
                         then l.metadata -> 'motivo' end,
          'versao', case when jsonb_typeof(l.metadata -> 'versao') in ('string', 'number', 'boolean')
                         then l.metadata -> 'versao' end,
          'versao_publicada', case when jsonb_typeof(l.metadata -> 'versao_publicada') in ('string', 'number', 'boolean')
                                   then l.metadata -> 'versao_publicada' end,
          'versao_anterior_publicada', case when jsonb_typeof(l.metadata -> 'versao_anterior_publicada') in ('string', 'number', 'boolean')
                                            then l.metadata -> 'versao_anterior_publicada' end,
          'order_id', case when jsonb_typeof(l.metadata -> 'order_id') in ('string', 'number', 'boolean')
                           then l.metadata -> 'order_id' end,
          'destination_id', case when jsonb_typeof(l.metadata -> 'destination_id') in ('string', 'number', 'boolean')
                                 then l.metadata -> 'destination_id' end,
          'shipment_id', case when jsonb_typeof(l.metadata -> 'shipment_id') in ('string', 'number', 'boolean')
                              then l.metadata -> 'shipment_id' end,
          'quantidade', case when jsonb_typeof(l.metadata -> 'quantidade') in ('string', 'number', 'boolean')
                             then l.metadata -> 'quantidade' end,
          'marcados', case when jsonb_typeof(l.metadata -> 'marcados') in ('string', 'number', 'boolean')
                           then l.metadata -> 'marcados' end,
          'total', case when jsonb_typeof(l.metadata -> 'total') in ('string', 'number', 'boolean')
                        then l.metadata -> 'total' end,
          'ja_separados', case when jsonb_typeof(l.metadata -> 'ja_separados') in ('string', 'number', 'boolean')
                               then l.metadata -> 'ja_separados' end,
          'entrada_id', case when jsonb_typeof(l.metadata -> 'entrada_id') in ('string', 'number', 'boolean')
                             then l.metadata -> 'entrada_id' end,
          'entrada_nova', case when jsonb_typeof(l.metadata -> 'entrada_nova') in ('string', 'number', 'boolean')
                               then l.metadata -> 'entrada_nova' end,
          'campos', case when jsonb_typeof(l.metadata -> 'campos') = 'array'
                          and not exists (
                            select 1
                              from jsonb_array_elements(l.metadata -> 'campos') el
                             where jsonb_typeof(el) <> 'string'
                          )
                         then l.metadata -> 'campos' end
        ))
      ) as evento
    from selecionados l
    left join auth.users u on u.id = l.actor_user_id
    left join lateral (
      select uo.user_id
        from public.user_organizations uo
       where uo.organization_id = (select organization_id from contexto)
         and uo.user_id = l.actor_user_id
       limit 1
    ) membro on true
  ),
  acoes_carga as (
    select coalesce(jsonb_agg(distinct e.action), '[]'::jsonb) as valor
      from eventos e
     where (e.resource_type = 'shipments'
            and e.resource_id in (select id from contexto))
        or (e.metadata ->> 'shipment_id') in (select id::text from contexto)
  ),
  itens_separados as (
    select coalesce(jsonb_agg(distinct e.resource_id::text), '[]'::jsonb) as valor
      from eventos e
     where e.action = 'shipment_order.separado'
       and e.resource_type = 'shipment_orders'
       and e.resource_id is not null
  ),
  itens_status as (
    select coalesce(jsonb_agg(distinct e.resource_id::text), '[]'::jsonb) as valor
      from eventos e
     where e.action = 'shipment_order.status'
       and e.resource_type = 'shipment_orders'
       and e.resource_id is not null
  ),
  provas_auditadas as (
    select coalesce(jsonb_agg(distinct e.resource_id::text), '[]'::jsonb) as valor
      from eventos e
     where e.action = 'shipment.proof_uploaded'
       and e.resource_type = 'shipment_proofs'
       and e.resource_id is not null
  ),
  entradas_auditadas as (
    select coalesce(
             jsonb_agg(distinct (e.metadata ->> 'destination_id'))
               filter (where (e.metadata ->> 'destination_id') is not null),
             '[]'::jsonb
           ) as destinos,
           coalesce(bool_or((e.metadata ->> 'destination_id') is null), false) as sem_destino
      from eventos e
     where e.action = 'shipment.rota.entrada_confirmada'
  )
  select case
    when not exists (select 1 from contexto) then null::jsonb
    else jsonb_build_object(
      'eventos', coalesce((
        select jsonb_agg(p.evento order by p.em asc, p.audit_id asc)
          from projetados p
         where p.conjunto = 'inicio'
      ), '[]'::jsonb),
      'eventos_fim', coalesce((
        select jsonb_agg(p.evento order by p.em desc, p.audit_id desc)
          from projetados p
         where p.conjunto = 'fim'
      ), '[]'::jsonb),
      'total', (select n from total),
      'primeiro_em', (select primeiro_em from total),
      'presencas', jsonb_build_object(
        'acoes_carga', (select valor from acoes_carga),
        'itens_separados', (select valor from itens_separados),
        'itens_status', (select valor from itens_status),
        'provas', (select valor from provas_auditadas),
        'destinos_entrada', (select destinos from entradas_auditadas),
        'entrada_sem_destino', (select sem_destino from entradas_auditadas)
      )
    )
  end;
$$;

comment on function public.fn_expedicao_carga_timeline(uuid, integer) is
  'Timeline da carga (0396/F1): le api_audit_log da MESMA organização do chamador com projeção whitelist sem PII; STABLE, security definer, search_path fixo com pg_temp, p_limite clampado 1..200; devolve janelas inicio/fim + presencas de todo o conjunto; NULL se a carga estiver fora da org do chamador.';

revoke all on function public.fn_expedicao_carga_timeline(uuid, integer)
  from public, anon, authenticated, service_role;
grant execute on function public.fn_expedicao_carga_timeline(uuid, integer) to authenticated;
