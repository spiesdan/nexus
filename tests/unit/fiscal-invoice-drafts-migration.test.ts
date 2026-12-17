import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const RAIZ = process.cwd();
const MIGRATION_PATH = join(
  RAIZ,
  "supabase",
  "migrations",
  "20261217180000_0390_fiscal_invoice_drafts.sql",
);
const MIGRATION = readFileSync(MIGRATION_PATH, "utf8");
const BASELINE = readFileSync(join(RAIZ, "supabase", "baseline.sql"), "utf8");
const MANIFEST = readFileSync(join(RAIZ, "supabase", "migrations", "MANIFEST.md"), "utf8");
const TIPOS = readFileSync(join(RAIZ, "lib", "database.types.ts"), "utf8");
const ROTA_COLECAO = readFileSync(
  join(RAIZ, "app", "api", "v1", "fiscal-invoice-drafts", "route.ts"),
  "utf8",
);
const ROTA_ITEM = readFileSync(
  join(RAIZ, "app", "api", "v1", "fiscal-invoice-drafts", "[id]", "route.ts"),
  "utf8",
);

/** Remove comentários para a guarda estática não casar a própria prosa. */
function semComentarios(fonte: string): string {
  return fonte.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*/g, "");
}

describe("0390 — tripla da migration (migration + baseline + MANIFEST)", () => {
  it("a migration cria a tabela própria com colunas, CHECKs, índice e RLS", () => {
    expect(MIGRATION).toContain("create table if not exists public.fiscal_invoice_drafts");
    for (const trecho of [
      "id uuid primary key default gen_random_uuid()",
      "organization_id uuid not null references public.organizations (id) on delete cascade",
      "payload jsonb not null default '{}'::jsonb",
      "created_by uuid not null references auth.users (id)",
      "updated_by uuid references auth.users (id)",
      "version integer not null default 1",
      "created_at timestamptz not null default now()",
      "updated_at timestamptz not null default now()",
      "check (jsonb_typeof(payload) = 'object')",
      "check (octet_length(payload::text) <= 262144)",
      "check (version >= 1)",
      "(organization_id, updated_at desc)",
      "alter table public.fiscal_invoice_drafts enable row level security",
      "for select using",
      "for insert with check",
      "for update using",
      "for delete using",
      "revoke all on public.fiscal_invoice_drafts from public, anon",
      "grant select, insert, update, delete on public.fiscal_invoice_drafts to authenticated",
      "grant all on public.fiscal_invoice_drafts to service_role",
    ]) {
      expect(MIGRATION, trecho).toContain(trecho);
    }
  });

  it("o apêndice do baseline replica a migration inteira e fica ANTES da varredura anon", () => {
    expect(BASELINE).toContain(MIGRATION.trim());
    const posApêndice = BASELINE.indexOf("-- 0390 — rascunho de nota avulsa (apêndice idempotente)");
    const posVarredura = BASELINE.indexOf("-- ---- VARREDURA anon:");
    expect(posApêndice).toBeGreaterThan(0);
    expect(posVarredura).toBeGreaterThan(posApêndice);
  });

  it("o MANIFEST registra 20261217180000 / 0390_fiscal_invoice_drafts", () => {
    expect(MANIFEST).toMatch(
      /\| `20261217180000` \| `0390_fiscal_invoice_drafts` \|/,
    );
  });

  it("lib/database.types.ts tem a tabela nova (o typecheck e o contrato do cliente leem daqui)", () => {
    expect(TIPOS).toContain("fiscal_invoice_drafts: {");
    for (const campo of [
      "payload: Json;",
      "version: number;",
      "created_by: string;",
      "updated_by: string | null;",
    ]) {
      expect(TIPOS).toContain(campo);
    }
  });
});

describe("rotas do rascunho não tocam emissão/nota/fila/numeração", () => {
  it("as rotas usam createClient SSR + requireRole + wrappers ok/fail + audit", () => {
    for (const fonte of [ROTA_COLECAO, ROTA_ITEM]) {
      expect(fonte).toContain("createClient");
      expect(fonte).toContain("requireRole");
      expect(fonte).toContain("fail(");
      expect(fonte).toContain("ok(");
      expect(fonte).toContain("audit(");
      expect(fonte).toContain('organization_id');
    }
  });

  it("nenhuma rota chama emitirNota, validar SEFAZ, invoices, fiscal_jobs/fiscal_events ou numeração", () => {
    const codigo = semComentarios(ROTA_COLECAO + "\n" + ROTA_ITEM);
    const proibidos = [
      /emitirNota\s*\(/,
      /\/api\/v1\/invoices/,
      /["']invoices["']/,
      /["']fiscal_jobs["']/,
      /["']fiscal_events["']/,
      /fn_reservar_numero_nfe/,
      /fn_devolver_numero_nfe/,
      /validarNota|transmitirNota|sefaz/i,
    ];
    for (const padrao of proibidos) {
      expect(codigo, String(padrao)).not.toMatch(padrao);
    }
  });
});
