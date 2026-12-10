/**
 * 0376 — `daily_report_sends` é service-role-only de verdade.
 *
 * A tabela guarda o envio do relatório das 18:00 e a unique `(organization_id,
 * dia)` é a idempotência do cron. Não há tela para ela: RLS ligada, NENHUMA
 * policy e nenhum grant para `anon`/`authenticated` — só o admin client (service
 * role) lê e escreve.
 *
 * ═══ POR QUE NÃO BASTA "POSTGRES LÊ" ═══
 *
 * A conexão do teste é o superusuário `postgres` (`rolbypassrls`): ler com ele
 * não mede grant nem policy, mede só que a tabela existe. Aqui a leitura
 * permitida é feita como `service_role` (`set role`) e a negativa é exercitada
 * como `authenticated` e `anon`, na leitura e em INSERT/UPDATE/DELETE.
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

/** Roda um script que DEVE ser recusado; devolve a mensagem do erro. */
function sqlRecusado(script: string): string {
  try {
    sql(script);
  } catch (erro) {
    return String(erro);
  }
  throw new Error("o banco aceitou uma operação que deveria ser negada");
}

const ORG_A = "0376aaaa-0000-4000-8000-000000000001";
const ORG_B = "0376bbbb-0000-4000-8000-000000000002";

beforeAll(() => {
  sql(`
    insert into public.organizations (id, slug, display_name, legal_name) values
      ('${ORG_A}', 'relatorio-a', 'Relatório A', 'Relatório A'),
      ('${ORG_B}', 'relatorio-b', 'Relatório B', 'Relatório B')
    on conflict (id) do nothing;

    insert into public.daily_report_sends (organization_id, dia, status) values
      ('${ORG_A}'::uuid, '2026-12-09', 'enviado'),
      ('${ORG_B}'::uuid, '2026-12-09', 'enviado')
    on conflict (organization_id, dia) do nothing;
  `);
});

describe("RLS de daily_report_sends (0376)", () => {
  it("RLS ligada, NENHUMA policy e nenhum grant a anon/authenticated", () => {
    const out = sql(`
      select relrowsecurity::text from pg_class where oid = 'public.daily_report_sends'::regclass;
      select count(*) from pg_policy where polrelid = 'public.daily_report_sends'::regclass;
      select count(*) from information_schema.role_table_grants
       where table_name = 'daily_report_sends' and grantee in ('anon', 'authenticated');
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
          select count(*) from public.daily_report_sends;
        `);
      } catch (erro) {
        negado = String(erro).includes("permission denied");
      }
      expect(negado || linhas.split("\n").filter(Boolean).pop() === "0").toBe(true);
    }
  });

  it("service role (set role) lê as duas organizações", () => {
    const out = sql(`
      set role service_role;
      select count(*) from public.daily_report_sends;
    `);
    expect(Number(out.split("\n").filter(Boolean).pop())).toBeGreaterThanOrEqual(2);
  });

  it("escrita negada a authenticated e anon (insert, update e delete)", () => {
    const escrita = [
      `insert into public.daily_report_sends (organization_id, dia, status)
         values ('${ORG_A}'::uuid, '2026-12-10', 'enviando')`,
      `update public.daily_report_sends set status = 'falhou' where organization_id = '${ORG_A}'::uuid`,
      `delete from public.daily_report_sends where organization_id = '${ORG_A}'::uuid`,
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

  it("um envio por organização e dia (unique é a idempotência)", () => {
    const erro = sqlRecusado(`
      insert into public.daily_report_sends (organization_id, dia, status)
      values ('${ORG_A}'::uuid, '2026-12-09', 'enviando');
    `);
    expect(erro).toContain("duplicate key");
  });

  it("nenhuma função pública alcança a tabela — não há RPC para anon/authenticated", () => {
    const out = sql(`
      select count(*)
        from pg_proc p
        join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'public' and p.prosrc ilike '%daily_report_sends%';
    `);
    expect(Number(out.split("\n").filter(Boolean).pop())).toBe(0);
  });
});
