/**
 * 0377 — `fiscal_action_proposals` é service-role-only de verdade.
 *
 * A tabela guarda o hash do código de confirmação e o estado anterior da nota.
 * Não há tela para ela: a única entrada é o ingest (service role) e a única
 * saída é a execução (service role). Por isso: RLS ligada, NENHUMA policy e
 * nenhum grant para `anon`/`authenticated`.
 *
 * A conexão do teste é o superusuário `postgres` (`rolbypassrls`); ler com ele
 * mede só que a tabela existe. A leitura permitida é feita como `service_role`
 * (`set role`) e a negativa como `authenticated`/`anon`, na leitura e na
 * escrita.
 */
import { execFileSync } from "node:child_process";

import { beforeAll, describe, expect, it } from "vitest";

const container = process.env.TEST_DB_CONTAINER;
if (!container) throw new Error("TEST_DB_CONTAINER not set — rode via `pnpm test:db`");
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

function sqlRecusado(script: string): string {
  try {
    sql(script);
  } catch (erro) {
    return String(erro);
  }
  throw new Error("o banco aceitou uma operação que deveria ser negada");
}

const ORG_A = "0377aaaa-0000-4000-8000-000000000001";
const ORG_B = "0377bbbb-0000-4000-8000-000000000002";
const USER = "0377cccc-0000-4000-8000-000000000003";
const NOTA_A = "0377dddd-0000-4000-8000-000000000004";
const PROPOSTA_A = "0377eeee-0000-4000-8000-000000000005";

beforeAll(() => {
  sql(`
    insert into auth.users (id) values ('${USER}') on conflict (id) do nothing;
    insert into public.organizations (id, slug, display_name, legal_name) values
      ('${ORG_A}', 'proposta-a', 'Proposta A', 'Proposta A'),
      ('${ORG_B}', 'proposta-b', 'Proposta B', 'Proposta B')
    on conflict (id) do nothing;
    insert into public.invoices (id, organization_id, serie, total_cents, status) values
      ('${NOTA_A}', '${ORG_A}', '1', 10000, 'erro')
    on conflict (id) do nothing;
    insert into public.fiscal_action_proposals
      (id, organization_id, invoice_id, action, payload, payload_hash,
       estado_antes, requested_by_user_id, token_hash, token_salt, expires_at)
    values
      ('${PROPOSTA_A}', '${ORG_A}', '${NOTA_A}', 'corrigir', '{}'::jsonb, 'hash',
       '{"status":"erro"}'::jsonb, '${USER}', 'token', 'salt', now() + interval '5 minutes')
    on conflict (id) do nothing;
  `);
});

describe("RLS de fiscal_action_proposals (0377)", () => {
  it("RLS ligada, NENHUMA policy e nenhum grant a anon/authenticated", () => {
    const out = sql(`
      select relrowsecurity::text from pg_class where oid = 'public.fiscal_action_proposals'::regclass;
      select count(*) from pg_policy where polrelid = 'public.fiscal_action_proposals'::regclass;
      select count(*) from information_schema.role_table_grants
       where table_name = 'fiscal_action_proposals' and grantee in ('anon', 'authenticated');
    `);
    const [rls, policies, grants] = out.split("\n").map((l) => l.trim());
    expect(rls).toBe("true");
    expect(policies).toBe("0");
    expect(grants).toBe("0");
  });

  it("authenticated e anon não leem a tabela", () => {
    for (const papel of ["authenticated", "anon"]) {
      let negado = false;
      let linhas = "";
      try {
        linhas = sql(`
          set role ${papel};
          select set_config('request.jwt.claims', '', false);
          select count(*) from public.fiscal_action_proposals;
        `);
      } catch (erro) {
        negado = String(erro).includes("permission denied");
      }
      expect(negado || linhas.split("\n").filter(Boolean).pop() === "0").toBe(true);
    }
  });

  it("service role (set role) lê a proposta", () => {
    const out = sql(`
      set role service_role;
      select count(*) from public.fiscal_action_proposals where id = '${PROPOSTA_A}'::uuid;
    `);
    expect(Number(out.split("\n").filter(Boolean).pop())).toBe(1);
  });

  it("escrita negada a authenticated e anon (insert, update e delete)", () => {
    const escrita = [
      `insert into public.fiscal_action_proposals
         (organization_id, invoice_id, action, payload, payload_hash, estado_antes,
          requested_by_user_id, token_hash, token_salt, expires_at)
         values ('${ORG_A}'::uuid, '${NOTA_A}'::uuid, 'cancelar', '{}'::jsonb, 'h',
                 '{}'::jsonb, '${USER}'::uuid, 't', 's', now() + interval '5 minutes')`,
      `update public.fiscal_action_proposals set status = 'dead' where id = '${PROPOSTA_A}'::uuid`,
      `delete from public.fiscal_action_proposals where id = '${PROPOSTA_A}'::uuid`,
    ];
    for (const papel of ["authenticated", "anon"]) {
      for (const comando of escrita) {
        const erro = sqlRecusado(`
          set role ${papel};
          select set_config('request.jwt.claims', '', false);
          ${comando};
        `);
        expect(erro, `${papel} conseguiu: ${comando}`).toContain("permission denied");
      }
    }
  });

  it("o CHECK mata ação fora do vocabulário e tentativa acima de 3", () => {
    const acao = sqlRecusado(`
      insert into public.fiscal_action_proposals
        (organization_id, invoice_id, action, payload, payload_hash, estado_antes,
         requested_by_user_id, token_hash, token_salt, expires_at)
      values ('${ORG_A}'::uuid, '${NOTA_A}'::uuid, 'xml_livre', '{}'::jsonb, 'h',
              '{}'::jsonb, '${USER}'::uuid, 't', 's', now() + interval '5 minutes');
    `);
    expect(acao).toContain("fiscal_action_proposals_action_check");

    const tentativas = sqlRecusado(`
      update public.fiscal_action_proposals set attempts = 4 where id = '${PROPOSTA_A}'::uuid;
    `);
    expect(tentativas).toContain("fiscal_action_proposals_attempts_check");
  });

  it("consumida sem data é recusada; cancelada com data também", () => {
    const semData = sqlRecusado(`
      update public.fiscal_action_proposals set status = 'consumed' where id = '${PROPOSTA_A}'::uuid;
    `);
    expect(semData).toContain("fiscal_action_proposals_consumida_datada");

    const comData = sqlRecusado(`
      update public.fiscal_action_proposals
         set status = 'pending', consumed_at = now()
       where id = '${PROPOSTA_A}'::uuid;
    `);
    expect(comData).toContain("fiscal_action_proposals_consumida_datada");
  });

  it("confirmação de inbound não é aceita como origem do consumo", () => {
    const erro = sqlRecusado(`
      update public.fiscal_action_proposals
         set status = 'consumed', consumed_at = now(), consumed_from = 'inbound'
       where id = '${PROPOSTA_A}'::uuid;
    `);
    expect(erro).toContain("fiscal_action_proposals_consumed_from_check");
  });
});
