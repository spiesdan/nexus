/**
 * 0395 — EAN/GTIN é coluna real, normalizada e única por organização.
 *
 * O teste roda contra o baseline aplicado (install + update) e confere a
 * propriedade no catálogo e por comportamento: formato só dígitos/GTIN, unique
 * parcial `(organization_id, ean) where ean is not null`, homônimo em outra org
 * permitido e vários nulos permitidos. O dígito verificador é validado no Zod da
 * rota (`lib/catalogo/ean.ts` + `tests/unit/catalogo-ean.test.ts`); o banco
 * guarda a forma (8/12/13/14 dígitos) e a unicidade.
 */
import { execFileSync } from "node:child_process";

import { beforeAll, describe, expect, it } from "vitest";

const container = process.env.TEST_DB_CONTAINER;
if (!container) throw new Error("TEST_DB_CONTAINER not set — rode via `pnpm test:db`.");

function sql(script: string): string {
  return execFileSync(
    "docker",
    [
      "exec", "-i", container!, "psql", "-U", "postgres", "-d", "postgres",
      "-v", "ON_ERROR_STOP=1", "-tA", "-f", "-",
    ],
    { input: script, encoding: "utf8" },
  ).trim();
}

function sqlRecusado(script: string): string {
  try {
    sql(script);
  } catch (erro) {
    const e = erro as { message?: string; stderr?: unknown };
    return String(e.stderr ?? "") + " " + String(e.message ?? erro);
  }
  throw new Error("o banco aceitou uma operação que deveria ser negada");
}

const ORG_A = "e0395aaa-0000-4000-8000-000000000001";
const ORG_B = "e0395bbb-0000-4000-8000-000000000002";

beforeAll(() => {
  sql(`
    insert into public.organizations (id, slug, legal_name, display_name) values
      ('${ORG_A}', 'ean-inv-a', 'EAN Inv A', 'EAN A'),
      ('${ORG_B}', 'ean-inv-b', 'EAN Inv B', 'EAN B')
    on conflict (id) do nothing;

    insert into public.catalog_products (organization_id, codigo, nome, preco_cents, ean)
    values
      ('${ORG_A}', 'EAN-INV-1', 'Produto EAN A', 100, '7891234567895'),
      ('${ORG_A}', 'EAN-INV-NULL-1', 'Produto sem EAN 1', 100, null),
      ('${ORG_A}', 'EAN-INV-NULL-2', 'Produto sem EAN 2', 100, null),
      ('${ORG_B}', 'EAN-INV-2', 'Produto EAN B', 100, '7891234567895')
    on conflict do nothing;
  `);
});

describe("catalog_products — ean (migration 0395)", () => {
  it("a coluna ean existe, é anulável e o índice único é parcial por organização", () => {
    const coluna = sql(`
      select data_type || '|' || is_nullable
        from information_schema.columns
       where table_schema = 'public' and table_name = 'catalog_products' and column_name = 'ean';
    `);
    expect(coluna).toBe("text|YES");

    const indice = sql(`
      select indexdef from pg_indexes
       where schemaname = 'public' and tablename = 'catalog_products'
         and indexname = 'catalog_products_org_ean_key';
    `);
    expect(indice).toContain("CREATE UNIQUE INDEX");
    expect(indice).toContain("(organization_id, ean)");
    expect(indice).toContain("WHERE (ean IS NOT NULL)");

    const check = sql(`
      select pg_get_constraintdef(oid)
        from pg_constraint
       where conrelid = 'public.catalog_products'::regclass
         and conname = 'catalog_products_ean_formato';
    `);
    expect(check).toContain("ean IS NULL");
    expect(check).toContain("{8}");
    expect(check).toContain("{12}");
    expect(check).toContain("{13}");
    expect(check).toContain("{14}");
  });

  it("o mesmo EAN em outra organização é permitido, e vários produtos sem EAN convivem", () => {
    expect(
      sql(`select count(*) from public.catalog_products where organization_id = '${ORG_B}' and ean = '7891234567895';`),
    ).toBe("1");
    expect(
      sql(`select count(*) from public.catalog_products where organization_id = '${ORG_A}' and ean is null;`),
    ).toBe("2");
  });

  it("o mesmo EAN na mesma organização é recusado pelo índice único", () => {
    const erro = sqlRecusado(`
      insert into public.catalog_products (organization_id, codigo, nome, preco_cents, ean)
      values ('${ORG_A}', 'EAN-INV-DUP', 'Duplicado', 100, '7891234567895');
    `);
    expect(erro).toContain("catalog_products_org_ean_key");
  });

  it("recusa formato que não é GTIN de 8/12/13/14 só dígitos", () => {
    for (const ean of ["1234567", "123456789", "7891234567895x", "789 123 456 7895"]) {
      const erro = sqlRecusado(`
        insert into public.catalog_products (organization_id, codigo, nome, preco_cents, ean)
        values ('${ORG_A}', 'EAN-INV-BAD', 'Ruim', 100, '${ean}');
      `);
      expect(erro, ean).toContain("catalog_products_ean_formato");
    }
  });
});
