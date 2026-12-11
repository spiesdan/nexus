-- 0378 — FISCAL_EVENTS É APPEND-ONLY (nem UPDATE, nem DELETE)
--
-- A trilha fiscal dizia ser imutável no comentário da tabela, mas o service role
-- tinha `all` e o fluxo da CC-e ATUALIZAVA a própria linha para trocar
-- `registrada_local` → `transmitida`. Isso apagava a história: depois do UPDATE
-- ninguém sabia que a carta tinha existido localmente antes de ir ao fisco.
--
-- Decisão do dono (10/12/2026): a transição vira EVENTO NOVO. A linha original
-- fica intacta e o resultado da SEFAZ entra como `carta_correcao_resultado`.
--
--   - o vocabulário ganha `carta_correcao_resultado`;
--   - um trigger BEFORE UPDATE OR DELETE recusa as duas operações para QUALQUER
--     papel que passe pelo Postgres (inclusive service role — trigger não é
--     RLS, então bypass de RLS não bypassa isto);
--   - o app passa a inserir o resultado, nunca a atualizar a carta.
--
-- Idempotente: drop/add como o bloco único do baseline (append que só amplia
-- vocabulário não recria a constraint).

alter table public.fiscal_events drop constraint if exists fiscal_events_tipo_check;

alter table public.fiscal_events
  add constraint fiscal_events_tipo_check check (
    tipo in (
      'criada',
      'enviada',
      'autorizada',
      'rejeitada',
      'erro',
      'retry',
      'cancelada',
      'carta_correcao',
      'ajuste',
      'ibscbs_omitido',
      -- 0378: retorno da SEFAZ para uma CC-e registrada. A carta original
      -- continua `registrada_local`; este evento conta o que o fisco respondeu.
      'carta_correcao_resultado'
    )
  );

create or replace function public.fn_fiscal_events_append_only()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  raise exception
    'fiscal_events é append-only: a transição de estado vira evento novo (tipo=%, id=%)',
    old.tipo, old.id
    using errcode = 'integrity_constraint_violation';
end;
$$;

-- Função de trigger não é chamável como RPC, mas a regra do repositório é
-- fechar as DUAS origens de EXECUTE em função de `public` mesmo assim.
revoke execute on function public.fn_fiscal_events_append_only() from public, anon, authenticated;

drop trigger if exists trg_fiscal_events_append_only on public.fiscal_events;
create trigger trg_fiscal_events_append_only
  before update or delete on public.fiscal_events
  for each row execute function public.fn_fiscal_events_append_only();

-- A1 — o trigger de linha NÃO segura TRUNCATE. O grant antigo era `all` para
-- service_role (baseline, bloco de grants), então o mesmo papel que bypassa RLS
-- podia esvaziar a trilha por TRUNCATE e escapar do append-only. O código só lê
-- e insere; retirar UPDATE/DELETE/TRUNCATE não quebra nenhum fluxo.
revoke all on public.fiscal_events from service_role;
grant select, insert on public.fiscal_events to service_role;

-- A2 — a trilha tem guarda legal de retenção: apagar tenant não pode apagar
-- nota emitida nem o evento fiscal. RESTRICT explícito (em vez de CASCADE
-- implícito do Supabase) faz a exclusão falhar de propósito; anonimização de
-- dado pessoal preserva o documento fiscal.
alter table public.fiscal_events
  drop constraint if exists fiscal_events_organization_id_fkey;
alter table public.fiscal_events
  add constraint fiscal_events_organization_id_fkey
  foreign key (organization_id) references public.organizations(id) on delete restrict;

alter table public.fiscal_events
  drop constraint if exists fiscal_events_invoice_id_fkey;
alter table public.fiscal_events
  add constraint fiscal_events_invoice_id_fkey
  foreign key (invoice_id) references public.invoices(id) on delete restrict;

comment on table public.fiscal_events is
  'Trilha fiscal append-only: cada transição é uma linha nova. UPDATE e DELETE são recusados por trigger; TRUNCATE é negado por ACL. Apagar organização ou nota com histórico falha por RESTRICT de propósito; o resultado da CC-e entra como carta_correcao_resultado e a carta original fica intacta.';
