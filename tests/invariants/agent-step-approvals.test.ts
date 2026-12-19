/**
 * B-7 (T4-8) — schema/RLS/grants de agent_step_approvals no Postgres real.
 *
 * A tabela guarda `args` originais (podem ter PII). Por desenho NÃO existe
 * policy nem grant para authenticated/anon: leitura/escrita só pelo servidor
 * (service role) com requireRole manager e filtro de organization_id.
 */
import { beforeAll, describe, expect, it } from "vitest";

import { sql } from "./gov-helpers";

const ORG_A = "d0393aaa-0000-4000-8000-000000000001";
const ORG_B = "d0393bbb-0000-4000-8000-000000000002";
const USER_A = "d0393aaa-1111-4000-8000-000000000001";
const APPROVAL_A = "d0393aaa-5555-4000-8000-000000000001";
const APPROVAL_B = "d0393bbb-5555-4000-8000-000000000002";

/** Roda um script que DEVE ser recusado; devolve a mensagem do erro. */
function sqlRecusado(script: string): string {
  try {
    sql(script);
  } catch (erro) {
    return String(erro);
  }
  throw new Error("o banco aceitou uma operação que deveria ser negada");
}

beforeAll(() => {
  sql(`
    insert into auth.users (id, email)
      values ('${USER_A}', 'b7-rls-a@invariant.test')
      on conflict (id) do nothing;
    insert into public.organizations (id, slug, legal_name, display_name)
      values
        ('${ORG_A}', 'b7-rls-a', 'B7 RLS A', 'B7 RLS A'),
        ('${ORG_B}', 'b7-rls-b', 'B7 RLS B', 'B7 RLS B')
      on conflict (id) do nothing;
    insert into public.user_organizations (user_id, organization_id, role, accepted_at)
      values ('${USER_A}', '${ORG_A}', 'manager', now())
      on conflict do nothing;
    insert into public.agent_step_approvals (id, organization_id, tool_name, args, args_hash, status)
      values
        ('${APPROVAL_A}', '${ORG_A}', 'crm_send_product_photo',
         '{"telefone":"sintetico"}'::jsonb, 'hash-rls-a', 'pending'),
        ('${APPROVAL_B}', '${ORG_B}', 'crm_send_product_photo',
         '{"telefone":"sintetico"}'::jsonb, 'hash-rls-b', 'pending')
      on conflict (id) do nothing;
  `);
});

describe("B-7 — agent_step_approvals no Postgres", () => {
  it("tabela existe com as colunas mínimas, defaults e CHECK de status", () => {
    const colunas = sql(`
      select column_name || '|' || data_type || '|' || is_nullable || '|' || coalesce(column_default, '')
        from information_schema.columns
       where table_schema = 'public' and table_name = 'agent_step_approvals'
       order by ordinal_position;
    `);
    const nomes = colunas.split("\n").map((l) => l.split("|")[0]);
    for (const col of [
      "id",
      "organization_id",
      "agent_id",
      "run_id",
      "job_id",
      "contact_id",
      "conversation_id",
      "tool_name",
      "args",
      "args_hash",
      "status",
      "requested_at",
      "expires_at",
      "decided_at",
      "decided_by_user_id",
      "decision_request_id",
      "executed_at",
      "executed_by_user_id",
      "error_message",
    ]) {
      expect(nomes, col).toContain(col);
    }
    expect(colunas).toMatch(/args\|jsonb\|NO\|'\{\}'::jsonb/);
    expect(colunas).toMatch(/status\|text\|NO\|'pending'::text/);
    const check = sql(`
      select pg_get_constraintdef(oid)
        from pg_constraint
       where conrelid = 'public.agent_step_approvals'::regclass
         and conname = 'agent_step_approvals_status_check';
    `);
    for (const status of ["pending", "approved", "rejected", "expired", "executed", "failed"]) {
      expect(check).toContain(`'${status}'`);
    }
  });

  it("índices obrigatórios existem (org,status,expires_at) e dedup pendente", () => {
    const idx = sql(`
      select indexname from pg_indexes
       where schemaname = 'public' and tablename = 'agent_step_approvals'
       order by indexname;
    `);
    expect(idx).toContain("idx_agent_step_approvals_org_status_expira");
    expect(idx).toContain("idx_agent_step_approvals_org_run");
    expect(idx).toContain("uq_agent_step_approvals_pendente");
    // F2: a chave de dedup inclui job_id, conversa e contato (não só run).
    const dedup = sql(`
      select indexdef from pg_indexes
       where schemaname = 'public' and tablename = 'agent_step_approvals'
         and indexname = 'uq_agent_step_approvals_pendente';
    `);
    expect(dedup).toContain("job_id");
    expect(dedup).toContain("conversation_id");
    expect(dedup).toContain("contact_id");
  });

  it("RLS ligada, ZERO policies e authenticated/anon sem nenhum privilégio (só service_role)", () => {
    expect(
      sql(`select relrowsecurity from pg_class c join pg_namespace n on n.oid=c.relnamespace
            where n.nspname='public' and c.relname='agent_step_approvals';`),
    ).toBe("t");
    expect(
      sql(`select count(*) from pg_policies where schemaname='public' and tablename='agent_step_approvals';`),
    ).toBe("0");
    for (const role of ["anon", "authenticated"]) {
      for (const priv of ["SELECT", "INSERT", "UPDATE", "DELETE"]) {
        expect(
          sql(`select has_table_privilege('${role}', 'public.agent_step_approvals', '${priv}')::text;`),
          `${role} ${priv}`,
        ).toBe("false");
      }
    }
    for (const priv of ["SELECT", "INSERT", "UPDATE", "DELETE"]) {
      expect(
        sql(`select has_table_privilege('service_role', 'public.agent_step_approvals', '${priv}')::text;`),
        `service_role ${priv}`,
      ).toBe("true");
    }
  });

  it("F4: a cascata fn_lgpd_cascade_redact_contact também alcança agent_step_approvals (args={}, pending->expired)", () => {
    const corpo = sql(
      `select pg_get_functiondef('public.fn_lgpd_cascade_redact_contact(uuid, uuid, uuid)'::regprocedure);`,
    );
    expect(corpo).toMatch(/update public\.agent_step_approvals a/);
    expect(corpo).toMatch(/set args = '\{\}'::jsonb/);
    expect(corpo).toMatch(/status = case when a\.status = 'pending' then 'expired' else a\.status end/);
    expect(corpo).toMatch(/decided_at = case when a\.status = 'pending' then now\(\) else a\.decided_at end/);
    expect(corpo).toMatch(/a\.organization_id = p_organization_id/);
    expect(corpo).toMatch(/a\.contact_id = p_contact_id/);
    expect(corpo).toMatch(/a\.args->>'contact_id' = p_contact_id::text/);
    expect(corpo).toMatch(/a\.args->>'conversation_id'/);
  });

  it("F4: set role authenticated + JWT da org A não lê nem escreve (permission denied por grant); service_role lê as duas orgs", () => {
    const tentativas: Array<[string, string]> = [
      [
        "select",
        `select count(*) from public.agent_step_approvals where organization_id = '${ORG_B}'`,
      ],
      [
        "insert",
        `insert into public.agent_step_approvals (organization_id, tool_name, args_hash)
           values ('${ORG_A}', 'probe', 'hash-probe')`,
      ],
      [
        "update",
        `update public.agent_step_approvals set status = 'rejected' where id = '${APPROVAL_B}'`,
      ],
      ["delete", `delete from public.agent_step_approvals where id = '${APPROVAL_B}'`],
    ];
    for (const [op, comando] of tentativas) {
      const erro = sqlRecusado(`
        set role authenticated;
        select set_config('request.jwt.claims', '{"sub":"${USER_A}"}', false);
        ${comando};
      `);
      expect(erro, op).toContain("permission denied");
    }
    // As tentativas negadas não alteraram nem criaram linhas.
    expect(
      sql(
        `select count(*) from public.agent_step_approvals
          where id in ('${APPROVAL_A}', '${APPROVAL_B}');`,
      ).trim(),
    ).toBe("2");
    expect(
      sql(
        `select count(*) from public.agent_step_approvals
          where organization_id = '${ORG_A}' and tool_name = 'probe';`,
      ).trim(),
    ).toBe("0");
    // service_role (admin client do servidor) enxerga as duas organizações.
    const porOrg = sql(`
      set role service_role;
      select organization_id::text || '|' || status from public.agent_step_approvals
       where id in ('${APPROVAL_A}', '${APPROVAL_B}')
       order by organization_id;
    `)
      .trim()
      .split("\n")
      .filter((linha) => linha.includes("|"));
    expect(porOrg).toEqual([`${ORG_A}|pending`, `${ORG_B}|pending`]);
  });

  it("trigger LGPD redefinido cobre agent_step_approvals com args={} e pending->expired", () => {
    const corpo = sql(`select pg_get_functiondef('public.fn_redigir_derivados_ia_do_contato_anonimizado()'::regprocedure);`);
    expect(corpo).toMatch(/update public\.agent_step_approvals a/);
    expect(corpo).toMatch(/set args = '\{\}'::jsonb/);
    expect(corpo).toMatch(/status = case when a\.status = 'pending' then 'expired' else a\.status end/);
    // F2: também alcança o passo operador sem linha de contato via args.
    expect(corpo).toMatch(/a\.args->>'contact_id' = new\.id::text/);
    expect(corpo).toMatch(/a\.args->>'conversation_id'/);
  });
});
