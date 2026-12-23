/**
 * 0395 — CÓDIGO AUTOMÁTICO DE PRODUTO (`P-000001`) E CONTADOR SERVICE-ROLE-ONLY.
 *
 * `catalog_product_counters` guarda o sequencial por organização e não tem
 * policy nem grant para anon/authenticated: só `fn_proximo_codigo_produto`
 * (definer) avança. O teste prova:
 *  - RLS ligada, zero policy, nenhum privilégio de authenticated/anon;
 *  - o RPC confere membership (usuário da org A não gera código na org B);
 *  - formato `P-000001` crescente por org, nunca reutiliza e pula código já
 *    cadastrado (ex.: P-000001 manual);
 *  - concorrência: 10 chamadas simultâneas produzem 10 códigos distintos;
 *  - edge de 6 dígitos: 999999 -> P-1000000 (não trunca);
 *  - grants: anon sem EXECUTE; authenticated/service_role com EXECUTE.
 *
 * É a prova comportamental citada em PROVA_PROPRIA na varredura de completude
 * de RLS (`tests/invariants/rls-completude-varredura.test.ts`).
 */
import { execFile } from "node:child_process";
import { promisify } from "node:util";

import { beforeAll, describe, expect, it } from "vitest";

import { sql } from "./gov-helpers";

const execFileAsync = promisify(execFile);

const container = process.env.TEST_DB_CONTAINER;
if (!container) throw new Error("TEST_DB_CONTAINER not set — rode via `pnpm test:db`.");

const ORG_TABLE = "d0395aaa-0000-4000-8000-000000000001";
const ORG_A = "d0395aaa-0000-4000-8000-000000000002";
const ORG_B = "d0395bbb-0000-4000-8000-000000000003";
const ORG_SEQ = "d0395aaa-0000-4000-8000-000000000004";
const ORG_SEQ_B = "d0395bbb-0000-4000-8000-000000000005";
const ORG_SKIP = "d0395aaa-0000-4000-8000-000000000006";
const ORG_EDGE = "d0395aaa-0000-4000-8000-000000000007";
const ORG_CONC = "d0395aaa-0000-4000-8000-000000000008";
const USER_A = "d0395aaa-1111-4000-8000-000000000001";
const USER_B = "d0395bbb-1111-4000-8000-000000000002";

function sqlRecusado(script: string): string {
  try {
    sql(script);
  } catch (erro) {
    const e = erro as { message?: string; stderr?: unknown };
    return String(e.stderr ?? "") + " " + String(e.message ?? erro);
  }
  throw new Error("o banco aceitou uma operação que deveria ser negada");
}

function ultimoNumero(org: string): number {
  return Number(
    sql(`select ultimo_numero from public.catalog_product_counters where organization_id = '${org}';`),
  );
}

function comoUsuario(userId: string, select: string): string {
  const out = sql(`
    set role authenticated;
    select set_config('request.jwt.claims', '{"sub":"${userId}"}', false);
    ${select}
  `);
  return out.split("\n").map((l) => l.trim()).filter(Boolean).at(-1) ?? "";
}

function codigoComo(userId: string, org: string): string {
  return comoUsuario(userId, `select public.fn_proximo_codigo_produto('${org}');`);
}

beforeAll(() => {
  sql(`
    insert into auth.users (id, email) values
      ('${USER_A}', 'd0395-a@invariant.test'),
      ('${USER_B}', 'd0395-b@invariant.test')
    on conflict (id) do nothing;

    insert into public.organizations (id, slug, legal_name, display_name) values
      ('${ORG_TABLE}', 'd0395-table', 'D0395 Table', 'D0395 Table'),
      ('${ORG_A}', 'd0395-a', 'D0395 A', 'D0395 A'),
      ('${ORG_B}', 'd0395-b', 'D0395 B', 'D0395 B'),
      ('${ORG_SEQ}', 'd0395-seq', 'D0395 Seq', 'D0395 Seq'),
      ('${ORG_SEQ_B}', 'd0395-seq-b', 'D0395 Seq B', 'D0395 Seq B'),
      ('${ORG_SKIP}', 'd0395-skip', 'D0395 Skip', 'D0395 Skip'),
      ('${ORG_EDGE}', 'd0395-edge', 'D0395 Edge', 'D0395 Edge'),
      ('${ORG_CONC}', 'd0395-conc', 'D0395 Conc', 'D0395 Conc')
    on conflict (id) do nothing;

    insert into public.user_organizations (user_id, organization_id, role, accepted_at) values
      ('${USER_A}', '${ORG_A}', 'admin', now()),
      ('${USER_A}', '${ORG_SEQ}', 'admin', now()),
      ('${USER_A}', '${ORG_SKIP}', 'admin', now()),
      ('${USER_A}', '${ORG_CONC}', 'admin', now()),
      ('${USER_B}', '${ORG_B}', 'admin', now()),
      ('${USER_B}', '${ORG_SEQ_B}', 'admin', now())
    on conflict do nothing;

    insert into public.catalog_products (organization_id, codigo, nome, preco_cents)
    values ('${ORG_SKIP}', 'P-000001', 'Já existia com o primeiro automático', 100)
    on conflict do nothing;
  `);
});

describe("0395 — catalog_product_counters + fn_proximo_codigo_produto", () => {
  it("RLS ligada, zero policies, authenticated/anon sem privilégio e service_role com escrita", () => {
    expect(
      sql(`select relrowsecurity from pg_class c join pg_namespace n on n.oid = c.relnamespace
            where n.nspname = 'public' and c.relname = 'catalog_product_counters';`),
    ).toBe("t");
    expect(
      sql(`select count(*) from pg_policies where schemaname = 'public' and tablename = 'catalog_product_counters';`),
    ).toBe("0");
    for (const role of ["anon", "authenticated"]) {
      for (const priv of ["SELECT", "INSERT", "UPDATE", "DELETE"]) {
        expect(
          sql(`select has_table_privilege('${role}', 'public.catalog_product_counters', '${priv}')::text;`),
          `${role} ${priv}`,
        ).toBe("false");
      }
    }
    for (const priv of ["SELECT", "INSERT", "UPDATE", "DELETE"]) {
      expect(
        sql(`select has_table_privilege('service_role', 'public.catalog_product_counters', '${priv}')::text;`),
        `service_role ${priv}`,
      ).toBe("true");
    }
  });

  it("authenticated e anon não leem nem escrevem o contador; service_role lê e avança", () => {
    for (const papel of ["authenticated", "anon"]) {
      for (const comando of [
        "select count(*) from public.catalog_product_counters",
        `insert into public.catalog_product_counters (organization_id) values ('${ORG_TABLE}'::uuid)`,
        `update public.catalog_product_counters set ultimo_numero = 99 where organization_id = '${ORG_TABLE}'::uuid`,
        `delete from public.catalog_product_counters where organization_id = '${ORG_TABLE}'::uuid`,
      ]) {
        const erro = sqlRecusado(`
          set role ${papel};
          select set_config('request.jwt.claims', '', false);
          ${comando};
        `);
        expect(erro, `${papel}: ${comando}`).toContain("permission denied");
      }
    }

    const lido = sql(`
      set role service_role;
      select set_config('request.jwt.claims', '{"role":"service_role"}', false);
      insert into public.catalog_product_counters (organization_id, ultimo_numero)
        values ('${ORG_TABLE}'::uuid, 5)
        on conflict (organization_id) do update set ultimo_numero = 5;
      select ultimo_numero from public.catalog_product_counters where organization_id = '${ORG_TABLE}'::uuid;
    `);
    expect(lido.split("\n").map((l) => l.trim()).filter(Boolean).at(-1)).toBe("5");
  });

  it("grants do RPC: anon sem EXECUTE, authenticated e service_role com EXECUTE", () => {
    const assinatura = "public.fn_proximo_codigo_produto(uuid)";
    expect(
      sql(`select has_function_privilege('anon', '${assinatura}', 'EXECUTE')::text;`),
    ).toBe("false");
    expect(
      sql(`select has_function_privilege('authenticated', '${assinatura}', 'EXECUTE')::text;`),
    ).toBe("true");
    expect(
      sql(`select has_function_privilege('service_role', '${assinatura}', 'EXECUTE')::text;`),
    ).toBe("true");
    const erroAnon = sqlRecusado(`
      set role anon;
      select public.fn_proximo_codigo_produto('${ORG_A}'::uuid);
    `);
    expect(erroAnon).toContain("permission denied");
  });

  it("confere membership: usuário da org A não gera código na org B", () => {
    const erro = sqlRecusado(`
      set role authenticated;
      select set_config('request.jwt.claims', '{"sub":"${USER_A}"}', false);
      select public.fn_proximo_codigo_produto('${ORG_B}');
    `);
    expect(erro).toContain("produto_codigo_org_invalida");
  });

  it("service_role com role no JWT avança a org pedida (worker/servidor)", () => {
    const out = sql(`
      set role service_role;
      select set_config('request.jwt.claims', '{"role":"service_role"}', false);
      select public.fn_proximo_codigo_produto('${ORG_A}');
    `);
    expect(out.split("\n").map((l) => l.trim()).filter(Boolean).at(-1)).toBe("P-000001");
  });

  it("sequência por organização: P-000001, P-000002... e não reutiliza após apagar produto", () => {
    const primeiro = codigoComo(USER_A, ORG_SEQ);
    expect(primeiro).toBe("P-000001");
    sql(`
      insert into public.catalog_products (organization_id, codigo, nome, preco_cents)
      values ('${ORG_SEQ}', '${primeiro}', 'Produto do automático', 100);
      delete from public.catalog_products where organization_id = '${ORG_SEQ}' and codigo = '${primeiro}';
    `);
    expect(codigoComo(USER_A, ORG_SEQ)).toBe("P-000002");
    expect(ultimoNumero(ORG_SEQ)).toBe(2);
    // Outra organização tem série própria.
    expect(codigoComo(USER_B, ORG_SEQ_B)).toBe("P-000001");
  });

  it("pula P-000001 já cadastrado manualmente e devolve P-000002", () => {
    expect(codigoComo(USER_A, ORG_SKIP)).toBe("P-000002");
  });

  it("999999 não trunca para 6 dígitos: próximo é P-1000000", () => {
    sql(`
      insert into public.catalog_product_counters (organization_id, ultimo_numero)
      values ('${ORG_EDGE}', 999999)
      on conflict (organization_id) do update set ultimo_numero = 999999;
    `);
    const out = sql(`
      set role service_role;
      select set_config('request.jwt.claims', '{"role":"service_role"}', false);
      select public.fn_proximo_codigo_produto('${ORG_EDGE}');
    `);
    expect(out.split("\n").map((l) => l.trim()).filter(Boolean).at(-1)).toBe("P-1000000");
  });

  it("concorrência: 10 chamadas simultâneas geram 10 códigos distintos e nenhum reutilizado", async () => {
    const N = 10;
    const script = [
      "set role authenticated;",
      `select set_config('request.jwt.claims', '{"sub":"${USER_A}"}', false);`,
      `select public.fn_proximo_codigo_produto('${ORG_CONC}');`,
    ].join(" ");
    const execucoes = await Promise.all(
      Array.from({ length: N }, () =>
        execFileAsync(
          "docker",
          [
            "exec", container!, "psql", "-U", "postgres", "-d", "postgres",
            "-v", "ON_ERROR_STOP=1", "-tA", "-c", script,
          ],
          { encoding: "utf8" },
        ),
      ),
    );
    const codigos = execucoes.map(
      ({ stdout }) => stdout.split("\n").map((l) => l.trim()).filter(Boolean).at(-1) ?? "",
    );
    const esperados = Array.from({ length: N }, (_, i) => `P-${String(i + 1).padStart(6, "0")}`);
    expect([...codigos].sort()).toEqual(esperados);
    expect(ultimoNumero(ORG_CONC)).toBe(N);
  });
});
