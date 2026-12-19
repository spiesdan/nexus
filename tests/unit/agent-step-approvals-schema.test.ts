/**
 * B-7 (T4-8) — contrato estático da migration 0393: tabela, RLS sem policy para
 * authenticated/anon, grants só service role, trigger LGPD atualizado para
 * cobrir a tabela nova, MANIFEST/baseline e ações de auditoria.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const RAIZ = join(__dirname, "..", "..");
const BASELINE = readFileSync(join(RAIZ, "supabase", "baseline.sql"), "utf8");
const MANIFEST = readFileSync(join(RAIZ, "supabase", "migrations", "MANIFEST.md"), "utf8");
const MIGRATION = readFileSync(
  join(RAIZ, "supabase", "migrations", "20261218140000_0393_agent_step_approvals.sql"),
  "utf8",
);
const ACTIONS = readFileSync(join(RAIZ, "lib", "audit", "actions.ts"), "utf8");

describe("B-7 — schema de agent_step_approvals", () => {
  it("cria tabela idempotente com colunas/CHECK/índices mínimos", () => {
    expect(MIGRATION).toMatch(/create table if not exists public\.agent_step_approvals/);
    for (const col of [
      "organization_id",
      "agent_id",
      "run_id",
      "job_id",
      "contact_id",
      "conversation_id",
      "tool_name",
      "args jsonb not null default '{}'::jsonb",
      "args_hash text not null",
      "status text not null default 'pending'",
      "requested_at timestamptz not null default now()",
      "expires_at timestamptz not null default",
      "decided_by_user_id",
      "decision_request_id",
      "executed_by_user_id",
      "error_message",
    ]) {
      expect(MIGRATION, col).toContain(col);
    }
    for (const status of ["pending", "approved", "rejected", "expired", "executed", "failed"]) {
      expect(MIGRATION).toContain(`'${status}'`);
    }
    expect(MIGRATION).toMatch(/idx_agent_step_approvals_org_status_expira/);
    expect(MIGRATION).toMatch(/uq_agent_step_approvals_pendente/);
    // F2: chave de dedup com job_id, conversa e contato.
    const idxBlock = MIGRATION.slice(
      MIGRATION.indexOf("create unique index if not exists uq_agent_step_approvals_pendente"),
      MIGRATION.indexOf("where status = 'pending';", MIGRATION.indexOf("uq_agent_step_approvals_pendente")),
    );
    for (const col of ["run_id", "job_id", "conversation_id", "contact_id", "tool_name", "args_hash"]) {
      expect(idxBlock, col).toContain(col);
    }
  });

  it("RLS ligada, sem NENHUMA policy, grants revogados de public/anon/authenticated e service_role explícito", () => {
    expect(MIGRATION).toMatch(/alter table public\.agent_step_approvals enable row level security;/);
    const semComentarios = MIGRATION.replace(/--.*$/gm, "");
    expect(semComentarios).not.toMatch(/create policy/i);
    expect(semComentarios).toMatch(/revoke all on table public\.agent_step_approvals from public;/);
    expect(semComentarios).toMatch(/revoke all on table public\.agent_step_approvals from anon;/);
    expect(semComentarios).toMatch(/revoke all on table public\.agent_step_approvals from authenticated;/);
    expect(semComentarios).toMatch(
      /grant select, insert, update, delete on table public\.agent_step_approvals to service_role;/,
    );
    expect(semComentarios).toMatch(/notify pgrst, 'reload schema';/);
  });

  it("redefine a função LGPD (create or replace) incluindo agent_step_approvals com args {} e pending->expired", () => {
    expect(MIGRATION).toMatch(/create or replace function public\.fn_redigir_derivados_ia_do_contato_anonimizado\(\)/);
    expect(MIGRATION).toMatch(/update public\.agent_step_approvals a/);
    expect(MIGRATION).toMatch(/set args = '\{\}'::jsonb/);
    expect(MIGRATION).toMatch(/when a\.status = 'pending' then 'expired' else a\.status end/);
    // F2: fallback por args.contact_id/args.conversation_id na anonimização.
    expect(MIGRATION).toMatch(/a\.args->>'contact_id' = new\.id::text/);
    expect(MIGRATION).toMatch(/a\.args->>'conversation_id'/);
    expect(MIGRATION).toMatch(/revoke execute on function public\.fn_redigir_derivados_ia_do_contato_anonimizado\(\) from public, anon, authenticated;/);
    expect(MIGRATION).toMatch(/grant execute on function public\.fn_redigir_derivados_ia_do_contato_anonimizado\(\) to service_role;/);
  });

  it("F4: redefine a cascata fn_lgpd_cascade_redact_contact incluindo agent_step_approvals (args {}, pending->expired) e grants só service_role", () => {
    const inicio = MIGRATION.indexOf(
      'CREATE OR REPLACE FUNCTION "public"."fn_lgpd_cascade_redact_contact"',
    );
    expect(inicio).toBeGreaterThan(0);
    const fim = MIGRATION.indexOf("\n$$;", inicio);
    expect(fim).toBeGreaterThan(inicio);
    const cascata = MIGRATION.slice(inicio, fim);
    expect(cascata).toMatch(/update public\.agent_step_approvals a/);
    expect(cascata).toMatch(/set args = '\{\}'::jsonb/);
    expect(cascata).toMatch(/status = case when a\.status = 'pending' then 'expired' else a\.status end/);
    expect(cascata).toMatch(/decided_at = case when a\.status = 'pending' then now\(\) else a\.decided_at end/);
    expect(cascata).toMatch(/a\.organization_id = p_organization_id/);
    expect(cascata).toMatch(/a\.contact_id = p_contact_id/);
    expect(cascata).toMatch(/a\.args->>'contact_id' = p_contact_id::text/);
    expect(cascata).toMatch(/a\.args->>'conversation_id'/);
    // A limpeza via trigger B-2 continua no mesmo arquivo (defesa em profundidade).
    expect(MIGRATION).toMatch(/create or replace function public\.fn_redigir_derivados_ia_do_contato_anonimizado\(\)/);
    expect(MIGRATION).toMatch(/revoke execute on function public\.fn_lgpd_cascade_redact_contact\(uuid, uuid, uuid\) from public, anon, authenticated;/);
    expect(MIGRATION).toMatch(/grant execute on function public\.fn_lgpd_cascade_redact_contact\(uuid, uuid, uuid\) to service_role;/);
  });

  it("baseline traz o bloco 0393 antes da varredura anon e MANIFEST registra a migração", () => {
    const posBloco = BASELINE.indexOf("B-7: fila de aprovacao por passo para capability critico (migration 0393)");
    const posVarredura = BASELINE.indexOf(
      "-- ---- VARREDURA anon: função nova nasce exposta em quem ATUALIZA (migration 0116) ----",
    );
    expect(posBloco).toBeGreaterThan(0);
    expect(posVarredura).toBeGreaterThan(posBloco);
    const trecho = BASELINE.slice(posBloco, posVarredura);
    expect(trecho).toContain("create table if not exists public.agent_step_approvals");
    expect(trecho).toContain("update public.agent_step_approvals a");
    expect(trecho).toContain("fn_lgpd_cascade_redact_contact");
    expect(MANIFEST).toMatch(/`20261218140000`\s*\|\s*`0393_agent_step_approvals`/);
  });

  it("F3: export LGPD de agent_step_approvals não seleciona/exporta args, error_message nem args_hash", () => {
    const COLETOR = readFileSync(join(RAIZ, "lib", "lgpd", "export-collector.ts"), "utf8");
    const inicio = COLETOR.indexOf('.from("agent_step_approvals")');
    expect(inicio).toBeGreaterThan(0);
    const bloco = COLETOR.slice(inicio, COLETOR.indexOf(".order(", inicio));
    expect(bloco).not.toMatch(/\bargs\b/);
    expect(bloco).not.toContain("error_message");
    expect(bloco).not.toContain("args_hash");
    const inicioInterface = COLETOR.indexOf("export interface AgentStepApprovalRow");
    const fimInterface = COLETOR.indexOf("}", inicioInterface);
    const tipo = COLETOR.slice(inicioInterface, fimInterface);
    expect(tipo).not.toMatch(/\bargs\b/);
    expect(tipo).not.toContain("error_message");
    expect(tipo).not.toContain("args_hash");
  });

  it("ações de auditoria novas estão no fim de AUDIT_ACTIONS", () => {
    for (const acao of [
      "ai.approval_requested",
      "ai.approval_approved",
      "ai.approval_rejected",
      "ai.approval_executed",
      "ai.approval_failed",
    ]) {
      expect(ACTIONS).toContain(`"${acao}"`);
    }
  });
});
