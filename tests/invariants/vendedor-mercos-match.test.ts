/**
 * 0373 · O VENDEDOR DO MERCOS: NÍVEIS COM UNICIDADE, SÓ QUEM VENDE.
 *
 * A versão anterior casava com `or ... order by u.created_at limit 1`: um
 * homônimo (ou um nome que é prefixo de outro) era escolhido pela DATA DE
 * CRIAÇÃO, em silêncio, e podia cair em conta que não vende (Suporte) ou em
 * pessoa de outra organização. O teste prova o contrato novo contra o Postgres
 * real, porque a regra mora na função definer:
 *
 *   1. nome completo normalizado (o full_name da Edith tem espaço no fim);
 *   2. prefixo do e-mail;
 *   3. primeiro nome.
 *
 * Em cada nível só atribui com EXATAMENTE 1 candidato; 2+ param a busca,
 * deixam `vendedor_user_id` null e devolvem `vendedor_ambiguo` com nível e ids.
 * A busca é escopada à organização e exige membro ativo que vende.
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

const ORG = "0373aaaa-0000-4000-8000-000000000001";
const EDITH = "0373aaaa-1111-4000-8000-000000000001";
const ANA = "0373aaaa-1111-4000-8000-000000000002";
const SUPORTE = "0373aaaa-1111-4000-8000-000000000003";
const MOTORISTA = "0373aaaa-1111-4000-8000-000000000004";
const HOM_A = "0373aaaa-1111-4000-8000-000000000005";
const HOM_B = "0373aaaa-1111-4000-8000-000000000006";

let proximoNumero = 7300;

function pedido(vendedor: string | null): Record<string, unknown> {
  proximoNumero += 1;
  return {
    numero: proximoNumero,
    status: "faturado",
    cliente_nome: `CLIENTE 0373 ${proximoNumero}`,
    cliente: {
      razao: `Cliente 0373 ${proximoNumero}`,
      documento: null,
      telefone: null,
      cidade: "Mafra",
    },
    subtotal_cents: 1000,
    frete_cents: 0,
    total_cents: 1000,
    created_at: "2026-12-03T12:00:00.000Z",
    vendedor,
    itens: [
      {
        codigo: `P0373-${proximoNumero}`,
        descricao: "ITEM 0373",
        quantidade: 1,
        preco_unit_cents: 1000,
        subtotal_cents: 1000,
      },
    ],
  };
}

function importar(vendedor: string | null): Record<string, unknown> {
  return JSON.parse(
    sql(
      `select public.fn_importar_pedido_mercos('${ORG}', $json$${JSON.stringify(pedido(vendedor))}$json$::jsonb);`,
    ),
  ) as Record<string, unknown>;
}

beforeAll(() => {
  sql(`
    insert into public.organizations (id, slug, legal_name, display_name)
    values ('${ORG}', 'vendedor-0373', 'Vendedor 0373', 'Vendedor 0373')
    on conflict (id) do nothing;

    insert into auth.users (id, email, raw_user_meta_data) values
      ('${EDITH}',     'edith@loja0373.test',    '{"full_name":"Edith Carreiro "}'::jsonb),
      ('${ANA}',       'ana@loja0373.test',      '{"full_name":"Ana Paula"}'::jsonb),
      ('${SUPORTE}',   'suporte@loja0373.test',  '{"full_name":"Suporte"}'::jsonb),
      ('${MOTORISTA}', 'motorista@loja0373.test','{"full_name":"Motorista"}'::jsonb),
      ('${HOM_A}',     'joao.a@loja0373.test',   '{"full_name":"Joao Silva"}'::jsonb),
      ('${HOM_B}',     'joao.b@loja0373.test',   '{"full_name":"Joao Silva"}'::jsonb)
    on conflict (id) do nothing;

    insert into public.user_organizations
      (user_id, organization_id, role, accepted_at, vende, vendedor_padrao_user_id)
    values
      ('${EDITH}',     '${ORG}', 'vendedor', now(), true,  null),
      ('${ANA}',       '${ORG}', 'vendedor', now(), true,  null),
      ('${SUPORTE}',   '${ORG}', 'admin',    now(), false, '${EDITH}'),
      ('${MOTORISTA}', '${ORG}', 'agent',    now(), false, null),
      ('${HOM_A}',     '${ORG}', 'vendedor', now(), true,  null),
      ('${HOM_B}',     '${ORG}', 'vendedor', now(), true,  null)
    on conflict do nothing;
  `);
});

describe("0373 · match do vendedor do Mercos", () => {
  it("'EDITH' casa a Edith pelo primeiro nome", () => {
    const r = importar("EDITH");
    expect(r.status).toBe("inserted");
    expect(r.vendedor_user_id).toBe(EDITH);
  });

  it("'Edith Carreiro' casa pelo nome completo normalizado (espaço no fim não atrapalha)", () => {
    const r = importar("Edith Carreiro");
    expect(r.vendedor_user_id).toBe(EDITH);
  });

  it("conta que não vende (Suporte, Motorista) não é atribuída", () => {
    expect(importar("Suporte").vendedor_user_id).toBeNull();
    expect(importar("Motorista").vendedor_user_id).toBeNull();
  });

  it("homônimos no mesmo nível: null + marca de ambíguo, sem desempatar por data", () => {
    const r = importar("Joao Silva");
    expect(r.vendedor_user_id).toBeNull();
    const ambiguo = r.vendedor_ambiguo as { nivel: string; ids: string[] } | null;
    expect(ambiguo?.nivel).toBe("nome_completo");
    expect(ambiguo?.ids.sort()).toEqual([HOM_A, HOM_B].sort());
  });
});
