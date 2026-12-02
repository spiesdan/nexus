/**
 * ISOLAMENTO DO CÓDIGO CURTO DO ORÇAMENTO (0371/3.2.8).
 *
 * A tabela é service-role-only por desenho: `authenticated`/`anon` não têm
 * grant nem policy. O resolvedor busca pelo HMAC global e usa o org/pedido da
 * própria linha; a URL não carrega organização.
 *
 * ═══ O QUE ESTE ARQUIVO PROVA, E POR QUE NÃO BASTA "POSTGRES LÊ" ═══
 *
 * A conexão de teste é o superusuário `postgres` (`rolbypassrls`): ler com ela
 * não mede policy nem grant — mede só que a tabela existe. Aqui a LEITURA é
 * feita como `service_role` de verdade (`set role`), e a NEGATIVA é exercitada
 * como `anon`/`authenticated` tanto na leitura quanto em INSERT/UPDATE/DELETE.
 * Também se cobra que nenhuma função pública alcance a tabela: sem função, não
 * existe superfície de RPC para anon/authenticated chamarem por PostgREST.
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

const ORG_A = "0c0d1e0a-9900-4000-8000-00000000000a";
const ORG_B = "0c0d1e0a-9900-4000-8000-00000000000b";
const PEDIDO_A = "0c0d1e0a-9922-4000-8000-00000000000a";
const PEDIDO_B = "0c0d1e0a-9922-4000-8000-00000000000b";
const HASH_A = "a".repeat(64);
const HASH_B = "b".repeat(64);

beforeAll(() => {
  sql(`
    insert into public.organizations (id, slug, legal_name, display_name) values
      ('${ORG_A}', 'orqcod-a', 'Codigo A', 'A'),
      ('${ORG_B}', 'orqcod-b', 'Codigo B', 'B')
    on conflict (id) do nothing;

    insert into public.commercial_orders (id, organization_id, numero, cliente_nome, status)
    values
      ('${PEDIDO_A}', '${ORG_A}'::uuid, 910001, 'Cliente A', 'rascunho'),
      ('${PEDIDO_B}', '${ORG_B}'::uuid, 910002, 'Cliente B', 'rascunho')
    on conflict (id) do nothing;

    insert into public.orcamento_links
      (organization_id, order_id, codigo_hash, semente, expires_at)
    values
      ('${ORG_A}'::uuid, '${PEDIDO_A}'::uuid, '${HASH_A}', '${"a".repeat(32)}', now() + interval '30 days'),
      ('${ORG_B}'::uuid, '${PEDIDO_B}'::uuid, '${HASH_B}', '${"b".repeat(32)}', now() + interval '30 days')
    on conflict do nothing;
  `);
});

describe("RLS de orcamento_links (0371)", () => {
  it("RLS ligada e NENHUMA policy — só o grant do service_role abre a porta", () => {
    const out = sql(`
      select relrowsecurity::text from pg_class where oid = 'public.orcamento_links'::regclass;
      select count(*) from pg_policy where polrelid = 'public.orcamento_links'::regclass;
      select count(*) from information_schema.role_table_grants
       where table_name = 'orcamento_links' and grantee in ('anon', 'authenticated');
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
          select count(*) from public.orcamento_links;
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
      select count(*) from public.orcamento_links;
    `);
    expect(Number(out.split("\n").filter(Boolean).pop())).toBeGreaterThanOrEqual(2);
  });

  it("escrita negada a anon e authenticated (insert, update e delete)", () => {
    const escrita = [
      `insert into public.orcamento_links (organization_id, order_id, codigo_hash, semente, expires_at)
         values ('${ORG_A}'::uuid, '${PEDIDO_A}'::uuid, '${"d".repeat(64)}', '${"d".repeat(32)}', now() + interval '1 day')`,
      `update public.orcamento_links set expires_at = now() where codigo_hash = '${HASH_A}'`,
      `delete from public.orcamento_links where codigo_hash = '${HASH_A}'`,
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

  it("nenhuma função pública alcança a tabela — não há RPC para anon/authenticated", () => {
    // Função nova que cite a tabela reabriria a superfície por PostgREST; o
    // desenho é service-role via admin client, sem RPC. Se um dia houver uma
    // legítima, ela entra aqui com grant explícito e teste próprio.
    const out = sql(`
      select count(*)
        from pg_proc p
        join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'public' and p.prosrc ilike '%orcamento_links%';
    `);
    expect(Number(out.split("\n").filter(Boolean).pop())).toBe(0);
  });

  it("hash é único globalmente", () => {
    const erro = sqlRecusado(`
      insert into public.orcamento_links (organization_id, order_id, codigo_hash, semente, expires_at)
      values ('${ORG_A}'::uuid, '${PEDIDO_A}'::uuid, '${HASH_A}', '${"a".repeat(32)}', now() + interval '1 day');
    `);
    expect(erro).toContain("duplicate key");
  });

  it("um código ativo por pedido (índice parcial)", () => {
    const erro = sqlRecusado(`
      insert into public.orcamento_links (organization_id, order_id, codigo_hash, semente, expires_at)
      values ('${ORG_A}'::uuid, '${PEDIDO_A}'::uuid, '${"c".repeat(64)}', '${"c".repeat(32)}', now() + interval '1 day');
    `);
    expect(erro).toContain("duplicate key");
  });

  it("código de outra organização não revela pedido da vizinha", () => {
    // O hash global resolve a linha B; o pedido é carregado SEMPRE com o org da
    // linha. Buscar o pedido B usando o org A devolve zero.
    const out = sql(`
      select count(*) from public.commercial_orders
       where id = '${PEDIDO_B}'::uuid and organization_id = '${ORG_A}'::uuid;
    `);
    expect(out.split("\n").filter(Boolean).pop()).toBe("0");
  });
});
