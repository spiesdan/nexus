-- ============================================================================
-- 0386 — CARTEIRA DE CLIENTES: STATUS E PRÓXIMA AÇÃO NO CONTATO
--
-- F1a-1 (Carteira de Clientes): cada contato ganha o estado na carteira
-- (`carteira_status`, default `nao_contatado`) e o próximo passo agendado
-- (`proxima_acao_em`, `proxima_acao_nota`). Aditiva, sem backfill; a RLS
-- existente de `contacts` cobre as colunas novas e não há tabela nova.
-- ============================================================================
alter table public.contacts
  add column if not exists carteira_status text not null default 'nao_contatado'
    check (carteira_status in ('nao_contatado', 'contatado', 'pedir_retorno')),
  add column if not exists proxima_acao_em timestamptz null,
  add column if not exists proxima_acao_nota text null;

create index if not exists contacts_org_carteira_status_idx
  on public.contacts (organization_id, carteira_status);

create index if not exists contacts_org_proxima_acao_em_idx
  on public.contacts (organization_id, proxima_acao_em);

notify pgrst, 'reload schema';
