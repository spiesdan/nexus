import { beforeAll, describe, expect, it } from "vitest";

import {
  countAs,
  GOV_AGENT_A,
  GOV_MANAGER,
  GOV_ORG,
  GOV_VIEWER,
  seedGov,
  sql,
  writeCountAs,
} from "./gov-helpers";

/**
 * 0374 — O ALIAS DE MOTORISTA É DECISÃO HUMANA, NÃO AUTOMERGE.
 *
 * A prova é no banco, com `set role authenticated` + JWT simulado (o caminho
 * real do PostgREST), porque a rota não é a única porta:
 *
 *   1. membro lê a própria org e zero da vizinha;
 *   2. manager+ escreve; viewer/agent não;
 *   3. um alias da org A não aponta para motorista da org B (FK composta);
 *   4. a RPC de grafias exclui o que já tem decisão (vinculado ou ignorado) e
 *      o nome que já é canônico, sem reescrever shipment nem driver;
 *   5. a chave SQL é a MESMA do TS (`lib/frota/grafia.ts`).
 */

const ORG_B = "dddddddd-0000-4000-8000-00000000000b";
const USER_B = "dddddddd-1111-4000-8000-00000000000b";
const DRIVER_A = "dddddddd-2222-4000-8000-000000000001";
const DRIVER_B = "dddddddd-2222-4000-8000-000000000002";
const ALIAS_A = "dddddddd-3333-4000-8000-000000000001";
const ALIAS_B = "dddddddd-3333-4000-8000-000000000002";

function rpcGrafias(userId: string, org: string, limite = 50): string[] {
  const saida = sql(`
    set role authenticated;
    select set_config('request.jwt.claims', '{"sub":"${userId}"}', false);
    select grafia || '|' || contagem
      from public.fn_frota_grafias_nao_vinculadas('${org}', ${limite});
  `);
  return saida
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l !== "" && l !== "SET" && !l.startsWith("{\"sub\""));
}

beforeAll(() => {
  seedGov();

  sql(`
    insert into auth.users (id, email) values ('${USER_B}', 'frota-alias-b@invariant.test')
      on conflict (id) do nothing;
    insert into public.organizations (id, slug, legal_name, display_name)
      values ('${ORG_B}', 'frota-alias-b', 'Frota Alias B', 'Frota B')
      on conflict (id) do nothing;
    insert into public.user_organizations (user_id, organization_id, role, accepted_at)
      values ('${USER_B}', '${ORG_B}', 'manager', now())
      on conflict do nothing;

    insert into public.fleet_drivers (id, organization_id, nome)
      values
        ('${DRIVER_A}', '${GOV_ORG}', 'João Silva'),
        ('${DRIVER_B}', '${ORG_B}', 'Motorista da Outra Org')
      on conflict (id) do nothing;

    insert into public.fleet_driver_aliases
      (id, organization_id, driver_id, grafia, chave_normalizada)
      values
        ('${ALIAS_A}', '${GOV_ORG}', '${DRIVER_A}', 'BILL', public.fn_frota_chave_grafia('BILL')),
        ('${ALIAS_B}', '${ORG_B}', '${DRIVER_B}', 'BILL', public.fn_frota_chave_grafia('BILL'))
      on conflict (id) do nothing;

    -- Grafias legadas: BILL está vinculada (some), canoinhas está ignorada
    -- (some) e GABRIEL -JB continua na fila com 2 cargas. "João Silva" é nome
    -- canônico e também não é variação.
    insert into public.shipments (id, organization_id, numero, status, motorista_nome)
      values
        ('dddddddd-4444-4000-8000-000000000001', '${GOV_ORG}', 9701, 'montando', 'BILL'),
        ('dddddddd-4444-4000-8000-000000000002', '${GOV_ORG}', 9702, 'montando', 'GABRIEL -JB'),
        ('dddddddd-4444-4000-8000-000000000003', '${GOV_ORG}', 9703, 'montando', 'GABRIEL -JB'),
        ('dddddddd-4444-4000-8000-000000000004', '${GOV_ORG}', 9704, 'montando', 'canoinhas'),
        ('dddddddd-4444-4000-8000-000000000005', '${GOV_ORG}', 9705, 'montando', 'João Silva')
      on conflict (id) do nothing;

    insert into public.fleet_driver_aliases
      (organization_id, driver_id, grafia, chave_normalizada)
      values ('${GOV_ORG}', null, 'canoinhas', public.fn_frota_chave_grafia('canoinhas'))
      on conflict (organization_id, chave_normalizada) do nothing;
  `);
});

describe("0374 — chave normalizada SQL × TS", () => {
  it("a função do banco devolve a mesma chave dos exemplos da spec", () => {
    expect(sql(`select public.fn_frota_chave_grafia('João')`)).toBe("joao");
    expect(sql(`select public.fn_frota_chave_grafia('GABRIEL -JB')`)).toBe("gabriel jb");
    expect(sql(`select public.fn_frota_chave_grafia('  BILL  ')`)).toBe("bill");
  });
});

describe("0374 — RLS do alias", () => {
  it("membro lê a própria org e zero da vizinha", () => {
    expect(
      countAs(GOV_MANAGER, `select count(*) from public.fleet_driver_aliases where organization_id = '${ORG_B}'`),
    ).toBe(0);
    expect(
      countAs(GOV_MANAGER, `select count(*) from public.fleet_driver_aliases where organization_id = '${GOV_ORG}'`),
    ).toBeGreaterThanOrEqual(1);
  });

  it("viewer e agent NÃO escrevem; manager escreve (controle positivo)", () => {
    const grafia = `forjada ${Date.now()}`;
    const inserir = (org: string, chave: string) =>
      `insert into public.fleet_driver_aliases (organization_id, grafia, chave_normalizada)
         values ('${org}', 'Forjada', '${chave}')`;

    expect(writeCountAs(GOV_VIEWER, inserir(GOV_ORG, `${grafia} viewer`))).toBe(0);
    expect(writeCountAs(GOV_AGENT_A, inserir(GOV_ORG, `${grafia} agent`))).toBe(0);
    expect(writeCountAs(GOV_MANAGER, inserir(GOV_ORG, `${grafia} manager`))).toBe(1);

    // manager da org A não escreve na B
    expect(writeCountAs(GOV_MANAGER, inserir(ORG_B, `${grafia} b`))).toBe(0);
  });

  it("alias da org A não aponta para motorista da org B (FK composta)", () => {
    expect(() =>
      sql(`
        insert into public.fleet_driver_aliases
          (organization_id, driver_id, grafia, chave_normalizada)
        values ('${GOV_ORG}', '${DRIVER_B}', 'Cruzado', 'cruzado');
      `),
    ).toThrow();
  });
});

describe("0374 — a RPC das grafias", () => {
  it("exclui vinculada, ignorada e nome canônico; mantém a variação com contagem", () => {
    const linhas = rpcGrafias(GOV_MANAGER, GOV_ORG);
    expect(linhas).toContain("GABRIEL -JB|2");
    expect(linhas.some((l) => l.startsWith("BILL|"))).toBe(false);
    expect(linhas.some((l) => l.startsWith("canoinhas|"))).toBe(false);
    expect(linhas.some((l) => l.startsWith("João Silva|"))).toBe(false);
  });

  it("a vizinha não vê as grafias da org A", () => {
    expect(rpcGrafias(USER_B, ORG_B)).toEqual([]);
  });

  it("vincular NÃO reescreve a carga nem o motorista", () => {
    expect(sql(`select motorista_nome from public.shipments where numero = 9701`)).toBe("BILL");
    expect(sql(`select nome from public.fleet_drivers where id = '${DRIVER_A}'`)).toBe("João Silva");
  });
});
