import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const RAIZ = process.cwd();
const MIGRATION = readFileSync(
  join(RAIZ, "supabase", "migrations", "20261226150000_0399_expedicao_sso_jwt.sql"),
  "utf8",
);
const BASELINE = readFileSync(join(RAIZ, "supabase", "baseline.sql"), "utf8");
const MANIFEST = readFileSync(join(RAIZ, "supabase", "migrations", "MANIFEST.md"), "utf8");
const ENV_EXAMPLE = readFileSync(join(RAIZ, ".env.example"), "utf8");
const SSO = readFileSync(join(RAIZ, "lib", "expedicao-bff", "sso.ts"), "utf8");
const ROTA = readFileSync(
  join(RAIZ, "app", "api", "internal", "expedicao", "sso", "exchange", "route.ts"),
  "utf8",
);

describe("0399 — tripla da migration do SSO da Expedição", () => {
  it("cria as duas tabelas com RLS ligada, sem policy; função de expurgo só service_role", () => {
    for (const tabela of ["expedicao_sso_replay", "expedicao_sso_sessoes"]) {
      expect(MIGRATION).toContain(`create table if not exists public.${tabela}`);
      expect(MIGRATION).toContain(`alter table public.${tabela} enable row level security`);
      expect(MIGRATION).toContain(
        `revoke all on table public.${tabela} from public, anon, authenticated`,
      );
      expect(MIGRATION).not.toMatch(new RegExp(`create policy[^;]*${tabela}`, "i"));
    }
    expect(MIGRATION).toContain("create or replace function public.fn_expedicao_sso_expurgar(");
    expect(MIGRATION).toContain("security definer");
    expect(MIGRATION).toContain(
      "if p_retencao_dias is null or p_retencao_dias <= 0 or p_limite is null or p_limite <= 0 then",
    );
    expect(MIGRATION).toContain(
      "revoke all on function public.fn_expedicao_sso_expurgar(integer, integer) from public, anon, authenticated",
    );
    expect(MIGRATION).toContain(
      "grant execute on function public.fn_expedicao_sso_expurgar(integer, integer) to service_role",
    );
    expect(MIGRATION).not.toMatch(/grant[^;]*expedicao_sso_(replay|sessoes)[^;]*to\s+(anon|authenticated)/i);
  });

  it("anti-replay é único global e a sessão valida hash/papel/scope/TTL", () => {
    for (const trecho of [
      "expedicao_sso_replay_jti_key unique (jti)",
      "expedicao_sso_sessoes_token_hash_key unique (token_hash)",
      "expedicao_sso_sessoes_jti_key unique (jti)",
      "expedicao_sso_sessoes_papel_check",
      "expedicao_sso_sessoes_scope_check",
      "expedicao_sso_sessoes_expira_check",
      "expedicao_sso_sessoes_revogado_check",
      "expira_em <= created_at + interval '30 minutes'",
      "token_hash ~ '^[0-9a-f]{64}$'",
    ]) {
      expect(MIGRATION).toContain(trecho);
    }
  });

  it("o apêndice do baseline replica a migration inteira e fica ANTES da varredura anon", () => {
    expect(BASELINE).toContain(MIGRATION.trim());
    const posApendice = BASELINE.indexOf("-- APÊNDICE 0399 — SSO da Expedição");
    const posVarredura = BASELINE.indexOf("-- ---- VARREDURA anon:");
    expect(posApendice).toBeGreaterThan(0);
    expect(posVarredura).toBeGreaterThan(posApendice);
  });

  it("o MANIFEST registra 20261226150000 / 0399_expedicao_sso_jwt", () => {
    expect(MANIFEST).toMatch(/\| `20261226150000` \| `0399_expedicao_sso_jwt` \|/);
  });

  it(".env.example documenta as chaves do SSO (vazias, sem segredo)", () => {
    for (const chave of [
      "EXPEDICAO_SSO_JWT_KEYS=",
      "EXPEDICAO_SSO_JWT_KID=",
      "EXPEDICAO_SSO_SERVICE_SECRET=",
      "EXPEDICAO_SSO_SERVICE_SECRET_PREVIOUS=",
      "EXPEDICAO_SSO_RETENTION_DAYS=",
    ]) {
      expect(ENV_EXAMPLE).toContain(chave);
    }
  });

  it("o JWT é assimétrico (EdDSA/ES256), exp <= 60 s e sem fallback alg none", () => {
    expect(SSO).toContain('SSO_TTL_MAX_SEGUNDOS = 60');
    expect(SSO).toContain('"EdDSA"');
    expect(SSO).toContain('"ES256"');
    expect(SSO).toContain('algBruto === "none"');
    expect(SSO).toContain("cryptoVerify");
    expect(SSO).toContain("SSO_ISS = \"nexus\"");
    expect(SSO).toContain("SSO_AUD = \"expedicao\"");
    expect(SSO).toContain("EXPEDICAO_SSO_JWT_KEYS");
  });

  it("a rota de troca é interna, com segredo/par previous, throttle antes de segredo/audit e no-store", () => {
    expect(ROTA).toContain('from("expedicao_sso_replay")');
    expect(ROTA).toContain('from("expedicao_sso_sessoes")');
    expect(ROTA).toContain("EXPEDICAO_SSO_SERVICE_SECRET");
    expect(ROTA).toContain("EXPEDICAO_SSO_SERVICE_SECRET_PREVIOUS");
    expect(ROTA).toContain("timingSafeEqual");
    expect(ROTA).toContain(".strict()");
    expect(ROTA).toContain("no-store");
    expect(ROTA).toContain('erroReplay.code === "23505"');
    expect(ROTA).toContain("hashTokenSessao(token)");
    expect(ROTA).toContain("lerCorpoComTeto");
    expect(ROTA).toContain("TextDecoder");
    // F-1: segredo inválido tem balde (hash+global) antes de audit/DB/body;
    // chamador válido só é limitado por org/sub após validar a asserção.
    expect(ROTA).toContain("expedicao_sso_exchange_invalid_global");
    expect(ROTA).toContain("expedicao_sso_exchange_invalid_audit");
    expect(ROTA.indexOf('authRateLimited("expedicao_sso_exchange_invalid_global"')).toBeLessThan(
      ROTA.indexOf('action: "expedicao.sso_assertion_invalid"', ROTA.indexOf('authRateLimited("expedicao_sso_exchange_invalid_global"')),
    );
    expect(ROTA.indexOf('authRateLimited("expedicao_sso_exchange", `org:')).toBeGreaterThan(
      ROTA.indexOf("validarAssercaoSso(parsed.data.assertion)"),
    );
    expect(ROTA).not.toContain('"sso", { ip:');
  });

  it("F-4/F-5/F-6: sessão revalidável/revogável, expurgo L5 no cron e runbook de rotação existem", () => {
    const sessao = readFileSync(join(RAIZ, "lib", "expedicao-bff", "sessao.ts"), "utf8");
    expect(sessao).toContain("export async function validarSessaoSso");
    expect(sessao).toContain("export async function revogarSessaoSso");
    expect(sessao).toContain("revogado_em");
    expect(sessao).toContain("revogado_motivo");
    const retencao = readFileSync(
      join(RAIZ, "app", "api", "v1", "cron", "data-retention", "route.ts"),
      "utf8",
    );
    expect(retencao).toContain('"fn_expedicao_sso_expurgar"');
    expect(retencao).toContain("EXPEDICAO_SSO_RETENTION_DAYS");
    const runbook = readFileSync(
      join(RAIZ, "docs", "runbooks", "expedicao-sso-rotacao-segredo.md"),
      "utf8",
    );
    expect(runbook).toContain("EXPEDICAO_SSO_SERVICE_SECRET_PREVIOUS");
    expect(runbook).toContain("24 h");
  });
});
