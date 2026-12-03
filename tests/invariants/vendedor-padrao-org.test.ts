/**
 * 0373 · VENDEDOR PADRÃO É MEMBRO ATIVO DA MESMA ORGANIZAÇÃO.
 *
 * O UUID sozinho aceitava qualquer usuário de qualquer tenant, e a ficha
 * resolve o nome dele via service role — nome de outra organização vazando na
 * tela. O trigger recusa no write: outra org e vínculo revogado.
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

function comoServico(saida: string): string {
  return saida.split("\n").filter(Boolean).pop() ?? "";
}

function falha(script: string): string {
  try {
    sql(script);
    return "";
  } catch (e) {
    return String((e as { stderr?: Buffer }).stderr ?? e);
  }
}

const ORG_A = "0373bbbb-0000-4000-8000-000000000001";
const ORG_B = "0373bbbb-0000-4000-8000-000000000002";
const SISTEMA = "0373bbbb-1111-4000-8000-000000000001";
const VENDEDOR_A = "0373bbbb-1111-4000-8000-000000000002";
const VENDEDOR_B = "0373bbbb-1111-4000-8000-000000000003";
const REVOGADO_A = "0373bbbb-1111-4000-8000-000000000004";
const AGENTE = "0373bbbb-1111-4000-8000-000000000005";

beforeAll(() => {
  sql(`
    insert into public.organizations (id, slug, legal_name, display_name)
    values
      ('${ORG_A}', 'vendedor-padrao-a', 'Vendedor padrão A', 'A'),
      ('${ORG_B}', 'vendedor-padrao-b', 'Vendedor padrão B', 'B')
    on conflict (id) do nothing;

    insert into auth.users (id, email) values
      ('${SISTEMA}', 'sistema@padrao.test'),
      ('${VENDEDOR_A}', 'vendedor-a@padrao.test'),
      ('${VENDEDOR_B}', 'vendedor-b@padrao.test'),
      ('${REVOGADO_A}', 'revogado-a@padrao.test'),
      ('${AGENTE}', 'agente@padrao.test')
    on conflict (id) do nothing;

    insert into public.user_organizations
      (user_id, organization_id, role, accepted_at, vende, revoked_at)
    values
      ('${SISTEMA}',    '${ORG_A}', 'admin',    now(), false, null),
      ('${VENDEDOR_A}', '${ORG_A}', 'vendedor', now(), true,  null),
      ('${VENDEDOR_B}', '${ORG_B}', 'vendedor', now(), true,  null),
      ('${REVOGADO_A}', '${ORG_A}', 'vendedor', now(), true,  now()),
      ('${AGENTE}',     '${ORG_A}', 'agent',    now(), false, null)
    on conflict do nothing;
  `);
});

describe("0373 · vendedor padrão", () => {
  it("aceita membro ativo da mesma organização", () => {
    sql(`
      update public.user_organizations
         set vendedor_padrao_user_id = '${VENDEDOR_A}'
       where organization_id = '${ORG_A}' and user_id = '${SISTEMA}';
    `);
    expect(
      sql(`select vendedor_padrao_user_id from public.user_organizations
            where organization_id = '${ORG_A}' and user_id = '${SISTEMA}';`),
    ).toBe(VENDEDOR_A);
  });

  it("recusa usuário de OUTRA organização", () => {
    const erro = falha(`
      update public.user_organizations
         set vendedor_padrao_user_id = '${VENDEDOR_B}'
       where organization_id = '${ORG_A}' and user_id = '${SISTEMA}';
    `);
    expect(erro).toContain("vendedor_padrao_fora_da_organizacao");
  });

  it("recusa membro revogado da própria organização", () => {
    const erro = falha(`
      update public.user_organizations
         set vendedor_padrao_user_id = '${REVOGADO_A}'
       where organization_id = '${ORG_A}' and user_id = '${SISTEMA}';
    `);
    expect(erro).toContain("vendedor_padrao_fora_da_organizacao");
  });

  it("agent de sessão não vê a linha de outro membro; service role vê (a razão do admin)", () => {
    // É o cenário da conta de sistema com role agent: com o client de sessão, o
    // select do vendedor padrão volta 0 linhas e o pedido nasceria sem vendedor.
    const comoAgente = sql(`
      set role authenticated;
      select set_config('request.jwt.claims', '{"sub":"${AGENTE}"}', false);
      select count(*) from public.user_organizations
       where organization_id = '${ORG_A}' and user_id = '${VENDEDOR_A}';
    `);
    expect(comoAgente.split("\n").filter(Boolean).pop()).toBe("0");

    const comoService = sql(`
      set role service_role;
      select count(*) from public.user_organizations
       where organization_id = '${ORG_A}' and user_id = '${VENDEDOR_A}';
    `);
    expect(comoServico(comoService)).toBe("1");
  });

  it("recusa membro ativo que NÃO vende", () => {
    sql(`
      update public.user_organizations
         set vende = false
       where organization_id = '${ORG_A}' and user_id = '${VENDEDOR_A}';
    `);
    const erro = falha(`
      update public.user_organizations
         set vendedor_padrao_user_id = '${VENDEDOR_A}'
       where organization_id = '${ORG_A}' and user_id = '${SISTEMA}';
    `);
    expect(erro).toContain("vendedor_padrao_fora_da_organizacao");
    sql(`
      update public.user_organizations
         set vende = true
       where organization_id = '${ORG_A}' and user_id = '${VENDEDOR_A}';
    `);
  });

  it("recusa no INSERT também, não só no update", () => {
    const erro = falha(`
      insert into public.user_organizations
        (user_id, organization_id, role, accepted_at, vende, vendedor_padrao_user_id)
      values ('${REVOGADO_A}', '${ORG_A}', 'agent', now(), false, '${VENDEDOR_B}');
    `);
    expect(erro).toContain("vendedor_padrao_fora_da_organizacao");
  });
});
