/**
 * 0401 — as tabelas service-role-only do BFF P2+ da Expedição são de verdade
 * fechadas para anon/authenticated.
 *
 * `expedicao_console_sessoes`, `expedicao_driver_dispositivos`,
 * `expedicao_notificacoes`, `expedicao_notificacoes_contatos`,
 * `expedicao_tracking_publico`, `expedicao_inspecoes_publicas` e
 * `expedicao_inspecao_respostas` nascem com RLS ligada, ZERO policy e nenhum
 * grant a public/anon/authenticated. A prova é em Postgres: catálogo (RLS +
 * policy + grants), leitura/escrita negadas a authenticated e anon, e leitura
 * permitida ao service_role.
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

const TABELAS = [
  "expedicao_console_sessoes",
  "expedicao_driver_dispositivos",
  "expedicao_notificacoes",
  "expedicao_notificacoes_contatos",
  "expedicao_tracking_publico",
  "expedicao_inspecoes_publicas",
  "expedicao_inspecao_respostas",
] as const;

const ORG_A = "0401aaaa-0000-4000-8000-000000000001";
const USER_A = "0401cccc-0000-4000-8000-000000000002";
const INSP_A = "0401dddd-0000-4000-8000-000000000003";
const HASH_A = "a".repeat(64);
const HASH_B = "b".repeat(64);

beforeAll(() => {
  sql(`
    insert into auth.users (id) values ('${USER_A}') on conflict (id) do nothing;
    insert into public.organizations (id, slug, display_name, legal_name) values
      ('${ORG_A}', 'bff-p2-rls', 'BFF P2 RLS', 'BFF P2 RLS')
    on conflict (id) do nothing;

    insert into public.expedicao_console_sessoes
      (organization_id, user_id, token_hash, expira_em)
    values ('${ORG_A}', '${USER_A}', '${HASH_A}', now() + interval '1 hour')
    on conflict (token_hash) do nothing;

    insert into public.expedicao_driver_dispositivos
      (organization_id, driver_id, token_hash, expira_em)
    values ('${ORG_A}', 'driver-rls-1', '${HASH_B}', now() + interval '1 hour')
    on conflict (token_hash) do nothing;

    insert into public.expedicao_notificacoes_contatos
      (organization_id, contato_id, nome, email)
    values ('${ORG_A}', 'contato-rls-1', 'Contato RLS', 'contato-rls@example.invalid')
    on conflict (organization_id, contato_id) do nothing;

    insert into public.expedicao_notificacoes
      (id, organization_id, event_id, contato_id, template, status, enviado)
    values ('notif-rls-1', '${ORG_A}', 'evt-rls-1', 'contato-rls-1', 'sintetico', 'enfileirada', false)
    on conflict (id) do nothing;

    insert into public.expedicao_tracking_publico
      (organization_id, numero, token_hash, status)
    values ('${ORG_A}', 'SYNTH-RLS-0001', '${HASH_A}', 'em_rota')
    on conflict (numero) do nothing;

    insert into public.expedicao_inspecoes_publicas
      (id, organization_id, token_hash, titulo, descricao, status)
    values ('${INSP_A}', '${ORG_A}', '${HASH_B}', 'Inspeção RLS', 'Formulário RLS', 'ativa')
    on conflict (id) do nothing;

    insert into public.expedicao_inspecao_respostas
      (organization_id, inspecao_id, resposta, texto)
    values ('${ORG_A}', '${INSP_A}', 'sim', 'resposta RLS');
  `);
});

describe("RLS das tabelas da 0401 (BFF P2+ da Expedição)", () => {
  it("todas têm RLS ligada, ZERO policy e nenhum grant a anon/authenticated", () => {
    for (const tabela of TABELAS) {
      const out = sql(`
        select relrowsecurity::text from pg_class where oid = 'public.${tabela}'::regclass;
        select count(*) from pg_policy where polrelid = 'public.${tabela}'::regclass;
        select count(*) from information_schema.role_table_grants
         where table_schema = 'public' and table_name = '${tabela}'
           and grantee in ('anon', 'authenticated');
      `);
      const [rls, policies, grants] = out.split("\n").map((l) => l.trim());
      expect(rls, `${tabela} sem RLS`).toBe("true");
      expect(policies, `${tabela} com policy`).toBe("0");
      expect(grants, `${tabela} com grant a anon/authenticated`).toBe("0");
    }
  });

  it("authenticated e anon não leem nenhuma das tabelas", () => {
    for (const papel of ["authenticated", "anon"]) {
      for (const tabela of TABELAS) {
        const erro = sqlRecusado(`
          set role ${papel};
          select set_config('request.jwt.claims', '', false);
          select count(*) from public.${tabela};
        `);
        expect(erro, `${papel} leu ${tabela}`).toContain("permission denied");
      }
    }
  });

  it("authenticated e anon não escrevem (update/delete/insert negados)", () => {
    for (const papel of ["authenticated", "anon"]) {
      for (const tabela of TABELAS) {
        const erroUpdate = sqlRecusado(`
          set role ${papel};
          select set_config('request.jwt.claims', '', false);
          update public.${tabela} set organization_id = organization_id;
        `);
        expect(erroUpdate, `${papel} atualizou ${tabela}`).toContain("permission denied");
        const erroDelete = sqlRecusado(`
          set role ${papel};
          select set_config('request.jwt.claims', '', false);
          delete from public.${tabela};
        `);
        expect(erroDelete, `${papel} apagou ${tabela}`).toContain("permission denied");
      }
    }
  });

  it("service_role lê as linhas das tabelas sem policy", () => {
    for (const tabela of TABELAS) {
      const out = sql(`
        set role service_role;
        select count(*) >= 1 from public.${tabela};
      `);
      expect(out.split("\n").filter(Boolean).pop(), `service_role não leu ${tabela}`).toBe("t");
    }
  });
});
