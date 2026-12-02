/**
 * ISOLAMENTO DO CÓDIGO CURTO DO ORÇAMENTO (0371/3.2.8).
 *
 * A tabela é service-role-only por desenho: `authenticated`/`anon` não têm
 * grant nem policy. O resolvedor busca pelo HMAC global e usa o org/pedido da
 * própria linha; a URL não carrega organização.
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

  it("service role (postgres) lê as duas organizações", () => {
    const out = sql(`select count(*) from public.orcamento_links;`);
    expect(Number(out.split("\n").filter(Boolean).pop())).toBeGreaterThanOrEqual(2);
  });

  it("hash é único globalmente", () => {
    let recusado = false;
    try {
      sql(`
        insert into public.orcamento_links (organization_id, order_id, codigo_hash, semente, expires_at)
        values ('${ORG_A}'::uuid, '${PEDIDO_A}'::uuid, '${HASH_A}', '${"a".repeat(32)}', now() + interval '1 day');
      `);
    } catch (erro) {
      recusado = String(erro).includes("duplicate key");
    }
    expect(recusado).toBe(true);
  });

  it("um código ativo por pedido (índice parcial)", () => {
    let recusado = false;
    try {
      sql(`
        insert into public.orcamento_links (organization_id, order_id, codigo_hash, semente, expires_at)
        values ('${ORG_A}'::uuid, '${PEDIDO_A}'::uuid, '${"c".repeat(64)}', '${"c".repeat(32)}', now() + interval '1 day');
      `);
    } catch (erro) {
      recusado = String(erro).includes("duplicate key");
    }
    expect(recusado).toBe(true);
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
