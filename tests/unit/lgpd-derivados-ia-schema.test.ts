/**
 * B-2 (T4-6) — contrato estático da migration 0392 + apêndice do baseline +
 * MANIFEST: trigger AFTER UPDATE OF is_anonymized em contacts, função security
 * definer com search_path fixo, revoke de public/anon/authenticated e grant só
 * service_role; cobre as tabelas derivadas de IA exigidas.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const RAIZ = join(__dirname, "..", "..");
const BASELINE = readFileSync(join(RAIZ, "supabase", "baseline.sql"), "utf8");
const MANIFEST = readFileSync(join(RAIZ, "supabase", "migrations", "MANIFEST.md"), "utf8");
const MIGRATION = readFileSync(
  join(RAIZ, "supabase", "migrations", "20261218130000_0392_lgpd_derivados_ia.sql"),
  "utf8",
);

const TABELAS = [
  "messages",
  "lead_checkpoints",
  "lead_notes",
  "contact_field_proposals",
  "flywheel_judge_verdicts",
  "flywheel_distiller_proposals",
];

describe("B-2 — migration 0392", () => {
  it("cria a função security definer com search_path fixo e idempotente", () => {
    expect(MIGRATION).toMatch(/create or replace function public\.fn_redigir_derivados_ia_do_contato_anonimizado\(\)/);
    expect(MIGRATION).toMatch(/security definer/);
    expect(MIGRATION).toMatch(/set search_path = public, pg_temp/);
  });

  it("trigger AFTER UPDATE OF is_anonymized em contacts, na transição false -> true", () => {
    expect(MIGRATION).toMatch(/drop trigger if exists trg_redigir_derivados_ia_ao_anonimizar on public\.contacts;/);
    expect(MIGRATION).toMatch(/create trigger trg_redigir_derivados_ia_ao_anonimizar/);
    expect(MIGRATION).toMatch(/after update of is_anonymized on public\.contacts/);
    expect(MIGRATION).toMatch(/when \(new\.is_anonymized is true and old\.is_anonymized is distinct from true\)/);
    expect(MIGRATION).toMatch(/execute function public\.fn_redigir_derivados_ia_do_contato_anonimizado\(\);/);
  });

  it("revoga EXECUTE de public, anon, authenticated e concede só a service_role", () => {
    expect(MIGRATION).toMatch(
      /revoke execute on function public\.fn_redigir_derivados_ia_do_contato_anonimizado\(\) from public, anon, authenticated;/,
    );
    expect(MIGRATION).toMatch(
      /grant execute on function public\.fn_redigir_derivados_ia_do_contato_anonimizado\(\) to service_role;/,
    );
  });

  it("redige todas as tabelas derivadas de IA da spec e preserva operação", () => {
    for (const tabela of TABELAS) {
      expect(MIGRATION, tabela).toMatch(new RegExp(`update public\\.${tabela}\\b`));
    }
    expect(MIGRATION).toMatch(/media_derived_text = null/);
    expect(MIGRATION).toMatch(/rolling_summary = ''/);
    expect(MIGRATION).toMatch(/headline = '\[nota anonimizada\]'/);
    expect(MIGRATION).toMatch(/status = case when status = 'pending' then 'expired' else status end/);
    expect(MIGRATION).toMatch(/provenance = '\{\}'::jsonb/);
    expect(MIGRATION).toMatch(/content = '\[conteudo anonimizado\]'/);
    expect(MIGRATION).toMatch(/evidence = '\{\}'::jsonb/);
    expect(MIGRATION).toMatch(/notify pgrst, 'reload schema';/);
  });

  it("baseline traz o mesmo trigger/função antes da varredura anon e MANIFEST registra 0392", () => {
    const posBloco = BASELINE.indexOf("LGPD: derivados de IA na cascata (migration 0392");
    const posVarredura = BASELINE.indexOf(
      "-- ---- VARREDURA anon: função nova nasce exposta em quem ATUALIZA (migration 0116) ----",
    );
    expect(posBloco).toBeGreaterThan(0);
    expect(posVarredura).toBeGreaterThan(posBloco);
    const trecho = BASELINE.slice(posBloco, posVarredura);
    expect(trecho).toMatch(/create or replace function public\.fn_redigir_derivados_ia_do_contato_anonimizado\(\)/);
    expect(trecho).toMatch(/create trigger trg_redigir_derivados_ia_ao_anonimizar/);
    expect(MANIFEST).toMatch(/`20261218130000`\s*\|\s*`0392_lgpd_derivados_ia`/);
  });
});
