/**
 * 0388 — shipment_destination_google_checks tem criado_em/atualizado_em.
 *
 * O UPDATE CAS da rota grava `atualizado_em`; sem a coluna no banco real o
 * Postgres responde 42703 e a rota devolve 500. Dublês unitários não validam
 * schema, então este invariante mede no Postgres do harness (baseline install
 * + update) que as duas colunas existem e que o UPDATE que a rota executa
 * resolve os nomes.
 */
import { execFileSync } from "node:child_process";

import { describe, expect, it } from "vitest";

const container = process.env.TEST_DB_CONTAINER;
if (!container) {
  throw new Error(
    "TEST_DB_CONTAINER not set — run this suite via `pnpm test:db` (scripts/test-db.sh)",
  );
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

describe("0388 — colunas de timestamp da checagem Google Maps", () => {
  it("criado_em e atualizado_em existem, são NOT NULL e default now()", () => {
    const linhas = sql(`
      select column_name || '|' || is_nullable || '|' || coalesce(column_default, '')
        from information_schema.columns
       where table_schema = 'public'
         and table_name = 'shipment_destination_google_checks'
         and column_name in ('criado_em', 'atualizado_em')
       order by column_name;
    `)
      .split("\n")
      .filter(Boolean);
    expect(linhas).toEqual([
      "atualizado_em|NO|now()",
      "criado_em|NO|now()",
    ]);
  });

  it("o UPDATE CAS que a rota executa resolve atualizado_em no Postgres real", () => {
    const out = sql(`
      update public.shipment_destination_google_checks
         set atualizado_em = now()
       where false;
    `);
    expect(out).toBe("UPDATE 0");
  });
});
