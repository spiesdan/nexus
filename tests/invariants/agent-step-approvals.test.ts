/**
 * B-7 (T4-8) — schema/RLS/grants de agent_step_approvals no Postgres real.
 *
 * A tabela guarda `args` originais (podem ter PII). Por desenho NÃO existe
 * policy nem grant para authenticated/anon: leitura/escrita só pelo servidor
 * (service role) com requireRole manager e filtro de organization_id.
 */
import { describe, expect, it } from "vitest";

import { sql } from "./gov-helpers";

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
