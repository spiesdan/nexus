import { beforeAll, describe, expect, it } from "vitest";

import { motivoDoErro, sql } from "./psql-transporte";

/**
 * 0398 — PONTE MIT DA EXPEDIÇÃO (P1): RLS, unicidade e idempotência da base.
 *
 * Medido em Postgres real (baseline aplicado):
 *  - as 5 tabelas nascem com RLS ligada;
 *  - anon/authenticated não leem conexão/endpoints/inbox/outbox (permission
 *    denied), só a correspondência da PRÓPRIA org (viewer lê, motorista não);
 *  - `expedicao_conexoes` é 1:1 org↔company e exige credencial cifrada
 *    completa (nunca campo parcial/plaintext);
 *  - `expedicao_correspondencia` é única nos dois sentidos dentro da org;
 *  - `expedicao_webhook_inbox` deduplica (org, event_id), aceita o mesmo
 *    event_id em outra org e rejeita endpoint de outra org (FK composta);
 *  - `expedicao_outbox` deduplica (org, idempotency_key) e recusa payload
 *    que não é objeto;
 *  - `expedicao_webhook_endpoints` tem token só como hash hex e um por org+modo.
 */
const ORG_A = "0e0398bb-0000-4000-8000-000000000001";
const ORG_B = "0e0398bb-0000-4000-8000-000000000002";
const USER_VIEWER_A = "0e0398bb-1111-4000-8000-000000000001";
const USER_VIEWER_B = "0e0398bb-1111-4000-8000-000000000002";
const USER_MOTORISTA_A = "0e0398bb-1111-4000-8000-000000000003";
const COMPANY_A = "0e0398bb-2222-4000-8000-000000000001";
const COMPANY_B = "0e0398bb-2222-4000-8000-000000000002";
const HASH_ROTA_A = "a".repeat(64);
const HASH_ROTA_B = "b".repeat(64);
const HASH_PAYLOAD = "c".repeat(64);
const NEXUS_1 = "0e0398bb-3333-4000-8000-000000000001";
const FLEET_1 = "0e0398bb-4444-4000-8000-000000000001";
const HEX_A = "\\x0102030405060708";

function comoUsuario(userId: string, query: string): string {
  return sql(`
    set role authenticated;
    select set_config('request.jwt.claims', '{"sub":"${userId}"}', false);
    ${query}
  `)
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean)
    .at(-1) as string;
}

function erro(script: string): string {
  try {
    sql(script);
    return "";
  } catch (e) {
    return motivoDoErro(e);
  }
}

function erroComo(userId: string, query: string): string {
  return erro(`
    set role authenticated;
    select set_config('request.jwt.claims', '{"sub":"${userId}"}', false);
    ${query};
  `);
}

beforeAll(() => {
  sql(`
    insert into auth.users (id, email) values
      ('${USER_VIEWER_A}', 'viewer-a@expedicao-inv.test'),
      ('${USER_VIEWER_B}', 'viewer-b@expedicao-inv.test'),
      ('${USER_MOTORISTA_A}', 'motorista-a@expedicao-inv.test')
      on conflict (id) do nothing;

    insert into public.organizations (id, slug, legal_name, display_name) values
      ('${ORG_A}', 'expedicao-ponte-inv-a', 'Expedição Ponte A', 'Expedição A'),
      ('${ORG_B}', 'expedicao-ponte-inv-b', 'Expedição Ponte B', 'Expedição B')
      on conflict (id) do nothing;

    insert into public.user_organizations (user_id, organization_id, role, accepted_at) values
      ('${USER_VIEWER_A}', '${ORG_A}', 'viewer', now()),
      ('${USER_VIEWER_B}', '${ORG_B}', 'viewer', now()),
      ('${USER_MOTORISTA_A}', '${ORG_A}', 'motorista', now())
      on conflict do nothing;
  `);
});

describe("RLS e grants das tabelas da ponte", () => {
  it("as 5 tabelas têm RLS ligada", () => {
    const linhas = sql(`
      select c.relname || ':' || c.relrowsecurity
        from pg_class c join pg_namespace n on n.oid = c.relnamespace
       where n.nspname = 'public'
         and c.relname in ('expedicao_conexoes','expedicao_correspondencia',
                           'expedicao_webhook_endpoints','expedicao_webhook_inbox',
                           'expedicao_outbox')
       order by c.relname
    `);
    expect(linhas.split("\n").filter(Boolean)).toEqual([
      "expedicao_conexoes:true",
      "expedicao_correspondencia:true",
      "expedicao_outbox:true",
      "expedicao_webhook_endpoints:true",
      "expedicao_webhook_inbox:true",
    ]);
  });

  it("authenticated não acessa conexão/endpoint/inbox/outbox; anon também não", () => {
    for (const tabela of [
      "expedicao_conexoes",
      "expedicao_webhook_endpoints",
      "expedicao_webhook_inbox",
      "expedicao_outbox",
    ]) {
      expect(erroComo(USER_VIEWER_A, `select count(*) from public.${tabela}`)).toContain(
        "permission denied",
      );
      expect(erro(`set role anon; select count(*) from public.${tabela};`)).toContain(
        "permission denied",
      );
    }
  });

  it("correspondência: viewer lê só a própria org, motorista não lê e authenticated não escreve", () => {
    sql(`
      insert into public.expedicao_correspondencia
        (organization_id, entidade, nexus_id, fleetbase_id)
      values
        ('${ORG_A}', 'carga', '${NEXUS_1}', '${FLEET_1}'),
        ('${ORG_B}', 'carga', '${NEXUS_1}', '${FLEET_1}')
      on conflict do nothing;
    `);

    expect(
      comoUsuario(USER_VIEWER_A, `select count(*) from public.expedicao_correspondencia`),
    ).toBe("1");
    expect(
      comoUsuario(USER_VIEWER_B, `select count(*) from public.expedicao_correspondencia`),
    ).toBe("1");
    // Cada viewer enxerga SÓ a própria org (cross-org = 0).
    expect(
      comoUsuario(
        USER_VIEWER_A,
        `select count(*) from public.expedicao_correspondencia where organization_id = '${ORG_B}'`,
      ),
    ).toBe("0");
    expect(
      comoUsuario(
        USER_VIEWER_B,
        `select count(*) from public.expedicao_correspondencia where organization_id = '${ORG_A}'`,
      ),
    ).toBe("0");
    expect(
      comoUsuario(USER_MOTORISTA_A, `select count(*) from public.expedicao_correspondencia`),
    ).toBe("0");
    expect(
      erroComo(
        USER_VIEWER_A,
        `insert into public.expedicao_correspondencia (organization_id, entidade, nexus_id, fleetbase_id)
         values ('${ORG_A}', 'carga', '0e0398bb-5555-4000-8000-000000000001', '0e0398bb-5555-4000-8000-000000000002')`,
      ),
    ).toContain("permission denied");
  });

  it("correspondência é única nos dois sentidos dentro da org e entidade é whitelist", () => {
    expect(
      erro(`
        insert into public.expedicao_correspondencia (organization_id, entidade, nexus_id, fleetbase_id)
        values ('${ORG_A}', 'carga', '${NEXUS_1}', '0e0398bb-6666-4000-8000-000000000001')
      `),
    ).toContain("expedicao_correspondencia_nexus_key");
    expect(
      erro(`
        insert into public.expedicao_correspondencia (organization_id, entidade, nexus_id, fleetbase_id)
        values ('${ORG_A}', 'carga', '0e0398bb-6666-4000-8000-000000000002', '${FLEET_1}')
      `),
    ).toContain("expedicao_correspondencia_fleetbase_key");
    expect(
      erro(`
        insert into public.expedicao_correspondencia (organization_id, entidade, nexus_id, fleetbase_id)
        values ('${ORG_A}', 'entidade-inventada', '${NEXUS_1}', '0e0398bb-6666-4000-8000-000000000003')
      `),
    ).toContain("expedicao_correspondencia_entidade_check");
    // IDs textuais aceitam papel ('viewer') e metadata guarda o número visível.
    sql(`
      insert into public.expedicao_correspondencia
        (organization_id, entidade, nexus_id, fleetbase_id, metadata)
      values ('${ORG_A}', 'papel', 'viewer', 'role-viewer', '{"numero_visivel":42}'::jsonb)
      on conflict do nothing;
    `);
    expect(
      sql(`select metadata->>'numero_visivel' from public.expedicao_correspondencia
            where organization_id='${ORG_A}' and entidade='papel' and nexus_id='viewer'`),
    ).toBe("42");
    expect(
      erro(`
        insert into public.expedicao_correspondencia
          (organization_id, entidade, nexus_id, fleetbase_id, metadata)
        values ('${ORG_A}', 'carga', 'x-meta-array', 'x-meta-array', '[]'::jsonb)
      `),
    ).toContain("expedicao_correspondencia_metadata_objeto");
  });
});

describe("conexões por organização", () => {
  it("aceita credencial cifrada completa e recusa credencial parcial", () => {
    sql(`
      insert into public.expedicao_conexoes
        (organization_id, company_uuid, ativa, credencial_cifrada, credencial_iv, credencial_tag, credencial_kid, credencial_ultimos4)
      values
        ('${ORG_A}', '${COMPANY_A}', true, '${HEX_A}'::bytea, '\\x0102030405060708090a0b0c'::bytea,
         '\\x0102030405060708090a0b0c0d0e0f10'::bytea, 'v1', '0001')
      on conflict do nothing;
    `);
    expect(
      erro(`
        insert into public.expedicao_conexoes
          (organization_id, company_uuid, credencial_cifrada)
        values ('${ORG_B}', '${COMPANY_B}', '${HEX_A}'::bytea)
      `),
    ).toContain("expedicao_conexoes_credencial_completa");
  });

  it("é 1:1 org↔company (unique nos dois lados)", () => {
    expect(
      erro(`
        insert into public.expedicao_conexoes (organization_id, company_uuid)
        values ('${ORG_B}', '${COMPANY_A}')
      `),
    ).toContain("expedicao_conexoes_company_uuid_key");
    expect(
      erro(`
        insert into public.expedicao_conexoes (organization_id, company_uuid)
        values ('${ORG_A}', '${COMPANY_B}')
      `),
    ).toContain("expedicao_conexoes_organization_id_key");
  });

  it("origem_url exige https sem userinfo e recusa http/esquema/espaço/userinfo (R-1)", () => {
    for (const origem of [
      "http://zona.invalid",
      "ftp://zona.invalid",
      "https://zona.invalid com espaco",
      "https://user:senha@zona.invalid",
      "https://user@zona.invalid",
      "http://169.254.169.254/latest",
    ]) {
      expect(
        erro(`
          insert into public.expedicao_conexoes (organization_id, company_uuid, origem_url)
          values ('${ORG_B}', '${COMPANY_B}', '${origem}')
        `),
        origem,
      ).toContain("expedicao_conexoes_origem_url_check");
    }
    // HTTPS válido é aceito (host/IP privado é bloqueado no BFF antes do uso).
    sql(`
      insert into public.expedicao_conexoes (organization_id, company_uuid, origem_url)
      values ('${ORG_B}', '${COMPANY_B}', 'https://zona.example.invalid/base')
      on conflict do nothing;
    `);
    expect(
      sql(`select origem_url from public.expedicao_conexoes where organization_id = '${ORG_B}'`),
    ).toBe("https://zona.example.invalid/base");
  });
});

describe("webhook endpoints, inbox e outbox", () => {
  it("endpoint: hash de rota hex, segredo completo, um por org+modo", () => {
    sql(`
      insert into public.expedicao_webhook_endpoints
        (id, organization_id, modo, rota_token_hash, segredo_cifrado, segredo_iv, segredo_tag, segredo_kid)
      values
        ('0e0398bb-7777-4000-8000-000000000001', '${ORG_A}', 'teste', '${HASH_ROTA_A}', '${HEX_A}'::bytea,
         '\\x0102030405060708090a0b0c'::bytea, '\\x0102030405060708090a0b0c0d0e0f10'::bytea, 'v1'),
        ('0e0398bb-7777-4000-8000-000000000002', '${ORG_B}', 'teste', '${HASH_ROTA_B}', '${HEX_A}'::bytea,
         '\\x0102030405060708090a0b0c'::bytea, '\\x0102030405060708090a0b0c0d0e0f10'::bytea, 'v1')
      on conflict do nothing;
    `);
    expect(
      erro(`
        insert into public.expedicao_webhook_endpoints
          (organization_id, modo, rota_token_hash, segredo_cifrado, segredo_iv, segredo_tag, segredo_kid)
        values ('${ORG_A}', 'live', 'token-em-texto', '${HEX_A}'::bytea,
         '\\x0102030405060708090a0b0c'::bytea, '\\x0102030405060708090a0b0c0d0e0f10'::bytea, 'v1')
      `),
    ).toContain("expedicao_webhook_endpoints_rota_hash_formato");
    expect(
      erro(`
        insert into public.expedicao_webhook_endpoints
          (organization_id, modo, rota_token_hash, segredo_cifrado, segredo_iv, segredo_tag, segredo_kid)
        values ('${ORG_A}', 'teste', '${"d".repeat(64)}', '${HEX_A}'::bytea,
         '\\x0102030405060708090a0b0c'::bytea, '\\x0102030405060708090a0b0c0d0e0f10'::bytea, 'v1')
      `),
    ).toContain("expedicao_webhook_endpoints_org_modo_key");
  });

  it("inbox: deduplica (org, event_id), aceita em outra org e recusa endpoint de outra org", () => {
    sql(`
      insert into public.expedicao_webhook_inbox
        (organization_id, endpoint_id, event_id, event_type, payload_hash)
      values
        ('${ORG_A}', '0e0398bb-7777-4000-8000-000000000001', 'evt-1', 'manifest.published', '${HASH_PAYLOAD}')
      on conflict do nothing;
    `);
    expect(
      erro(`
        insert into public.expedicao_webhook_inbox
          (organization_id, endpoint_id, event_id, event_type, payload_hash)
        values ('${ORG_A}', '0e0398bb-7777-4000-8000-000000000001', 'evt-1', 'manifest.published', '${"e".repeat(64)}')
      `),
    ).toContain("expedicao_webhook_inbox_org_event_key");
    sql(`
      insert into public.expedicao_webhook_inbox
        (organization_id, endpoint_id, event_id, event_type, payload_hash)
      values
        ('${ORG_B}', '0e0398bb-7777-4000-8000-000000000002', 'evt-1', 'manifest.published', '${HASH_PAYLOAD}')
      on conflict do nothing;
    `);
    expect(
      erro(`
        insert into public.expedicao_webhook_inbox
          (organization_id, endpoint_id, event_id, event_type, payload_hash)
        values ('${ORG_A}', '0e0398bb-7777-4000-8000-000000000002', 'evt-xorg', 'manifest.published', '${HASH_PAYLOAD}')
      `),
    ).toContain("expedicao_webhook_inbox_endpoint_fkey");
    expect(
      erro(`
        insert into public.expedicao_webhook_inbox
          (organization_id, endpoint_id, event_id, event_type, payload_hash)
        values ('${ORG_A}', '0e0398bb-7777-4000-8000-000000000001', 'evt-status', 'manifest.published', 'nao-hex')
      `),
    ).toContain("expedicao_webhook_inbox_payload_hash_formato");
  });

  it("outbox: unique org+idempotency_key, mesma chave em outra org convive, payload precisa ser objeto", () => {
    sql(`
      insert into public.expedicao_outbox (organization_id, idempotency_key, operacao, payload)
      values
        ('${ORG_A}', 'pedido:0e0398bb-3333-4000-8000-000000000001', 'criar_pedido', '{"numero":1}'::jsonb),
        ('${ORG_B}', 'pedido:0e0398bb-3333-4000-8000-000000000001', 'criar_pedido', '{"numero":1}'::jsonb)
      on conflict do nothing;
    `);
    expect(
      erro(`
        insert into public.expedicao_outbox (organization_id, idempotency_key, operacao, payload)
        values ('${ORG_A}', 'pedido:0e0398bb-3333-4000-8000-000000000001', 'criar_pedido', '{}'::jsonb)
      `),
    ).toContain("expedicao_outbox_org_idem_key");
    expect(
      erro(`
        insert into public.expedicao_outbox (organization_id, idempotency_key, operacao, payload)
        values ('${ORG_A}', 'payload-array', 'criar_pedido', '[]'::jsonb)
      `),
    ).toContain("expedicao_outbox_payload_objeto");
  });
});
