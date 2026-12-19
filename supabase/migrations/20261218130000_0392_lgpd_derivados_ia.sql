-- ============================================================================
-- 0392 — LGPD: anonimizar contato passa a alcançar os derivados de IA (B-2)
--
-- `fn_lgpd_cascade_redact_contact` (migration 0086/0181 etc.) percorre uma
-- lista escrita à mão e NÃO toca os textos derivados de IA:
--   messages.media_derived_text, lead_checkpoints, lead_notes,
--   contact_field_proposals, flywheel_judge_verdicts e
--   flywheel_distiller_proposals. A anonimização devolvia sucesso com a PII
--   ainda legível nesses lugares. (Observação: `contact_field_proposals` já é
--   APAGADA pelo trigger `trg_contacts_anonimizado_limpa_propostas` da 0123,
--   que roda antes deste; o UPDATE de redação abaixo nessa tabela fica como
--   defesa em profundidade caso a 0123 deixe de apagar.)
--
-- MESMO MECANISMO das migrations 0174/0184/0238: trigger AFTER UPDATE OF
-- is_anonymized em contacts, disparando na transição false -> true, sem copiar
-- o corpo de 180 linhas da cascata (duas fontes divergiriam no primeiro
-- conserto). Alcança qualquer caminho que anonimize (RPC, rota, update direto).
--
-- REDIGE conteúdo pessoal; PRESERVA operação (linha, timestamps, seq, job_id,
-- status de propostas já decididas, verdict/dimension/judge_family/model/run_id,
-- run_id/dataset de propostas etc.). Não apaga linhas nem logs de auditoria.
--
-- `agent_step_approvals` ainda não existe nesta migration; a 0392+ (B-7)
-- redefine esta função para incluir a tabela nova (create or replace) e o
-- invariante é estendido no mesmo PR.
--
-- Aditiva e idempotente. Função security definer com search_path fixo e
-- EXECUTE revogado de public/anon/authenticated (grant só service_role).
-- ============================================================================

create or replace function public.fn_redigir_derivados_ia_do_contato_anonimizado()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  -- Índice de anonimização (0086/0181): transcrição/OCR/visão da mídia.
  update public.messages m
     set media_derived_text = null
   where m.organization_id = new.organization_id
     and m.conversation_id in (
       select c.id
         from public.conversations c
        where c.organization_id = new.organization_id
          and c.contact_id = new.id
     );

  -- Resumo/compromissos/objeções/declaração do turno: texto livre derivado da
  -- conversa. Preserva a linha, seq, created_at e job_id.
  update public.lead_checkpoints
     set rolling_summary = '',
         commitments = '[]'::jsonb,
         objections = '[]'::jsonb,
         next_action = null,
         declaracao = null
   where organization_id = new.organization_id
     and contact_id = new.id;

  -- Notas do atendente: headline/body NOT NULL com length > 0, então vão para
  -- o sentinela; embedding derivado do texto vai a null. Preserva created_at.
  update public.lead_notes
     set headline = '[nota anonimizada]',
         body = '[nota anonimizada]',
         embedding = null,
         updated_at = now()
   where organization_id = new.organization_id
     and contact_id = new.id;

  -- Propostas de campo: DEFESA EM PROFUNDIDADE — o trigger da 0123 já apaga
  -- estas linhas antes deste trigger. Se a 0123 deixar de apagar, este UPDATE
  -- redige valor/trecho e expira pending com decided_at (CHECK de decisão
  -- datada), preservando decididas.
  update public.contact_field_proposals
     set valor_proposto = '[anonimizado]',
         valor_anterior = null,
         trecho = null,
         motivo_recusa = null,
         updated_at = now(),
         status = case when status = 'pending' then 'expired' else status end,
         decided_at = case when status = 'pending' then now() else decided_at end
   where organization_id = new.organization_id
     and contact_id = new.id;

  -- Vereditos do flywheel: ligados ao contato por provenance.contact_id ou pelo
  -- trace_id (id de job_queue do contato). Preserva julgamento e execução.
  update public.flywheel_judge_verdicts v
     set provenance = '{}'::jsonb
   where v.organization_id = new.organization_id
     and (
       v.provenance->>'contact_id' = new.id::text
       or v.trace_id in (
         select jq.id::text
           from public.job_queue jq
          where jq.organization_id = new.organization_id
            and jq.contact_id = new.id
       )
     );

  -- Propostas do distiller: evidence.trace_ids contém id de job do contato.
  -- Redige conteúdo, evidência e target. Preserva run_id/dataset/proposed_at.
  update public.flywheel_distiller_proposals p
     set content = '[conteudo anonimizado]',
         evidence = '{}'::jsonb,
         target = '[anonimizado]'
   where p.organization_id = new.organization_id
     and jsonb_typeof(p.evidence->'trace_ids') = 'array'
     and exists (
       select 1
         from public.job_queue jq
        where jq.organization_id = new.organization_id
          and jq.contact_id = new.id
          and exists (
            select 1
              from jsonb_array_elements_text(p.evidence->'trace_ids') as tid
             where tid = jq.id::text
          )
     );

  return new;
end;
$$;

comment on function public.fn_redigir_derivados_ia_do_contato_anonimizado() is
  'B-2 (migration 0392): redige derivados de IA (messages.media_derived_text, lead_checkpoints, lead_notes, contact_field_proposals, flywheel_judge_verdicts, flywheel_distiller_proposals) na transicao is_anonymized false->true do contato; preserva registro operacional.';

revoke execute on function public.fn_redigir_derivados_ia_do_contato_anonimizado() from public, anon, authenticated;
grant execute on function public.fn_redigir_derivados_ia_do_contato_anonimizado() to service_role;

drop trigger if exists trg_redigir_derivados_ia_ao_anonimizar on public.contacts;
create trigger trg_redigir_derivados_ia_ao_anonimizar
  after update of is_anonymized on public.contacts
  for each row
  when (new.is_anonymized is true and old.is_anonymized is distinct from true)
  execute function public.fn_redigir_derivados_ia_do_contato_anonimizado();

notify pgrst, 'reload schema';
