/**
 * P-3a (T4-7) — schema mínimo de knowledge_searches:
 * query_hash text anulável + metadata jsonb not null default '{}'::jsonb,
 * migration + apêndice idempotente no baseline + MANIFEST + notify pgrst,
 * sem policy nova/afrouxada e mantendo revoke anon.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const RAIZ = join(__dirname, "..", "..");
const BASELINE = readFileSync(join(RAIZ, "supabase", "baseline.sql"), "utf8");
const MANIFEST = readFileSync(join(RAIZ, "supabase", "migrations", "MANIFEST.md"), "utf8");
const MIGRATION = readFileSync(
  join(
    RAIZ,
    "supabase",
    "migrations",
    "20261218120000_0391_knowledge_searches_hash_metadata.sql",
  ),
  "utf8",
);

describe("P-3a — schema de knowledge_searches", () => {
  it("migration adiciona query_hash anulável e metadata jsonb default '{}' idempotentes", () => {
    expect(MIGRATION).toMatch(/add column if not exists query_hash text;/);
    expect(MIGRATION).toMatch(/add column if not exists metadata jsonb not null default '\{\}'::jsonb;/);
    expect(MIGRATION).toMatch(/comment on column public\.knowledge_searches\.query_hash is/);
    expect(MIGRATION).toMatch(/comment on column public\.knowledge_searches\.metadata is/);
    expect(MIGRATION).toMatch(/notify pgrst, 'reload schema';/);
  });

  it("migration não cria/altera policy nem grant", () => {
    const semComentarios = MIGRATION.replace(/--.*$/gm, "");
    expect(semComentarios).not.toMatch(/\b(create|drop|alter)\s+policy\b/i);
    expect(semComentarios).not.toMatch(/\b(grant|revoke)\b/i);
  });

  it("baseline traz o mesmo DDL antes da varredura anon (último bloco)", () => {
    const posBloco = BASELINE.indexOf("knowledge_searches: hash + metadata whitelisted (migration 0391");
    const posVarredura = BASELINE.indexOf(
      "-- ---- VARREDURA anon: função nova nasce exposta em quem ATUALIZA (migration 0116) ----",
    );
    expect(posBloco).toBeGreaterThan(0);
    expect(posVarredura).toBeGreaterThan(posBloco);
    const trecho = BASELINE.slice(posBloco, posVarredura);
    expect(trecho).toMatch(/add column if not exists query_hash text;/);
    expect(trecho).toMatch(/add column if not exists metadata jsonb not null default '\{\}'::jsonb;/);
    expect(trecho).toMatch(/notify pgrst, 'reload schema';/);
  });

  it("mantém a RLS existente e o revoke anon no baseline", () => {
    expect(BASELINE).toMatch(/revoke all on public\.knowledge_searches from anon;/);
    expect(BASELINE).toMatch(/create policy tenant_isolation_knowledge_searches_all on knowledge_searches/);
  });

  it("MANIFEST registra a 0391", () => {
    expect(MANIFEST).toMatch(/`20261218120000`\s*\|\s*`0391_knowledge_searches_hash_metadata`/);
  });
});
