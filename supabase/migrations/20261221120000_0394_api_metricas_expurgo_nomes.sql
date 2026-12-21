-- ============================================================================
-- 0394 — A poda da série de métricas de API aceita os nomes que o cron manda
--
-- O cron `app/api/v1/cron/data-retention/route.ts` drena TODAS as podas pelo
-- mesmo laço (`drenar`, linha 177), mandando sempre
-- `{ p_retencao_dias: dias, p_limite: TAMANHO_DO_LOTE }`. O PostgREST resolve
-- sobrecarga pelo NOME do argumento, nunca pela posição.
--
-- `public.fn_api_metricas_expurgar` nasceu na 0330 com `(p_dias integer,
-- p_limite integer)`: os mesmos dois `int`, na mesma ordem, mas `p_dias` no
-- lugar de `p_retencao_dias`. Para o PostgREST isso é OUTRA função e nenhuma
-- sobrecarga casa. Medido em produção em 2026-12-21T04:40:01Z:
-- `[data-retention] poda falhou` com `fn_api_metricas_expurgar: Could not find
-- the function public.fn_api_metricas_expurgar(p_limite, p_retencao_dias) in
-- the schema cache`, a rota respondendo 5xx e a série `api_request_samples`
-- deixando de ser podada.
--
-- Mesmo conserto da 0244 (poda de nonces de OAuth): renomear o parâmetro para
-- o vocabulário comum das irmãs (`p_retencao_dias`, `p_limite`). A assinatura
-- `(integer, integer)` não muda e a regra de retenção também não: o corpo
-- continua com o piso de 7 dias e o mesmo DELETE em lotes por `created_at`.
--
-- Por que o `drop`: `create or replace` NÃO troca nome de parâmetro de
-- entrada — o Postgres recusa com "cannot change name of input parameter",
-- porque o nome faz parte da identidade da função para quem chama por nome. O
-- drop vem ANTES do create aqui E no trecho correspondente do
-- `supabase/baseline.sql` (que o `update.sh` reaplica inteiro). O drop leva os
-- ACLs junto; por isso o `revoke`/`grant` da 0330 é reaplicado abaixo.
-- Aditiva e idempotente; nenhum dado é tocado por esta migration.
-- ============================================================================

drop function if exists public.fn_api_metricas_expurgar(int, int);

create or replace function public.fn_api_metricas_expurgar(
  p_retencao_dias integer,
  p_limite integer
)
returns integer
language plpgsql
security definer
set search_path = public, pg_temp
as $fn$
declare
  v_dias integer := greatest(coalesce(p_retencao_dias, 7), 7);
  v_limite integer := greatest(coalesce(p_limite, 1000), 1);
  v_apagadas integer;
begin
  with alvo as (
    select id
      from public.api_request_samples
     where created_at < now() - make_interval(days => v_dias)
     order by created_at
     limit v_limite
  )
  delete from public.api_request_samples s
   using alvo a
   where s.id = a.id;

  get diagnostics v_apagadas = row_count;
  return v_apagadas;
end;
$fn$;

revoke execute on function public.fn_api_metricas_expurgar(integer, integer)
  from public, anon, authenticated;
grant execute on function public.fn_api_metricas_expurgar(integer, integer)
  to service_role;

comment on function public.fn_api_metricas_expurgar(integer, integer) is
  'Retenção da série de API: apaga em lotes o que passou de 7 dias (piso no corpo). Idempotente.';
