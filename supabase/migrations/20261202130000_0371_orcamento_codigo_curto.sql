-- ============================================================================
-- 0371 — CÓDIGO CURTO DO ORÇAMENTO (3.2.8)
--
-- O link público era `v1.<payload>.<hmac>` (100+ chars). O código curto é 12
-- chars base32 Crockford (60 bits), guardado só como HMAC-SHA256 com pepper
-- dedicado — o banco não entrega links se vazar.
--
-- O código é HMAC(pedido + semente aleatória): derivar de novo devolve o mesmo
-- código enquanto a semente e o pepper não mudarem, então "reusar o ativo" não
-- exige plaintext em repouso. Revogar = `revoked_at` + semente nova.
--
-- O v1 NÃO é emitido mais, mas continua válido até vencer: o parser é por
-- formato, sem fallback (v1 começa com `v1.`; código não tem ponto).
--
-- RLS LIGADA E SEM POLICY: só service role toca esta tabela. A URL pública não
-- carrega organização; o resolvedor busca pelo hash e usa o org/pedido da
-- própria linha.
-- ============================================================================

create table if not exists public.orcamento_links (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  order_id uuid not null references public.commercial_orders(id) on delete cascade,
  -- HMAC-SHA256(pepper, "orcamento-codigo:hash:v1:" + codigo). Nunca o código.
  codigo_hash text not null,
  -- Semente aleatória da linha (não é contador): código = HMAC(pedido+semente).
  semente text not null,
  expires_at timestamptz not null,
  revoked_at timestamptz,
  created_at timestamptz not null default now(),
  created_by uuid references auth.users(id) on delete set null,
  constraint orcamento_links_semente_formato check (semente ~ '^[0-9a-f]{32}$'),
  constraint orcamento_links_hash_formato check (codigo_hash ~ '^[0-9a-f]{64}$')
);

create unique index if not exists orcamento_links_hash_key
  on public.orcamento_links (codigo_hash);

-- Um código ATIVO por pedido: reusar o mesmo enquanto válido, revogar para
-- trocar. A condição não usa `now()` (não é imutável); o emissor revoga o
-- vencido antes de inserir.
create unique index if not exists orcamento_links_org_order_ativo
  on public.orcamento_links (organization_id, order_id)
  where revoked_at is null;

create index if not exists orcamento_links_expira_idx
  on public.orcamento_links (expires_at);

alter table public.orcamento_links enable row level security;

revoke all on public.orcamento_links from public, anon, authenticated;
grant all on public.orcamento_links to service_role;

comment on table public.orcamento_links is
  'Código curto do link público do orçamento. Só o HMAC do código fica aqui; o código em claro nunca é persistido. RLS sem policy para authenticated: leitura/escrita só por service role.';

notify pgrst, 'reload schema';
