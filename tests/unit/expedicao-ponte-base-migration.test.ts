import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const RAIZ = process.cwd();
const MIGRATION_PATH = join(
  RAIZ,
  "supabase",
  "migrations",
  "20261226140000_0398_expedicao_ponte_base.sql",
);
const MIGRATION = readFileSync(MIGRATION_PATH, "utf8");
const BASELINE = readFileSync(join(RAIZ, "supabase", "baseline.sql"), "utf8");
const MANIFEST = readFileSync(join(RAIZ, "supabase", "migrations", "MANIFEST.md"), "utf8");

describe("0398 — tripla da migration da ponte MIT da Expedição", () => {
  it("cria as cinco tabelas com RLS ligada e sem função nova", () => {
    for (const tabela of [
      "expedicao_conexoes",
      "expedicao_correspondencia",
      "expedicao_webhook_endpoints",
      "expedicao_webhook_inbox",
      "expedicao_outbox",
    ]) {
      expect(MIGRATION).toContain(`create table if not exists public.${tabela}`);
      expect(MIGRATION).toContain(`alter table public.${tabela} enable row level security`);
      expect(MIGRATION).toContain(
        `revoke all on table public.${tabela} from public, anon, authenticated`,
      );
    }
    expect(MIGRATION).not.toMatch(/^\s*create\s+(or\s+replace\s+)?function/im);
  });

  it("garante unicidade de tenant: company/org, correspondência, webhook e idempotência", () => {
    for (const trecho of [
      "expedicao_conexoes_organization_id_key unique (organization_id)",
      "expedicao_conexoes_company_uuid_key unique (company_uuid)",
      "unique (organization_id, entidade, nexus_id)",
      "unique (organization_id, entidade, fleetbase_id)",
      "expedicao_webhook_endpoints_org_modo_key unique (organization_id, modo)",
      "expedicao_webhook_endpoints_rota_token_hash_key unique (rota_token_hash)",
      "expedicao_webhook_inbox_org_event_key unique (organization_id, event_id)",
      "expedicao_outbox_org_idem_key unique (organization_id, idempotency_key)",
    ]) {
      expect(MIGRATION).toContain(trecho);
    }
  });

  it("só a correspondência tem leitura para authenticated; o resto é service_role", () => {
    expect(MIGRATION).toContain(
      "grant select on table public.expedicao_correspondencia to authenticated",
    );
    for (const tabela of [
      "expedicao_conexoes",
      "expedicao_webhook_endpoints",
      "expedicao_webhook_inbox",
      "expedicao_outbox",
    ]) {
      expect(MIGRATION).not.toContain(`to authenticated on table public.${tabela}`);
      expect(MIGRATION).not.toContain(`on table public.${tabela} to authenticated`);
    }
    expect(MIGRATION).toContain(
      "using (organization_id in (select public.fn_user_org_ids()))",
    );
  });

  it("o apêndice do baseline replica a migration inteira e fica ANTES da varredura anon", () => {
    expect(BASELINE).toContain(MIGRATION.trim());
    const posApendice = BASELINE.indexOf("-- APÊNDICE 0398 — Ponte MIT da Expedição");
    const posVarredura = BASELINE.indexOf("-- ---- VARREDURA anon:");
    expect(posApendice).toBeGreaterThan(0);
    expect(posVarredura).toBeGreaterThan(posApendice);
  });

  it("o MANIFEST registra 20261226140000 / 0398_expedicao_ponte_base", () => {
    expect(MANIFEST).toMatch(/\| `20261226140000` \| `0398_expedicao_ponte_base` \|/);
  });

  it("R-1: origem_url no schema exige https sem userinfo e o validador SSRF cobre IP privado/DNS", () => {
    expect(MIGRATION).toContain("origem_url ~ '^https://[^[:space:]@]+$'");
    const origem = readFileSync(join(RAIZ, "lib", "expedicao-bff", "origem.ts"), "utf8");
    expect(origem).toContain("somente_https");
    expect(origem).toContain("userinfo");
    expect(origem).toContain("ipPrivadoOuReservado");
    expect(origem).toContain("169.254.0.0");
    expect(origem).toContain("dns_para_ip_privado");
    expect(origem).toContain("redirect");
    const corpo = readFileSync(join(RAIZ, "lib", "expedicao-bff", "corpo.ts"), "utf8");
    expect(corpo).toContain("content-length");
    expect(corpo).toContain("reader.cancel()");
  });

  it("a cifra usa AAD explícito e lê a chave do env, nunca de coluna do banco", () => {
    const cripto = readFileSync(join(RAIZ, "lib", "expedicao-bff", "cripto.ts"), "utf8");
    expect(cripto).toContain("cipher.setAAD(aad)");
    expect(cripto).toContain("decipher.setAAD(aad)");
    expect(cripto).toContain("EXPEDICAO_CRED_AES_KEYS");
    expect(cripto).toContain("aes-256-gcm");
    const envExample = readFileSync(join(RAIZ, ".env.example"), "utf8");
    expect(envExample).toContain("EXPEDICAO_CRED_AES_KEYS=");
    expect(envExample).toContain("EXPEDICAO_CRED_AES_KID=");
  });
});
