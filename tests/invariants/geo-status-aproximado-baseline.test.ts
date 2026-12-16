/**
 * 0387 — `geo_status = 'aproximado'` chega a banco EXISTENTE pelo update.sh.
 *
 * O harness `test:db` aplica o baseline duas vezes na MESMA base nova: isso
 * prova idempotência de DDL, mas não prova que uma constraint antiga — criada
 * num clone anterior à 0387, sem `aproximado` no vocabulário — é ampliada pela
 * reaplicação do `baseline.sql` (o caminho real do `update.sh`). Aqui a base
 * volta ao estado antigo de propósito e mede os dois caminhos:
 *
 *   1. `baseline.sql` reaplicado (update.sh): derruba e recria as constraints
 *      `contacts_geo_status_valido` e
 *      `shipment_destinations_geo_status_valido` com `aproximado`;
 *   2. a migration `0387` aplicada sozinha (quem usa runner de migrations).
 *
 * Em ambos, UPDATE e INSERT com `geo_status='aproximado'` passam sem o erro
 * 23514 (`check_violation`).
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { beforeAll, describe, expect, it } from "vitest";

const container = process.env.TEST_DB_CONTAINER;
if (!container) {
  throw new Error(
    "TEST_DB_CONTAINER not set — run this suite via `pnpm test:db` (scripts/test-db.sh)",
  );
}
const containerName: string = container;

const ORG = "c0387000-0000-4000-8000-000000000001";
const CONTATO = "c0387000-0000-4000-8000-000000000002";
const CONTATO_NOVO = "c0387000-0000-4000-8000-000000000003";
const DESTINO = "c0387000-0000-4000-8000-000000000004";
const DESTINO_NOVO = "c0387000-0000-4000-8000-000000000005";

const BASELINE = readFileSync(join(process.cwd(), "supabase", "baseline.sql"), "utf8");
const MIGRATION_0387 = readFileSync(
  join(process.cwd(), "supabase", "migrations", "20261216120000_0387_geo_status_aproximado.sql"),
  "utf8",
);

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
    { input: script, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 },
  ).trim();
}

function aplicarBaseline(): void {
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
      "-q",
      "-f",
      "-",
    ],
    { input: BASELINE, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 },
  );
}

function definicoesDasConstraints(): string {
  return sql(`
    select conname || '=' || pg_get_constraintdef(oid)
      from pg_constraint
     where conname in (
       'contacts_geo_status_valido',
       'shipment_destinations_geo_status_valido'
     )
     order by conname;
  `);
}

function reverterParaVocabularioAntigo(): void {
  sql(`
    alter table public.contacts
      drop constraint if exists contacts_geo_status_valido;
    alter table public.contacts
      add constraint contacts_geo_status_valido
      check (geo_status in ('pendente', 'ok', 'nao_encontrado', 'ambiguo', 'erro'));

    alter table public.shipment_destinations
      drop constraint if exists shipment_destinations_geo_status_valido;
    alter table public.shipment_destinations
      add constraint shipment_destinations_geo_status_valido
      check (geo_status in ('pendente', 'ok', 'nao_encontrado', 'ambiguo', 'erro'));
  `);
}

function zerarLinhas(): void {
  sql(`
    update public.contacts set geo_status = 'pendente' where id = '${CONTATO}';
    update public.shipment_destinations set geo_status = 'pendente' where id = '${DESTINO}';
    delete from public.contacts where id = '${CONTATO_NOVO}';
    delete from public.shipment_destinations where id = '${DESTINO_NOVO}';
  `);
}

function provarAproximadoPassa(): void {
  sql(`
    update public.contacts set geo_status = 'aproximado' where id = '${CONTATO}';
    update public.shipment_destinations set geo_status = 'aproximado' where id = '${DESTINO}';
    insert into public.contacts (id, organization_id, display_name, geo_status)
      values ('${CONTATO_NOVO}', '${ORG}', 'Contato aproximado', 'aproximado');
    insert into public.shipment_destinations (id, organization_id, chave, geo_status)
      values ('${DESTINO_NOVO}', '${ORG}', 'inv-0387::aproximado', 'aproximado');
  `);
  expect(sql(`select geo_status from public.contacts where id = '${CONTATO}';`)).toBe("aproximado");
  expect(sql(`select geo_status from public.contacts where id = '${CONTATO_NOVO}';`)).toBe(
    "aproximado",
  );
  expect(
    sql(`select geo_status from public.shipment_destinations where id = '${DESTINO}';`),
  ).toBe("aproximado");
  expect(
    sql(`select geo_status from public.shipment_destinations where id = '${DESTINO_NOVO}';`),
  ).toBe("aproximado");
}

beforeAll(() => {
  sql(`
    insert into public.organizations (id, slug, legal_name, display_name)
      values ('${ORG}', 'inv-0387', 'Inv 0387', 'Inv 0387')
      on conflict (id) do nothing;
    insert into public.contacts (id, organization_id, display_name, geo_status)
      values ('${CONTATO}', '${ORG}', 'Contato 0387', 'pendente')
      on conflict (id) do update set geo_status = 'pendente';
    insert into public.shipment_destinations (id, organization_id, chave, geo_status)
      values ('${DESTINO}', '${ORG}', 'inv-0387::base', 'pendente')
      on conflict (id) do update set geo_status = 'pendente';
  `);
});

describe("0387 — geo_status aproximado em install e update", () => {
  it("install novo já nasce com `aproximado` nas duas constraints", () => {
    const definicoes = definicoesDasConstraints();
    expect(definicoes.match(/'aproximado'/g)?.length).toBe(2);
  });

  it("constraint antiga recusa `aproximado` com 23514 antes da correção", () => {
    zerarLinhas();
    reverterParaVocabularioAntigo();
    expect(() =>
      sql(`update public.contacts set geo_status = 'aproximado' where id = '${CONTATO}';`),
    ).toThrow(/23514|check constraint|check_violation/i);
    expect(() =>
      sql(
        `update public.shipment_destinations set geo_status = 'aproximado' where id = '${DESTINO}';`,
      ),
    ).toThrow(/23514|check constraint|check_violation/i);
    zerarLinhas();
  });

  it("update.sh: baseline reaplicado sobre banco antigo amplia as constraints e aceita INSERT/UPDATE", () => {
    zerarLinhas();
    reverterParaVocabularioAntigo();
    expect(definicoesDasConstraints().match(/'aproximado'/g)).toBeNull();

    aplicarBaseline();
    expect(definicoesDasConstraints().match(/'aproximado'/g)?.length).toBe(2);
    provarAproximadoPassa();
    zerarLinhas();
  });

  it("migration 0387 aplicada sozinha sobre banco antigo amplia as constraints e aceita INSERT/UPDATE", () => {
    zerarLinhas();
    reverterParaVocabularioAntigo();
    expect(definicoesDasConstraints().match(/'aproximado'/g)).toBeNull();

    sql(MIGRATION_0387);
    expect(definicoesDasConstraints().match(/'aproximado'/g)?.length).toBe(2);
    provarAproximadoPassa();
    zerarLinhas();
  });
});
