-- 0377 — A PROPOSTA DE ESCRITA FISCAL (spike de confirmação por código)
--
-- O agente do WhatsApp NÃO escreve em nota fiscal: ele propõe. A proposta mora
-- nesta tabela, com o estado anterior da nota, o hash do código de confirmação
-- e prazo curto. Quem consome é o ingest, no mesmo turno em que o dono responde
-- o código — antes de a mensagem crua entrar em `messages`.
--
-- Decisões que o desenho do Segurança fixou:
--   - `token_hash` é HMAC-SHA256(código, salt da proposta); o código em claro
--     não é gravado em lugar nenhum.
--   - uma proposta pendente por conversa (unique parcial): duas propostas
--     abertas na mesma conversa tornam o código ambíguo.
--   - `attempts` para em 3; a 3ª tentativa errada mata a proposta.
--   - service-role-only: não há tela para esta tabela, e a leitura por
--     `authenticated`/`anon` não tem caso de uso.
--
-- Idempotente: roda em install (baseline) e em update (migration).

create table if not exists public.fiscal_action_proposals (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  invoice_id uuid not null references public.invoices(id) on delete cascade,

  -- Vocabulário fechado: o handler não aceita ação arbitrária.
  action text not null,

  -- O que muda, e o estado que a nota tinha quando a proposta nasceu. A
  -- execução relê a nota e compara com `estado_antes` antes de transmitir.
  payload jsonb not null default '{}'::jsonb,
  payload_hash text not null,
  estado_antes jsonb not null,

  -- Quem pediu (pessoa) e quem propôs (agente, quando houver).
  requested_by_user_id uuid not null references auth.users(id) on delete cascade,
  requested_by_agent_id uuid references public.ai_agents(id) on delete set null,

  -- De onde veio a proposta. `message_id` é a mensagem da proposta, não a do
  -- código; o código é interceptado antes de virar mensagem.
  conversation_id uuid references public.conversations(id) on delete cascade,
  message_id uuid references public.messages(id) on delete set null,

  -- HMAC-SHA256(código, salt). O salt é por proposta; o segredo é do servidor.
  token_hash text not null,
  token_salt text not null,

  expires_at timestamptz not null,
  consumed_at timestamptz,
  -- De onde veio o consumo: SEMPRE `fromMe`, e só no self-chat do número da
  -- sessão. Inbound não confirma; a mensagem para cliente é recusa.
  consumed_from text,
  attempts integer not null default 0,
  status text not null default 'pending',

  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  constraint fiscal_action_proposals_action_check check (
    action in ('corrigir', 'cancelar', 'carta_correcao')
  ),
  constraint fiscal_action_proposals_status_check check (
    status in ('pending', 'consumed', 'expired', 'dead')
  ),
  constraint fiscal_action_proposals_attempts_check check (attempts between 0 and 3),
  constraint fiscal_action_proposals_prazo_check check (expires_at > created_at),
  constraint fiscal_action_proposals_consumida_datada check (
    (status = 'consumed' and consumed_at is not null and consumed_from is not null)
    or (status <> 'consumed' and consumed_at is null)
  ),
  constraint fiscal_action_proposals_consumed_from_check check (
    consumed_from is null or consumed_from = 'fromMe'
  )
);

-- Tabela que já existir (dev que aplicou a 0377 antes deste ajuste) recebe o
-- CHECK sem recriar nada. `drop` + `add` mantém a migration reaplicável.
alter table public.fiscal_action_proposals
  drop constraint if exists fiscal_action_proposals_consumed_from_check;
alter table public.fiscal_action_proposals
  add constraint fiscal_action_proposals_consumed_from_check check (
    consumed_from is null or consumed_from = 'fromMe'
  );

-- Uma proposta pendente por conversa. Conversa nula (proposta in-app) não
-- disputa o índice; a execução in-app usa o id, não o código.
create unique index if not exists fiscal_action_proposals_pendente_por_conversa
  on public.fiscal_action_proposals (organization_id, conversation_id)
  where status = 'pending' and conversation_id is not null;

create index if not exists fiscal_action_proposals_nota_idx
  on public.fiscal_action_proposals (organization_id, invoice_id, created_at desc);

create index if not exists fiscal_action_proposals_org_idx
  on public.fiscal_action_proposals (organization_id, created_at desc);

create index if not exists fiscal_action_proposals_vencendo_idx
  on public.fiscal_action_proposals (expires_at)
  where status = 'pending';

drop trigger if exists trg_fiscal_action_proposals_updated_at on public.fiscal_action_proposals;
create trigger trg_fiscal_action_proposals_updated_at
  before update on public.fiscal_action_proposals
  for each row execute function public.fn_set_updated_at();

alter table public.fiscal_action_proposals enable row level security;

-- Sem policy: o único caminho é service role (o ingest e a execução). Nem
-- leitura de sessão: o código e o payload não são tela.
revoke all on public.fiscal_action_proposals from public, anon, authenticated;
grant all on public.fiscal_action_proposals to service_role;

comment on table public.fiscal_action_proposals is
  'Proposta de escrita fiscal do agente (spike): estado anterior, hash do código de confirmação com prazo e consumo atômico. Service-role-only; o código em claro nunca é gravado.';
