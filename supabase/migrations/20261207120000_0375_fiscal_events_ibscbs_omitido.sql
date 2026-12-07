-- 0375 — EVENTO DA NOTA DE 2027 SEM O GRUPO IBSCBS.
--
-- A guarda de 2027 (lib/fiscal/ibscbs-2027.ts) omite o grupo IBSCBS quando a
-- competência passa da virada e a organização não tem RTC/cAtivSN. A nota
-- continua emitindo, mas o cliente fica sem crédito — e isso precisa aparecer
-- na timeline, não só no log. O vocabulário de fiscal_events ganha o tipo.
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
      'ibscbs_omitido'
    )
  );
