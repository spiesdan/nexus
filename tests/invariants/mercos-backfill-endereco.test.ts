import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";

import { gerarSqlBackfill } from "../../scripts/lib/mercos-backfill-sql";

/**
 * O SQL DO BACKFILL EXECUTA — e só na organização certa, só em coluna vazia.
 *
 * O Verificador reprovou o head anterior porque o SQL gerado não rodava
 * (`uuid = text`) e, com 0 candidatos, virava `from (values )`. O unitário
 * prova a forma; este invariante prova contra o Postgres do `test:db`: o
 * UPDATE roda, preenche só vazio, respeita `organization_id` e é idempotente.
 */
const container = process.env.TEST_DB_CONTAINER;
if (!container) {
  throw new Error("TEST_DB_CONTAINER not set — rode via `pnpm test:db` (scripts/test-db.sh)");
}

const PORT = Number(process.env.TEST_DB_PORT ?? 54329);
const pool = new pg.Pool({
  host: "127.0.0.1",
  port: PORT,
  user: "postgres",
  password: "postgres",
  database: "postgres",
});

const ORG = "0b5c0000-0000-4000-8000-00000000000a";
const ORG_B = "0b5c0000-0000-4000-8000-00000000000b";
const VAZIO = "0b5c1111-0000-4000-8000-000000000001";
const CHEIO = "0b5c1111-0000-4000-8000-000000000002";
const OUTRA = "0b5c1111-0000-4000-8000-000000000003";

const DEPOIS = {
  logradouro: "CONSEIÇÃO",
  numero_end: "849",
  bairro: "Centro",
  cidade: "PALMEIRA",
  uf: "SC",
  cep: "84130000",
};

beforeAll(async () => {
  await pool.query(
    `insert into public.organizations (id, slug, legal_name, display_name) values
       ('${ORG}', 'backfill-1163-a', 'Backfill A', 'Backfill A'),
       ('${ORG_B}', 'backfill-1163-b', 'Backfill B', 'Backfill B')
     on conflict do nothing;`,
  );
  await pool.query(
    `insert into public.contacts (id, organization_id, logradouro, numero_end, bairro, cidade, uf, cep, source_metadata)
     values
       ('${VAZIO}', '${ORG}', null, null, null, null, null, null, '{}'::jsonb),
       ('${CHEIO}', '${ORG}', 'RUA NOVA', '10', 'CENTRO', 'MAFRA', 'SC', '89300000', '{}'::jsonb),
       ('${OUTRA}', '${ORG_B}', null, null, null, null, null, null, '{}'::jsonb)
     on conflict do nothing;`,
  );
});

afterAll(async () => {
  await pool.query(`delete from public.contacts where id in ('${VAZIO}', '${CHEIO}', '${OUTRA}');`);
  await pool.query(`delete from public.organizations where id in ('${ORG}', '${ORG_B}');`);
  await pool.end();
});

async function linhas() {
  const r = await pool.query<{
    id: string;
    logradouro: string | null;
    numero_end: string | null;
    organization_id: string;
  }>(
    `select id, logradouro, numero_end, organization_id
       from public.contacts where id in ('${VAZIO}', '${CHEIO}', '${OUTRA}') order by id`,
  );
  return new Map(r.rows.map((l) => [l.id, l]));
}

describe("o SQL do backfill roda no Postgres", () => {
  it("preenche só a coluna vazia, respeita a org e é idempotente", async () => {
    const { sql } = gerarSqlBackfill({
      org: ORG,
      candidatos: [
        { id: VAZIO, depois: DEPOIS },
        // Cheio: o CASE não sobrescreve.
        { id: CHEIO, depois: { ...DEPOIS, logradouro: "NÃO PODE ENTRAR" } },
        // De outra org: o WHERE organization_id impede.
        { id: OUTRA, depois: DEPOIS },
      ],
    });

    await pool.query(sql);

    const depoisDaPrimeira = await linhas();
    expect(depoisDaPrimeira.get(VAZIO)).toMatchObject({
      logradouro: "CONSEIÇÃO",
      numero_end: "849",
    });
    expect(depoisDaPrimeira.get(CHEIO)?.logradouro).toBe("RUA NOVA");
    expect(depoisDaPrimeira.get(OUTRA)?.logradouro).toBeNull();

    // Rodar de novo não muda nada (idempotente).
    await pool.query(sql);
    const depoisDaSegunda = await linhas();
    expect(depoisDaSegunda.get(VAZIO)?.logradouro).toBe("CONSEIÇÃO");
    expect(depoisDaSegunda.get(CHEIO)?.logradouro).toBe("RUA NOVA");
    expect(depoisDaSegunda.get(OUTRA)?.logradouro).toBeNull();
  });
});
