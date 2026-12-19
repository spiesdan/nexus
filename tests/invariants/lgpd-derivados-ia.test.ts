/**
 * B-2 (T4-6) — anonimizar um contato alcança TODOS os derivados de IA e
 * PRESERVA o registro operacional. Sentinelas sintéticas, sem PII real.
 *
 * Cobre: messages.media_derived_text, lead_checkpoints, lead_notes,
 * contact_field_proposals, flywheel_judge_verdicts (por provenance.contact_id e
 * por trace_id de job do contato), flywheel_distiller_proposals (evidence.
 * trace_ids com job do contato). Controles: outro contato da mesma org e contato
 * de outra org permanecem intactos. Reexecução é idempotente.
 */
import { execFileSync } from "node:child_process";

import { beforeAll, describe, expect, it } from "vitest";

const container = process.env.TEST_DB_CONTAINER;
if (!container) throw new Error("TEST_DB_CONTAINER not set — rode via `pnpm test:db`");
const containerName: string = container;

function sql(script: string): string {
  return execFileSync(
    "docker",
    [
      "exec", "-i", containerName, "psql", "-U", "postgres", "-d", "postgres",
      "-v", "ON_ERROR_STOP=1", "-tA", "-f", "-",
    ],
    { input: script, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 },
  ).trim();
}

const ORG = "b2b20000-0000-4000-8000-000000000001";
const ORG2 = "b2b20000-0000-4000-8000-000000000002";
const ALVO = "b2b21111-0000-4000-8000-000000000001";
const CTRL = "b2b21111-0000-4000-8000-000000000002";
const OUTRO = "b2b21111-0000-4000-8000-000000000003";
const SESS = "b2b22222-0000-4000-8000-000000000001";
const SESS2 = "b2b22222-0000-4000-8000-000000000002";
const CONV = "b2b23333-0000-4000-8000-000000000001";
const CONV_CTRL = "b2b23333-0000-4000-8000-000000000002";
const CONV_OUTRA = "b2b23333-0000-4000-8000-000000000003";
const MSG = "b2b24444-0000-4000-8000-000000000001";
const MSG_CTRL = "b2b24444-0000-4000-8000-000000000002";
const MSG_OUTRA = "b2b24444-0000-4000-8000-000000000003";
const JOB = "b2b25555-0000-4000-8000-000000000001";
const JOB_CTRL = "b2b25555-0000-4000-8000-000000000002";
const CHECKPOINT = "b2b26666-0000-4000-8000-000000000001";
const CHECKPOINT_CTRL = "b2b26666-0000-4000-8000-000000000002";
const NOTA = "b2b27777-0000-4000-8000-000000000001";
const NOTA_CTRL = "b2b27777-0000-4000-8000-000000000002";
const NOTA_OUTRA = "b2b27777-0000-4000-8000-000000000003";
const PROP_PENDENTE = "b2b28888-0000-4000-8000-000000000001";
const PROP_DECIDIDA = "b2b28888-0000-4000-8000-000000000002";
const PROP_CTRL = "b2b28888-0000-4000-8000-000000000003";
const VERDITO_PROV = "b2b29999-0000-4000-8000-000000000001";
const VERDITO_TRACE = "b2b29999-0000-4000-8000-000000000002";
const VERDITO_CTRL = "b2b29999-0000-4000-8000-000000000003";
const PROPOSTA = "b2baaaaa-0000-4000-8000-000000000001";
const PROPOSTA_CTRL = "b2baaaaa-0000-4000-8000-000000000002";
const APROV_PENDENTE = "b2bccccc-0000-4000-8000-000000000001";
const APROV_PENDENTE_JOB = "b2bccccc-0000-4000-8000-000000000002";
const APROV_EXECUTADA = "b2bccccc-0000-4000-8000-000000000003";
const APROV_CTRL = "b2bccccc-0000-4000-8000-000000000004";
const APROV_ARGS = "b2bccccc-0000-4000-8000-000000000005";
const APROV_ARGS_CONV = "b2bccccc-0000-4000-8000-000000000006";
const RUN_ID = "b2bbbbbb-0000-4000-8000-000000000001";

const S = {
  media: "SENTINELA-MEDIA-ALVO",
  checkpoint: "SENTINELA-CHECKPOINT-ALVO",
  nota: "SENTINELA-NOTA-ALVO",
  prop: "SENTINELA-PROPOSTA-ALVO",
  propDecidida: "SENTINELA-DECIDIDA-ALVO",
  verdict: "SENTINELA-VERDICT-ALVO",
  distiller: "SENTINELA-DISTILLER-ALVO",
  aprovacao: "SENTINELA-APROVACAO-ALVO",
  ctrl: "SENTINELA-CONTROLE-NAO-REDIGIR",
  outraOrg: "SENTINELA-OUTRA-ORG-NAO-REDIGIR",
};

let seqCheckpointAntes = "";
let seqCheckpointDepois = "";

beforeAll(() => {
  sql(`
    insert into public.organizations (id, slug, legal_name, display_name) values
      ('${ORG}', 'lgpd-ia-org', 'LGPD IA Org', 'LGPD IA Org'),
      ('${ORG2}', 'lgpd-ia-org-2', 'LGPD IA Org 2', 'LGPD IA Org 2')
      on conflict (id) do nothing;

    insert into public.channel_sessions (id, organization_id, waha_session_name, webhook_secret_encrypted) values
      ('${SESS}', '${ORG}', 'lgpd-ia-sess', '\\x00'::bytea),
      ('${SESS2}', '${ORG2}', 'lgpd-ia-sess-2', '\\x00'::bytea)
      on conflict (id) do nothing;

    insert into public.contacts (id, organization_id, display_name) values
      ('${ALVO}', '${ORG}', 'Titular Alvo'),
      ('${CTRL}', '${ORG}', 'Contato Controle'),
      ('${OUTRO}', '${ORG2}', 'Contato Outra Org')
      on conflict (id) do nothing;

    insert into public.conversations (id, organization_id, contact_id, channel_session_id, status) values
      ('${CONV}', '${ORG}', '${ALVO}', '${SESS}', 'open'),
      ('${CONV_CTRL}', '${ORG}', '${CTRL}', '${SESS}', 'open'),
      ('${CONV_OUTRA}', '${ORG2}', '${OUTRO}', '${SESS2}', 'open')
      on conflict (id) do nothing;

    insert into public.messages
      (id, organization_id, conversation_id, channel_session_id, contact_id, type, direction, status, body, media_derived_text, sent_via, sent_at)
    values
      ('${MSG}', '${ORG}', '${CONV}', '${SESS}', '${ALVO}', 'text', 'inbound', 'delivered', 'corpo alvo', '${S.media}', 'external_device', now()),
      ('${MSG_CTRL}', '${ORG}', '${CONV_CTRL}', '${SESS}', '${CTRL}', 'text', 'inbound', 'delivered', 'corpo controle', '${S.ctrl}', 'external_device', now()),
      ('${MSG_OUTRA}', '${ORG2}', '${CONV_OUTRA}', '${SESS2}', '${OUTRO}', 'text', 'inbound', 'delivered', 'corpo outra', '${S.outraOrg}', 'external_device', now())
      on conflict (id) do nothing;

    insert into public.job_queue (id, organization_id, contact_id, kind, status, payload) values
      ('${JOB}', '${ORG}', '${ALVO}', 'followup_turn', 'done', '{}'::jsonb),
      ('${JOB_CTRL}', '${ORG}', '${CTRL}', 'followup_turn', 'done', '{}'::jsonb)
      on conflict (id) do nothing;

    insert into public.lead_checkpoints
      (id, organization_id, contact_id, job_id, commitments, objections, next_action, rolling_summary, declaracao, created_at)
    values
      ('${CHECKPOINT}', '${ORG}', '${ALVO}', '${JOB}',
       jsonb_build_array('${S.checkpoint}-COMPROMISSO'), jsonb_build_array('${S.checkpoint}-OBJECAO'),
       '${S.checkpoint}-NEXT', '${S.checkpoint}-RESUMO',
       jsonb_build_object('intencoes', jsonb_build_array('${S.checkpoint}-DECLARACAO')),
       '2026-03-10 10:00:00+00'),
      ('${CHECKPOINT_CTRL}', '${ORG}', '${CTRL}', '${JOB_CTRL}',
       '[]'::jsonb, '[]'::jsonb, null, '${S.ctrl}', null, '2026-03-10 10:00:00+00')
      on conflict (id) do nothing;

    insert into public.lead_notes (id, organization_id, contact_id, headline, body, embedding, created_at, updated_at) values
      ('${NOTA}', '${ORG}', '${ALVO}', '${S.nota}', '${S.nota}-CORPO', '[0.11, 0.22]'::jsonb, '2026-03-10 10:00:00+00', '2026-03-10 10:00:00+00'),
      ('${NOTA_CTRL}', '${ORG}', '${CTRL}', 'controle', '${S.ctrl}', '[0.33]'::jsonb, '2026-03-10 10:00:00+00', '2026-03-10 10:00:00+00'),
      ('${NOTA_OUTRA}', '${ORG2}', '${OUTRO}', 'outra', '${S.outraOrg}', null, '2026-03-10 10:00:00+00', '2026-03-10 10:00:00+00')
      on conflict (id) do nothing;

    insert into public.contact_field_proposals
      (id, organization_id, contact_id, campo, valor_proposto, valor_anterior, trecho, status, proposed_at, expires_at, decided_at, motivo_recusa, updated_at)
    values
      ('${PROP_PENDENTE}', '${ORG}', '${ALVO}', 'email', '${S.prop}@exemplo.test', '${S.prop}-ANT', '${S.prop}-TRECHO', 'pending', '2026-03-10 10:00:00+00', '2030-01-01 00:00:00+00', null, null, '2026-03-10 10:00:00+00'),
      ('${PROP_DECIDIDA}', '${ORG}', '${ALVO}', 'phone_number', '${S.propDecidida}', '${S.propDecidida}-ANT', '${S.propDecidida}-TRECHO', 'accepted', '2026-03-10 10:00:00+00', '2030-01-01 00:00:00+00', '2026-03-11 10:00:00+00', null, '2026-03-11 10:00:00+00'),
      ('${PROP_CTRL}', '${ORG}', '${CTRL}', 'email', '${S.ctrl}@exemplo.test', null, '${S.ctrl}-TRECHO', 'pending', '2026-03-10 10:00:00+00', '2030-01-01 00:00:00+00', null, null, '2026-03-10 10:00:00+00')
      on conflict (id) do nothing;

    insert into public.flywheel_judge_verdicts
      (id, organization_id, dataset, trace_id, dimension, verdict, option_order, judge_family, model, provenance, run_id, judged_at)
    values
      ('${VERDITO_PROV}', '${ORG}', 'ds-lgpd-ia', 'trace-prov-alvo', 'dim-a', 'no', 'yes_first', 'anthropic', 'modelo-teste', jsonb_build_object('contact_id', '${ALVO}', 'marca', '${S.verdict}-PROV'), '${RUN_ID}', '2026-03-12 10:00:00+00'),
      ('${VERDITO_TRACE}', '${ORG}', 'ds-lgpd-ia', '${JOB}', 'dim-b', 'yes', 'no_first', 'anthropic', 'modelo-teste', jsonb_build_object('source', 'live_turn', 'marca', '${S.verdict}-TRACE'), '${RUN_ID}', '2026-03-12 10:00:00+00'),
      ('${VERDITO_CTRL}', '${ORG}', 'ds-lgpd-ia', '${JOB_CTRL}', 'dim-a', 'unknown', 'yes_first', 'anthropic', 'modelo-teste', jsonb_build_object('contact_id', '${CTRL}', 'marca', '${S.ctrl}-VERDICT'), '${RUN_ID}', '2026-03-12 10:00:00+00')
      on conflict (id) do nothing;

    insert into public.flywheel_distiller_proposals
      (id, organization_id, run_id, dataset, type, target, content, evidence, proposed_at)
    values
      ('${PROPOSTA}', '${ORG}', '${RUN_ID}', 'ds-lgpd-ia', 'playbook_bullet', '${S.distiller}-TARGET', '${S.distiller}-CONTEUDO',
       jsonb_build_object('trace_ids', jsonb_build_array('${JOB}'), 'marca', '${S.distiller}-EVIDENCIA'), '2026-03-12 11:00:00+00'),
      ('${PROPOSTA_CTRL}', '${ORG}', '${RUN_ID}', 'ds-lgpd-ia', 'playbook_bullet', 'controle-target', '${S.ctrl}-DISTILLER',
       jsonb_build_object('trace_ids', jsonb_build_array('${JOB_CTRL}')), '2026-03-12 11:00:00+00')
      on conflict (id) do nothing;
    insert into public.agent_step_approvals
      (id, organization_id, agent_id, run_id, job_id, contact_id, conversation_id, tool_name, args, args_hash, status, expires_at, decided_at, executed_at)
    values
      ('${APROV_PENDENTE}', '${ORG}', null, null, null, '${ALVO}', '${CONV}', 'crm_send_product_photo',
       jsonb_build_object('telefone', '${S.aprovacao}-PENDENTE', 'mensagem', '${S.aprovacao}-MSG'),
       'hash-pendente', 'pending', '2030-01-01 00:00:00+00', null, null),
      ('${APROV_PENDENTE_JOB}', '${ORG}', null, null, '${JOB}', null, null, 'crm_send_product_photo',
       jsonb_build_object('telefone', '${S.aprovacao}-JOB'),
       'hash-pendente-job', 'pending', '2030-01-01 00:00:00+00', null, null),
      ('${APROV_EXECUTADA}', '${ORG}', null, null, null, '${ALVO}', null, 'crm_send_product_photo',
       jsonb_build_object('telefone', '${S.aprovacao}-EXEC'),
       'hash-executada', 'executed', '2026-03-10 10:00:00+00', '2026-03-10 10:05:00+00', '2026-03-10 10:06:00+00'),
      ('${APROV_CTRL}', '${ORG}', null, null, null, '${CTRL}', null, 'crm_send_product_photo',
       jsonb_build_object('telefone', '${S.ctrl}-APROV'),
       'hash-ctrl', 'pending', '2030-01-01 00:00:00+00', null, null),
      ('${APROV_ARGS}', '${ORG}', null, null, null, null, null, 'commercial_create_order',
       jsonb_build_object('contact_id', '${ALVO}', 'observacoes', '${S.aprovacao}-ARGS-CONTATO'),
       'hash-args-contato', 'pending', '2030-01-01 00:00:00+00', null, null),
      ('${APROV_ARGS_CONV}', '${ORG}', null, null, null, null, null, 'crm_send_whatsapp_message',
       jsonb_build_object('conversation_id', '${CONV}', 'body', '${S.aprovacao}-ARGS-CONVERSA'),
       'hash-args-conversa', 'pending', '2030-01-01 00:00:00+00', null, null)
      on conflict (id) do nothing;
  `);
  seqCheckpointAntes = sql(`select seq::text from public.lead_checkpoints where id = '${CHECKPOINT}';`);

  sql(`select public.fn_lgpd_cascade_redact_contact('${ORG}', '${ALVO}', gen_random_uuid());`);
});

function texto(consulta: string): string {
  return sql(consulta);
}
function bool(consulta: string): boolean {
  return sql(consulta) === "t";
}

describe("B-2 — derivados de IA redigidos na anonimização", () => {
  it("messages.media_derived_text do contato alvo vira NULL e não sobrou sentinela", () => {
    expect(bool(`select media_derived_text is null from public.messages where id = '${MSG}';`)).toBe(true);
    expect(texto(`select to_jsonb(m)::text from public.messages m where m.id = '${MSG}';`)).not.toContain(S.media);
  });

  it("lead_checkpoints: campos de texto zerados, linha/seq/created_at/job_id preservados", () => {
    expect(
      texto(`select rolling_summary || '|' || commitments::text || '|' || objections::text || '|' ||
                    coalesce(next_action, '<null>') || '|' || coalesce(declaracao::text, '<null>')
               from public.lead_checkpoints where id = '${CHECKPOINT}';`),
    ).toBe("|[]|[]|<null>|<null>");
    expect(texto(`select to_jsonb(c)::text from public.lead_checkpoints c where c.id = '${CHECKPOINT}';`)).not.toContain(S.checkpoint);
    seqCheckpointDepois = texto(`select seq::text from public.lead_checkpoints where id = '${CHECKPOINT}';`);
    expect(seqCheckpointDepois).toBe(seqCheckpointAntes);
    expect(
      bool(`select created_at = '2026-03-10 10:00:00+00'::timestamptz and job_id = '${JOB}'::uuid
              from public.lead_checkpoints where id = '${CHECKPOINT}';`),
    ).toBe(true);
  });

  it("lead_notes: headline/body sentinela, embedding NULL, created_at preservado", () => {
    expect(
      texto(`select headline || '|' || body || '|' || coalesce(embedding::text, '<null>')
               from public.lead_notes where id = '${NOTA}';`),
    ).toBe("[nota anonimizada]|[nota anonimizada]|<null>");
    expect(texto(`select to_jsonb(n)::text from public.lead_notes n where n.id = '${NOTA}';`)).not.toContain(S.nota);
    expect(bool(`select created_at = '2026-03-10 10:00:00+00'::timestamptz from public.lead_notes where id = '${NOTA}';`)).toBe(true);
  });

  it("contact_field_proposals: trigger 0123 apaga as propostas do contato alvo (count(*)=0) e controle intacto", () => {
    // O trigger trg_contacts_anonimizado_limpa_propostas (migration 0123) roda
    // antes do trigger novo e apaga TODAS as propostas do contato anonimizado;
    // o UPDATE de redação na função da 0392 fica como defesa em profundidade
    // caso a 0123 deixe de apagar. Por isso o resultado efetivo é count(*)=0.
    expect(
      texto(`select count(*) from public.contact_field_proposals where contact_id = '${ALVO}';`),
    ).toBe("0");
    expect(
      texto(`select count(*) from public.contact_field_proposals where id in ('${PROP_PENDENTE}', '${PROP_DECIDIDA}');`),
    ).toBe("0");
    // Controle de outro contato da mesma org permanece intocado (com sentinela).
    expect(
      texto(`select status || '|' || valor_proposto || '|' || trecho
               from public.contact_field_proposals where id = '${PROP_CTRL}';`),
    ).toBe(`pending|${S.ctrl}@exemplo.test|${S.ctrl}-TRECHO`);
  });

  it("flywheel_judge_verdicts: provenance={} por contact_id e por trace_id de job; julgamento preservado", () => {
    expect(
      texto(`select provenance::text from public.flywheel_judge_verdicts where id = '${VERDITO_PROV}';`),
    ).toBe("{}");
    expect(
      texto(`select provenance::text from public.flywheel_judge_verdicts where id = '${VERDITO_TRACE}';`),
    ).toBe("{}");
    expect(
      bool(`select verdict = 'no' and dimension = 'dim-a' and judge_family = 'anthropic' and model = 'modelo-teste'
                   and run_id = '${RUN_ID}'::uuid and judged_at = '2026-03-12 10:00:00+00'::timestamptz
              from public.flywheel_judge_verdicts where id = '${VERDITO_PROV}';`),
    ).toBe(true);
    expect(
      bool(`select verdict = 'yes' and dimension = 'dim-b' and judge_family = 'anthropic' and model = 'modelo-teste'
                   and run_id = '${RUN_ID}'::uuid and judged_at = '2026-03-12 10:00:00+00'::timestamptz
              from public.flywheel_judge_verdicts where id = '${VERDITO_TRACE}';`),
    ).toBe(true);
    expect(
      texto(`select provenance::text from public.flywheel_judge_verdicts where id = '${VERDITO_CTRL}';`),
    ).toContain(`${S.ctrl}-VERDICT`);
  });

  it("flywheel_distiller_proposals: content/evidence/target redigidos; run_id/dataset/proposed_at preservados", () => {
    expect(
      texto(`select content || '|' || evidence::text || '|' || target || '|' || dataset || '|' ||
                    (run_id = '${RUN_ID}'::uuid)::text || '|' ||
                    (proposed_at = '2026-03-12 11:00:00+00'::timestamptz)::text
               from public.flywheel_distiller_proposals where id = '${PROPOSTA}';`),
    ).toBe("[conteudo anonimizado]|{}|[anonimizado]|ds-lgpd-ia|true|true");
    expect(
      texto(`select content from public.flywheel_distiller_proposals where id = '${PROPOSTA_CTRL}';`),
    ).toBe(`${S.ctrl}-DISTILLER`);
  });

  it("controle: outro contato da mesma org e contato de outra org ficam intactos", () => {
    expect(texto(`select media_derived_text from public.messages where id = '${MSG_CTRL}';`)).toBe(S.ctrl);
    expect(texto(`select body from public.lead_notes where id = '${NOTA_CTRL}';`)).toBe(S.ctrl);
    expect(texto(`select rolling_summary from public.lead_checkpoints where id = '${CHECKPOINT_CTRL}';`)).toBe(S.ctrl);
    expect(texto(`select valor_proposto from public.contact_field_proposals where id = '${PROP_CTRL}';`)).toBe(`${S.ctrl}@exemplo.test`);
    expect(texto(`select media_derived_text from public.messages where id = '${MSG_OUTRA}';`)).toBe(S.outraOrg);
    expect(texto(`select body from public.lead_notes where id = '${NOTA_OUTRA}';`)).toBe(S.outraOrg);
  });

  it("agent_step_approvals (B-7): args apagados, pendente vira expired e decidida preserva status/datas", () => {
    for (const id of [
      APROV_PENDENTE,
      APROV_PENDENTE_JOB,
      APROV_EXECUTADA,
      APROV_ARGS,
      APROV_ARGS_CONV,
    ]) {
      expect(texto(`select args::text from public.agent_step_approvals where id = '${id}';`)).toBe("{}");
      expect(
        texto(`select count(*) from public.agent_step_approvals a where a.id = '${id}' and to_jsonb(a)::text like '%${S.aprovacao}%';`),
      ).toBe("0");
    }
    expect(
      texto(`select status || '|' || (decided_at is not null)::text from public.agent_step_approvals where id = '${APROV_PENDENTE}';`),
    ).toBe("expired|true");
    expect(
      texto(`select status || '|' || (decided_at is not null)::text from public.agent_step_approvals where id = '${APROV_PENDENTE_JOB}';`),
    ).toBe("expired|true");
    // F2: sem conversa/contato na linha, o fallback por args também limpa/expira.
    for (const id of [APROV_ARGS, APROV_ARGS_CONV]) {
      expect(
        texto(`select status || '|' || (decided_at is not null)::text from public.agent_step_approvals where id = '${id}';`),
        id,
      ).toBe("expired|true");
    }
    expect(
      bool(`select status = 'executed' and decided_at = '2026-03-10 10:05:00+00'::timestamptz
                   and executed_at = '2026-03-10 10:06:00+00'::timestamptz
              from public.agent_step_approvals where id = '${APROV_EXECUTADA}';`),
    ).toBe(true);
    // Controle: aprovação pendente de OUTRO contato não é tocada.
    expect(
      texto(`select status || '|' || (args->>'telefone') from public.agent_step_approvals where id = '${APROV_CTRL}';`),
    ).toBe(`pending|${S.ctrl}-APROV`);
  });

  it("reexecução da cascata é idempotente e não devolve PII", () => {
    const segunda = sql(`select public.fn_lgpd_cascade_redact_contact('${ORG}', '${ALVO}', gen_random_uuid())::text;`);
    expect(JSON.parse(segunda).already_anonymized).toBe(true);
    expect(texto(`select provenance::text from public.flywheel_judge_verdicts where id = '${VERDITO_PROV}';`)).toBe("{}");
    expect(bool(`select media_derived_text is null from public.messages where id = '${MSG}';`)).toBe(true);
  });

  it("trigger e função existem, security definer, search_path fixo e grants só service_role", () => {
    expect(
      texto(`select count(*) from pg_trigger t
              where t.tgrelid = 'public.contacts'::regclass
                and t.tgname = 'trg_redigir_derivados_ia_ao_anonimizar'
                and not t.tgisinternal;`),
    ).toBe("1");
    expect(
      bool(`select p.prosecdef
                   and p.proconfig::text like '%search_path%'
                   and p.proconfig::text like '%public%'
                   and p.proconfig::text like '%pg_temp%'
              from pg_proc p where p.oid = 'public.fn_redigir_derivados_ia_do_contato_anonimizado()'::regprocedure;`),
    ).toBe(true);
    expect(bool(`select has_function_privilege('anon', 'public.fn_redigir_derivados_ia_do_contato_anonimizado()', 'EXECUTE');`)).toBe(false);
    expect(bool(`select has_function_privilege('authenticated', 'public.fn_redigir_derivados_ia_do_contato_anonimizado()', 'EXECUTE');`)).toBe(false);
    expect(bool(`select has_function_privilege('service_role', 'public.fn_redigir_derivados_ia_do_contato_anonimizado()', 'EXECUTE');`)).toBe(true);
  });
});

describe("B-2 — gate estrutural por catálogo (cascata OU trigger comprovado)", () => {
  it("o trigger novo cobre as tabelas derivadas de IA (controle positivo do instrumento)", () => {
    const cobertas = sql(`
      select coalesce(string_agg(distinct m[1], ',' order by m[1]), '')
        from pg_trigger t
        join pg_proc p on p.oid = t.tgfoid
        cross join lateral regexp_matches(
          pg_get_functiondef(p.oid),
          '(?:update|delete from)\\s+(?:public\\.)?"?([a-z_]+)"?', 'gi') m
       where t.tgrelid = 'public.contacts'::regclass
         and not t.tgisinternal
         and pg_get_functiondef(p.oid) like '%fn_redigir_derivados_ia_do_contato_anonimizado%';
    `);
    for (const tabela of [
      "messages",
      "lead_checkpoints",
      "lead_notes",
      "contact_field_proposals",
      "flywheel_judge_verdicts",
      "flywheel_distiller_proposals",
      "agent_step_approvals",
    ]) {
      expect(cobertas.split(","), tabela).toContain(tabela);
    }
  });

  it("tabela com FK para contacts e coluna de conteúdo pessoal está na cascata, em trigger ou em dívida congelada", () => {
    const semCobertura = sql(`
      with fk as (
        select c.conrelid::regclass::text t
          from pg_constraint c
         where c.contype = 'f' and c.confrelid = 'public.contacts'::regclass
      ),
      pii as (
        select table_name t
          from information_schema.columns
         where table_schema = 'public'
           and column_name ~ '(^|_)(name|full_name|phone|whatsapp|email|address|street|cpf|cnpj|birth|notes|note|body|content|title|subject)($|_)'
           and column_name !~ '_hash$'
         group by table_name
      ),
      escopo as (select fk.t from fk join pii on pii.t = fk.t),
      cascata as (
        select distinct m[1] tabela
          from pg_proc p,
               lateral regexp_matches(
                 pg_get_functiondef(p.oid),
                 '(?:update|delete from)\\s+(?:public\\.)?"?([a-z_]+)"?', 'gi') m
         where p.proname = 'fn_lgpd_cascade_redact_contact'
      ),
      por_trigger as (
        select distinct m[1] tabela
          from pg_trigger t
          join pg_proc p on p.oid = t.tgfoid
          cross join lateral regexp_matches(
            pg_get_functiondef(p.oid),
            '(?:update|delete from)\\s+(?:public\\.)?"?([a-z_]+)"?', 'gi') m
         where t.tgrelid = 'public.contacts'::regclass
           and not t.tgisinternal
           and pg_get_triggerdef(t.oid) ilike '%is_anonymized%'
      )
      select coalesce(string_agg(escopo.t, ',' order by escopo.t), '')
        from escopo
       where escopo.t not in (select tabela from cascata)
         and escopo.t not in (select tabela from por_trigger)
         and escopo.t not in (
           'calendar_appointments', 'lead_notes', 'webhook_lead_captures',
           'business_prospects', 'fiscal_entradas', 'financial_pagaveis'
         );
    `);
    expect(semCobertura).toBe("");
  });
});
