/**
 * P-3a (T4-7) — no banco real do `pnpm test:db` (install + update):
 * colunas novas existem com o tipo e default certos, comentadas; RLS ligada,
 * policy existente intacta e anon sem acesso.
 */
import { describe, expect, it } from "vitest";

import { sql } from "./gov-helpers";

describe("P-3a — knowledge_searches.query_hash/metadata no Postgres", () => {
  it("colunas: query_hash text anulável; metadata jsonb NOT NULL default '{}'::jsonb", () => {
    const out = sql(`
      select column_name || '|' || data_type || '|' || is_nullable || '|' || coalesce(column_default, '')
        from information_schema.columns
       where table_schema = 'public'
         and table_name = 'knowledge_searches'
         and column_name in ('query_hash', 'metadata')
       order by column_name;
    `);
    expect(out.split("\n")).toEqual([
      "metadata|jsonb|NO|'{}'::jsonb",
      "query_hash|text|YES|",
    ]);
  });

  it("colunas têm comentário de coluna (whitelist sem PII / nunca texto cru)", () => {
    const comentarios = sql(`
      select a.attname || '=' || coalesce(col_description(c.oid, a.attnum), '')
        from pg_class c
        join pg_namespace n on n.oid = c.relnamespace
        join pg_attribute a on a.attrelid = c.oid
       where n.nspname = 'public'
         and c.relname = 'knowledge_searches'
         and a.attname in ('query_hash', 'metadata')
         and not a.attisdropped
       order by a.attname;
    `);
    const linhas = comentarios.split("\n");
    expect(linhas).toHaveLength(2);
    expect(linhas[0]).toMatch(/^metadata=.*whitelist/i);
    expect(linhas[1]).toMatch(/^query_hash=.*HMAC-SHA256/);
  });

  it("RLS ligada, policy existente preservada e anon sem SELECT", () => {
    expect(
      sql(`select relrowsecurity from pg_class c join pg_namespace n on n.oid=c.relnamespace
            where n.nspname='public' and c.relname='knowledge_searches';`),
    ).toBe("t");
    const policies = sql(`
      select policyname || '|' || cmd
        from pg_policies
       where schemaname = 'public' and tablename = 'knowledge_searches';
    `);
    expect(policies).toBe("tenant_isolation_knowledge_searches_all|ALL");
    expect(
      sql(`select has_table_privilege('anon', 'public.knowledge_searches', 'SELECT')::text;`),
    ).toBe("false");
  });
});
