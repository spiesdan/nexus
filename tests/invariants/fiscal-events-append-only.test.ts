/**
 * 0378 — `fiscal_events` é append-only, inclusive para o service role.
 *
 * O comentário da tabela já dizia "imutável", mas o fluxo da CC-e fazia UPDATE
 * da mesma linha (`registrada_local` → `transmitida`) e apagava a história. O
 * trigger `trg_fiscal_events_append_only` recusa UPDATE e DELETE para qualquer
 * papel que passe pelo Postgres — trigger não é RLS, então o bypass de RLS do
 * service role não bypassa isto.
 *
 * A transição virou evento novo: `carta_correcao_resultado`. Aqui se prova que
 * a linha original continua intacta e que o resultado entra como linha nova.
 */
import { execFileSync } from "node:child_process";

import { beforeAll, describe, expect, it } from "vitest";

const container = process.env.TEST_DB_CONTAINER;
if (!container) throw new Error("TEST_DB_CONTAINER not set — rode via `pnpm test:db`");
const containerName: string = container;

function sql(script: string): string {
  return execFileSync(
    "docker",
    ["exec", "-i", containerName, "psql", "-U", "postgres", "-d", "postgres", "-v", "ON_ERROR_STOP=1", "-tA", "-f", "-"],
    { input: script, encoding: "utf8" },
  ).trim();
}

function sqlRecusado(script: string): string {
  try {
    sql(script);
  } catch (erro) {
    // `execFileSync` põe o texto do Postgres em `stderr`; `erro.message` é só
    // "Command failed: docker exec …". Assertar na mensagem do Node media o
    // wrapper, não o banco — foi o que fez este teste falhar com o trigger certo.
    const e = erro as { stderr?: Buffer | string; message?: string };
    return String(e.stderr ?? e.message ?? erro);
  }
  throw new Error("o banco aceitou uma operação que deveria ser negada");
}

const ORG = "0378aaaa-0000-4000-8000-000000000001";
const USER = "0378cccc-0000-4000-8000-000000000003";
const NOTA = "0378dddd-0000-4000-8000-000000000004";
const CARTA = "0378eeee-0000-4000-8000-000000000005";

beforeAll(() => {
  sql(`
    insert into auth.users (id) values ('${USER}') on conflict (id) do nothing;
    insert into public.organizations (id, slug, display_name, legal_name) values
      ('${ORG}', 'append-only-a', 'Append Only A', 'Append Only A')
    on conflict (id) do nothing;
    insert into public.invoices (id, organization_id, serie, total_cents, status) values
      ('${NOTA}', '${ORG}', '1', 10000, 'autorizada')
    on conflict (id) do nothing;
    insert into public.fiscal_events
      (id, organization_id, invoice_id, tipo, status, mensagem, created_by)
    values
      ('${CARTA}', '${ORG}', '${NOTA}', 'carta_correcao', 'registrada_local',
       '[1/20] correção registrada localmente', '${USER}')
    on conflict (id) do nothing;
  `);
});

describe("fiscal_events append-only (0378)", () => {
  it("UPDATE é recusado pelo trigger, inclusive para superusuário", () => {
    // O trigger é a última linha: prova-se sem `set role`, onde o UPDATE ainda
    // é permitido pela ACL e o erro tem de vir do append-only.
    const erro = sqlRecusado(`
      update public.fiscal_events set status = 'transmitida' where id = '${CARTA}'::uuid;
    `);
    expect(erro).toContain("append-only");
  });

  it("service_role não tem UPDATE nem DELETE: a ACL nega antes do trigger", () => {
    // Com a A1, o grant virou select+insert. O papel não chega a tocar a linha —
    // é a prova de que o mesmo papel que bypassa RLS não reescreve a trilha.
    for (const comando of [
      `update public.fiscal_events set status = 'transmitida' where id = '${CARTA}'::uuid;`,
      `delete from public.fiscal_events where id = '${CARTA}'::uuid;`,
    ]) {
      const erro = sqlRecusado(`
        set role service_role;
        ${comando}
      `);
      expect(erro.toLowerCase()).toContain("permission denied");
    }
  });

  it("DELETE é recusado, inclusive do resultado", () => {
    const erro = sqlRecusado(`delete from public.fiscal_events where id = '${CARTA}'::uuid;`);
    expect(erro).toContain("append-only");
  });

  it("TRUNCATE é negado por ACL — trigger de linha não segura TRUNCATE", () => {
    const erro = sqlRecusado(`
      set role service_role;
      truncate public.fiscal_events;
    `);
    expect(erro.toLowerCase()).toContain("permission denied");
  });

  it("as FKs de organização e nota são RESTRICT, não CASCADE", () => {
    // `pg_constraint` tem `conname`/`confdeltype`; `confname` não existe (era o
    // defeito que derrubava este invariante com o banco certo).
    const out = sql(`
      select conname || '=' || confdeltype::text
        from pg_constraint
       where conname in ('fiscal_events_organization_id_fkey', 'fiscal_events_invoice_id_fkey')
       order by conname;
    `);
    expect(out.split("\n")).toEqual([
      "fiscal_events_invoice_id_fkey=r",
      "fiscal_events_organization_id_fkey=r",
    ]);
  });

  it("o resultado da SEFAZ entra como evento novo e a carta original fica intacta", () => {
    sql(`
      insert into public.fiscal_events
        (organization_id, invoice_id, tipo, status, protocolo, mensagem, created_by)
      values
        ('${ORG}'::uuid, '${NOTA}'::uuid, 'carta_correcao_resultado', 'transmitida',
         '242260000000001', '[1/20] correção transmitida', '${USER}'::uuid);
    `);

    const out = sql(`
      select tipo || '|' || status from public.fiscal_events
       where invoice_id = '${NOTA}'::uuid
       order by tipo;
    `);
    expect(out.split("\n")).toEqual(["carta_correcao|registrada_local", "carta_correcao_resultado|transmitida"]);
  });

  it("tipo fora do vocabulário continua recusado", () => {
    const erro = sqlRecusado(`
      insert into public.fiscal_events
        (organization_id, invoice_id, tipo, status)
      values
        ('${ORG}'::uuid, '${NOTA}'::uuid, 'acao_livre', 'transmitida');
    `);
    expect(erro).toContain("fiscal_events_tipo_check");
  });
});
