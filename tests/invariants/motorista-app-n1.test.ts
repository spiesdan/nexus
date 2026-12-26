import { execFileSync } from "node:child_process";

import { beforeAll, describe, expect, it } from "vitest";

/**
 * APP MOTORISTA N1 (0397): papel `motorista`, credencial `ndm_`, idempotência
 * por driver, revogação por trigger, colunas de chegada e expurgo LGPD.
 *
 * Roda no Postgres real do `pnpm test:db` (cada arquivo recebe um clone do
 * baseline). As duas tabelas novas nascem sem grants para anon/authenticated;
 * qualquer SELECT direto como esses papéis precisa falhar por permissão.
 */

const container = process.env.TEST_DB_CONTAINER;
if (!container) {
  throw new Error("TEST_DB_CONTAINER not set — rode esta suíte via `pnpm test:db`");
}
const containerName: string = container;

function sql(script: string): string {
  return execFileSync(
    "docker",
    [
      "exec",
      "-i",
      containerName,
      "psql",
      "-U",
      "postgres",
      "-d",
      "postgres",
      "-v",
      "ON_ERROR_STOP=1",
      "-tA",
      "-f",
      "-",
    ],
    { input: script, encoding: "utf8" },
  ).trim();
}

function erro(script: string): string | null {
  try {
    execFileSync(
      "docker",
      [
        "exec",
        "-i",
        containerName,
        "psql",
        "-U",
        "postgres",
        "-d",
        "postgres",
        "-v",
        "ON_ERROR_STOP=1",
        "-tA",
        "-f",
        "-",
      ],
      { input: script, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"] },
    );
    return null;
  } catch (e) {
    const err = e as { stderr?: Buffer | string; message?: string };
    return String(err.stderr ?? err.message ?? e);
  }
}

function valorComo(userId: string, query: string): string {
  const out = sql(`
    set role authenticated;
    select set_config('request.jwt.claims', '{"sub":"${userId}"}', false);
    ${query}
  `);
  return out.split("\n").filter(Boolean).pop() ?? "";
}

function erroComo(userId: string, query: string): string | null {
  return erro(`
    set role authenticated;
    select set_config('request.jwt.claims', '{"sub":"${userId}"}', false);
    ${query};
  `);
}

const ORG_A = "0ff1ce00-0000-4000-8000-0000000000a1";
const ORG_B = "0ff1ce00-0000-4000-8000-0000000000b1";
const USER_A = "0ff1ce00-1111-4000-8000-0000000000a1"; // motorista
const USER_B = "0ff1ce00-1111-4000-8000-0000000000b1"; // viewer na mesma org
const USER_C = "0ff1ce00-1111-4000-8000-0000000000c1"; // motorista de outro caso
const USER_OTHER = "0ff1ce00-1111-4000-8000-0000000000d1"; // driver da org B
const DRIVER_A = "0ff1ce00-2222-4000-8000-0000000000a1";
const DRIVER_B = "0ff1ce00-2222-4000-8000-0000000000b1";
const DRIVER_C = "0ff1ce00-2222-4000-8000-0000000000c1";
const SHIPMENT_A = "0ff1ce00-3333-4000-8000-0000000000a1";
const SHIPMENT_OLD = "0ff1ce00-3333-4000-8000-0000000000c1";
const SHIPMENT_RECENT = "0ff1ce00-3333-4000-8000-0000000000d1";
const HASH_1 = "a".repeat(64);
const HASH_2 = "b".repeat(64);
const HASH_3 = "c".repeat(64);
const HASH_4 = "d".repeat(64);
const HASH_5 = "e".repeat(64);
const HASH_6 = "f".repeat(64);
const PREFIX = "ndm_0123abcd";

beforeAll(() => {
  sql(`
    insert into auth.users (id, email) values
      ('${USER_A}', 'motorista-a@invariant.test'),
      ('${USER_B}', 'viewer-a@invariant.test'),
      ('${USER_C}', 'motorista-c@invariant.test'),
      ('${USER_OTHER}', 'motorista-b@invariant.test')
      on conflict (id) do nothing;

    insert into public.organizations (id, slug, legal_name, display_name) values
      ('${ORG_A}', 'motorista-inv-a', 'Motorista Inv A', 'Motorista A'),
      ('${ORG_B}', 'motorista-inv-b', 'Motorista Inv B', 'Motorista B')
      on conflict (id) do nothing;

    insert into public.user_organizations (user_id, organization_id, role, accepted_at) values
      ('${USER_A}', '${ORG_A}', 'motorista', now()),
      ('${USER_B}', '${ORG_A}', 'viewer', now()),
      ('${USER_C}', '${ORG_A}', 'motorista', now()),
      ('${USER_OTHER}', '${ORG_B}', 'motorista', now())
      on conflict do nothing;

    insert into public.fleet_drivers (id, organization_id, user_id, nome) values
      ('${DRIVER_A}', '${ORG_A}', '${USER_A}', 'Ana Motorista'),
      ('${DRIVER_B}', '${ORG_B}', '${USER_OTHER}', 'Beto Motorista'),
      ('${DRIVER_C}', '${ORG_A}', '${USER_C}', 'Caio Motorista')
      on conflict (id) do nothing;

    insert into public.shipments (id, organization_id, numero, status) values
      ('${SHIPMENT_A}', '${ORG_A}', 1, 'em_rota'),
      ('${SHIPMENT_OLD}', '${ORG_A}', 2, 'concluida'),
      ('${SHIPMENT_RECENT}', '${ORG_A}', 3, 'concluida')
      on conflict (id) do nothing;

    update public.shipments set finished_at = now() - interval '91 days' where id = '${SHIPMENT_OLD}';
    update public.shipments set finished_at = now() - interval '10 days' where id = '${SHIPMENT_RECENT}';
  `);
});

describe("papel motorista (N0-2)", () => {
  it("o CHECK aceita motorista e fn_role_at_least conhece o rank 0", () => {
    const def = sql(`
      select pg_get_constraintdef(oid)
        from pg_constraint
       where conrelid = 'public.user_organizations'::regclass
         and conname = 'user_organizations_role_check'
    `);
    expect(def).toContain("'motorista'");
    const escada = sql(`
      select pg_get_functiondef(p.oid)
        from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'public' and p.proname = 'fn_role_at_least'
    `);
    expect(escada).toMatch(/'motorista',\s*0/);
    expect(sql(`select public.fn_role_at_least('${ORG_A}', 'viewer')`)).toBe("f");
  });

  it("motorista não entra em fn_user_org_ids nem lê shipments; viewer segue lendo", () => {
    expect(valorComo(USER_A, `select public.fn_role_at_least('${ORG_A}', 'viewer')`)).toBe("f");
    expect(valorComo(USER_A, `select count(*) from public.fn_user_org_ids()`)).toBe("0");
    expect(
      valorComo(USER_A, `select count(*) from public.shipments where organization_id = '${ORG_A}'`),
    ).toBe("0");

    expect(valorComo(USER_B, `select count(*) from public.fn_user_org_ids()`)).toBe("1");
    expect(
      valorComo(USER_B, `select count(*) from public.shipments where organization_id = '${ORG_A}'`),
    ).toBe("3");
  });

  it("fn_role_at_least não está exposta a anon e mantém search_path", () => {
    expect(
      sql(`select has_function_privilege('anon', 'public.fn_role_at_least(uuid,text)', 'execute')`),
    ).toBe("f");
    const cfg = sql(`
      select p.proconfig::text from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'public' and p.proname = 'fn_role_at_least'
    `);
    expect(cfg).toContain("search_path=public");
  });
});

describe("credencial ndm_ e idempotência (N0-3/N0-4)", () => {
  it("aceita credencial válida com TTL 12h e rejeita formato/escopo/TTL/FK errados", () => {
    sql(`
      insert into public.motorista_app_credentials
        (organization_id, user_id, driver_id, token_hash, token_prefix, scope, expires_at, last_seen_at, last_seen_ip)
      values
        ('${ORG_A}', '${USER_A}', '${DRIVER_A}', '${HASH_1}', '${PREFIX}', 'motorista:app', now() + interval '12 hours', now(), '203.0.113.10');
    `);
    expect(
      erro(`insert into public.motorista_app_credentials
        (organization_id, user_id, driver_id, token_hash, token_prefix, scope, expires_at)
        values ('${ORG_A}', '${USER_A}', '${DRIVER_A}', 'curto', '${PREFIX}', 'motorista:app', now() + interval '12 hours')`),
    ).toContain("motorista_app_credentials_token_hash_formato");
    expect(
      erro(`insert into public.motorista_app_credentials
        (organization_id, user_id, driver_id, token_hash, token_prefix, scope, expires_at)
        values ('${ORG_A}', '${USER_A}', '${DRIVER_A}', '${HASH_2}', 'nod_0123abcd', 'motorista:app', now() + interval '12 hours')`),
    ).toContain("motorista_app_credentials_token_prefix_formato");
    expect(
      erro(`insert into public.motorista_app_credentials
        (organization_id, user_id, driver_id, token_hash, token_prefix, scope, expires_at)
        values ('${ORG_A}', '${USER_A}', '${DRIVER_A}', '${HASH_2}', '${PREFIX}', 'admin', now() + interval '12 hours')`),
    ).toContain("motorista_app_credentials_scope_check");
    expect(
      erro(`insert into public.motorista_app_credentials
        (organization_id, user_id, driver_id, token_hash, token_prefix, scope, expires_at)
        values ('${ORG_A}', '${USER_A}', '${DRIVER_A}', '${HASH_2}', '${PREFIX}', 'motorista:app', now() + interval '25 hours')`),
    ).toContain("motorista_app_credentials_ttl_check");
    // FK composta: driver da org B não entra em credencial da org A.
    expect(
      erro(`insert into public.motorista_app_credentials
        (organization_id, user_id, driver_id, token_hash, token_prefix, scope, expires_at)
        values ('${ORG_A}', '${USER_A}', '${DRIVER_B}', '${HASH_2}', '${PREFIX}', 'motorista:app', now() + interval '12 hours')`),
    ).toContain("motorista_app_credentials_driver_fkey");
  });

  it("anon/authenticated não leem credenciais nem idempotência; service_role lê", () => {
    expect(erroComo(USER_A, "select * from public.motorista_app_credentials")).toContain(
      "permission denied",
    );
    expect(erroExtra(`set role anon; select * from public.motorista_app_credentials;`)).toContain(
      "permission denied",
    );
    expect(
      erroExtra(`set role authenticated; select token_hash from public.motorista_app_credentials;`),
    ).toContain("permission denied");
    expect(
      sql(`set role service_role; select count(*) from public.motorista_app_credentials;`)
        .split("\n")
        .filter(Boolean)
        .pop(),
    ).toBe("1");
  });

  it("idempotência tem unique por org+driver+endpoint+key e TTL mínimo de 7 dias", () => {
    sql(`
      insert into public.motorista_app_idempotency
        (organization_id, driver_id, endpoint, key, request_hash, status_code)
      values ('${ORG_A}', '${DRIVER_A}', 'POST orders/x/update-activity', 'k1', '${HASH_1}', 0);
    `);
    // Outro driver da mesma org pode usar a mesma chave (escopo por principal).
    sql(`
      insert into public.motorista_app_idempotency
        (organization_id, driver_id, endpoint, key, request_hash, status_code)
      values ('${ORG_A}', '${DRIVER_C}', 'POST orders/x/update-activity', 'k1', '${HASH_1}', 0);
    `);
    expect(
      erro(`insert into public.motorista_app_idempotency
        (organization_id, driver_id, endpoint, key, request_hash, status_code)
        values ('${ORG_A}', '${DRIVER_A}', 'POST orders/x/update-activity', 'k1', '${HASH_1}', 0)`),
    ).toContain("motorista_app_idempotency_escopo_key");
    expect(
      erro(`insert into public.motorista_app_idempotency
        (organization_id, driver_id, endpoint, key, request_hash, status_code, expires_at)
        values ('${ORG_A}', '${DRIVER_A}', 'POST orders/x/fail', 'k2', '${HASH_1}', 0, now() + interval '1 hour')`),
    ).toContain("motorista_app_idempotency_ttl_minimo");
    expect(erroComo(USER_A, "select * from public.motorista_app_idempotency")).toContain(
      "permission denied",
    );
  });

  it("triggers revogam credenciais em troca de e-mail, vínculo de motorista e membership", () => {
    // Troca de e-mail no auth.users revoga.
    sql(`
      insert into public.motorista_app_credentials
        (organization_id, user_id, driver_id, token_hash, token_prefix, scope, expires_at)
      values ('${ORG_A}', '${USER_A}', '${DRIVER_A}', '${HASH_3}', '${PREFIX}', 'motorista:app', now() + interval '12 hours');
      update auth.users set email = 'motorista-a-trocado@invariant.test' where id = '${USER_A}';
    `);
    expect(
      sql(`select count(*) from public.motorista_app_credentials
            where organization_id = '${ORG_A}' and driver_id = '${DRIVER_A}' and token_hash = '${HASH_3}' and revoked_at is not null`),
    ).toBe("1");

    // Remover vínculo em fleet_drivers.user_id revoga.
    sql(`
      insert into public.motorista_app_credentials
        (organization_id, user_id, driver_id, token_hash, token_prefix, scope, expires_at)
      values ('${ORG_A}', '${USER_A}', '${DRIVER_A}', '${HASH_4}', '${PREFIX}', 'motorista:app', now() + interval '12 hours');
      update public.fleet_drivers set user_id = null where id = '${DRIVER_A}';
    `);
    expect(
      sql(`select count(*) from public.motorista_app_credentials
            where organization_id = '${ORG_A}' and driver_id = '${DRIVER_A}' and token_hash = '${HASH_4}' and revoked_at is not null`),
    ).toBe("1");

    // Rebaixar membership revoga; restaura o motorista para os testes seguintes.
    sql(`
      insert into public.motorista_app_credentials
        (organization_id, user_id, driver_id, token_hash, token_prefix, scope, expires_at)
      values ('${ORG_A}', '${USER_C}', '${DRIVER_C}', '${HASH_5}', '${PREFIX}', 'motorista:app', now() + interval '12 hours');
      update public.user_organizations set role = 'viewer' where user_id = '${USER_C}' and organization_id = '${ORG_A}';
    `);
    expect(
      sql(`select count(*) from public.motorista_app_credentials
            where organization_id = '${ORG_A}' and driver_id = '${DRIVER_C}' and token_hash = '${HASH_5}' and revoked_at is not null`),
    ).toBe("1");
    sql(`
      update public.fleet_drivers set user_id = '${USER_A}' where id = '${DRIVER_A}';
      update public.user_organizations set role = 'motorista' where user_id = '${USER_C}' and organization_id = '${ORG_A}';
    `);
  });
});

describe("chegada e expurgo LGPD (N0-7)", () => {
  it("shipment_orders ganha em_atendimento_em/por anuláveis", () => {
    const cols = sql(`
      select string_agg(column_name || ':' || is_nullable, ',' order by column_name)
        from information_schema.columns
       where table_schema = 'public' and table_name = 'shipment_orders'
         and column_name in ('em_atendimento_em', 'em_atendimento_por')
    `);
    expect(cols).toBe("em_atendimento_em:YES,em_atendimento_por:YES");
  });

  it("fn_motorista_app_expurgar apaga idempotência vencida, credencial antiga, IP >90d e posição 90d pós-conclusão", () => {
    sql(`
      insert into public.motorista_app_idempotency
        (organization_id, driver_id, endpoint, key, request_hash, status_code, created_at, expires_at)
      values
        ('${ORG_A}', '${DRIVER_A}', 'POST antigo', 'velha', '${HASH_2}', 200, now() - interval '10 days', now() - interval '3 days');

      insert into public.motorista_app_credentials
        (organization_id, user_id, driver_id, token_hash, token_prefix, scope, created_at, expires_at, revoked_at)
      values
        ('${ORG_A}', '${USER_A}', '${DRIVER_A}', '${HASH_2}', '${PREFIX}', 'motorista:app',
         now() - interval '60 days', now() - interval '60 days' + interval '12 hours', now() - interval '31 days');

      insert into public.shipment_positions (organization_id, shipment_id, latitude, longitude)
      values
        ('${ORG_A}', '${SHIPMENT_OLD}', -23.5, -46.6),
        ('${ORG_A}', '${SHIPMENT_OLD}', -23.6, -46.7),
        ('${ORG_A}', '${SHIPMENT_RECENT}', -23.5, -46.6);
    `);
    // IP antigo em credencial ainda vigente (sem ser apagada por idade).
    sql(`
      insert into public.motorista_app_credentials
        (organization_id, user_id, driver_id, token_hash, token_prefix, scope, created_at, expires_at, last_seen_at, last_seen_ip)
      values
        ('${ORG_A}', '${USER_C}', '${DRIVER_C}', '${HASH_6}', '${PREFIX}', 'motorista:app',
         now() - interval '1 hour', now() + interval '12 hours', now() - interval '95 days', '198.51.100.7');
    `);

    const resultado = sql(`
      set role service_role;
      select public.fn_motorista_app_expurgar() ->> 'posicoes_apagadas';
    `).split("\n").filter(Boolean).pop();
    expect(resultado).toBe("2");
    expect(
      sql(`select public.fn_motorista_app_expurgar() ->> 'idempotencia_apagadas'`),
    ).toBe("0");
    expect(
      sql(`select count(*) from public.motorista_app_idempotency where organization_id = '${ORG_A}' and key = 'velha'`),
    ).toBe("0");
    expect(
      sql(`select count(*) from public.motorista_app_credentials where organization_id = '${ORG_A}' and token_hash = '${HASH_2}'`),
    ).toBe("0");
    expect(
      sql(`select count(*) from public.shipment_positions where organization_id = '${ORG_A}' and shipment_id = '${SHIPMENT_OLD}'`),
    ).toBe("0");
    expect(
      sql(`select count(*) from public.shipment_positions where organization_id = '${ORG_A}' and shipment_id = '${SHIPMENT_RECENT}'`),
    ).toBe("1");
    expect(
      sql(`select last_seen_ip is null from public.motorista_app_credentials where organization_id = '${ORG_A}' and token_hash = '${HASH_6}'`),
    ).toBe("t");
    expect(
      sql(`select last_seen_ip is not null from public.motorista_app_credentials where organization_id = '${ORG_A}' and token_hash = '${HASH_1}'`),
    ).toBe("t");
  });
});

function erroExtra(script: string): string | null {
  return erro(script);
}
