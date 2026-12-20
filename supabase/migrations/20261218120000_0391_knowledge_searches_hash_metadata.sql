-- ============================================================================
-- 0391 — knowledge_searches: hash da consulta + metadados whitelisted (P-3a)
--
-- `knowledge_searches` guarda telemetria desde a 0086/0181 SEM texto de
-- pergunta (decisão declarada no cabeçalho da 0086). Para o log de consulta de
-- IA (P-3) nascer como hash + metadados sem jamais carregar a pergunta crua:
--   - `query_hash text` anulável: HMAC-SHA256 hex (64 chars) do texto
--     normalizado com o pepper do log de consultas (AI_QUERY_LOG_PEPPER ou
--     HKDF de INTERNAL_SECRET). Nunca é o texto da pergunta nem reversível por
--     dicionário sem o pepper. Anulável para as linhas existentes e para
--     chamadores antigos que não enviam hash.
--   - `metadata jsonb not null default '{}'::jsonb`: whitelist de metadados não
--     PII (feature, papel, filtros estruturais, contagens, modelo). Nunca
--     pergunta, mensagem, body, nome, e-mail, telefone, CPF, CNPJ, documento ou
--     query crua.
--
-- Aditiva e idempotente. Sem policy nova nem afrouxada: a RLS existente por
-- `fn_user_org_ids()` cobre as colunas novas; `revoke all ... from anon`
-- (bloco da 0086 no baseline) permanece. Sem grants novos.
-- ============================================================================

alter table public.knowledge_searches
  add column if not exists query_hash text;

alter table public.knowledge_searches
  add column if not exists metadata jsonb not null default '{}'::jsonb;

comment on column public.knowledge_searches.query_hash is
  'HMAC-SHA256 hex (64 chars) do texto normalizado da consulta, com o pepper do log de consultas (P-3). Nunca o texto cru da pergunta.';

comment on column public.knowledge_searches.metadata is
  'Metadados da consulta em whitelist (feature, papel, filtros estruturais, contagens, modelo). Nunca pergunta, mensagem, corpo ou PII.';

notify pgrst, 'reload schema';
