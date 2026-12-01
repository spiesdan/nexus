/**
 * ISOLAMENTO DAS CONDIÇÕES DE PAGAMENTO (0370, issue #1032).
 *
 * Quatro eixos com `set role authenticated` + JWT — conectar como postgres
 * mediria nada (`rolbypassrls`). A rota filtra `organization_id`; a RLS é a
 * segunda camada. E o seed tem de ser idempotente: a segunda execução não pode
 * duplicar as três condições nem reescrever quem já cadastrou as suas.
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

const ORG_A = "c0d1e0a2-9900-4000-8000-00000000000a";
const ORG_B = "c0d1e0a2-9900-4000-8000-00000000000b";
const ORG_C = "c0d1e0a2-9900-4000-8000-00000000000c";
const AGENTE_A = "c0d1e0a2-9911-4000-8000-00000000000a";
const AGENTE_B = "c0d1e0a2-9911-4000-8000-00000000000b";
const GERENTE_A = "c0d1e0a2-9911-4000-8000-00000000001a";
const VISITANTE = "c0d1e0a2-9911-4000-8000-00000000000c";
const PEDIDO_LEGADO = "c0d1e0a2-9922-4000-8000-00000000000a";

function como(userId: string, comando: string): string {
  return sql(`
    set role authenticated;
    select set_config('request.jwt.claims', '{"sub":"${userId}"}', false);
    ${comando}
  `);
}

function contar(userId: string, org: string): number {
  const out = como(
    userId,
    `select count(*) from public.payment_conditions where organization_id = '${org}'::uuid;`,
  );
  const ultimo = out.split("\n").filter(Boolean).pop();
  if (!ultimo || !/^\d+$/.test(ultimo)) throw new Error(`saída inesperada: ${out}`);
  return Number(ultimo);
}

function nomesDaOrg(org: string): string[] {
  const out = sql(
    `select nome from public.payment_conditions where organization_id = '${org}'::uuid order by nome;`,
  );
  return out.split("\n").map((l) => l.trim()).filter(Boolean);
}

beforeAll(() => {
  sql(`
    insert into auth.users (id, email) values
      ('${AGENTE_A}', 'condpag-agente-a@invariant.test'),
      ('${AGENTE_B}', 'condpag-agente-b@invariant.test'),
      ('${GERENTE_A}', 'condpag-gerente-a@invariant.test'),
      ('${VISITANTE}', 'condpag-sem-org@invariant.test')
      on conflict (id) do nothing;

    insert into public.organizations (id, slug, legal_name, display_name) values
      ('${ORG_A}', 'condpag-inv-a', 'Condicoes Invariant A', 'Condicoes A'),
      ('${ORG_B}', 'condpag-inv-b', 'Condicoes Invariant B', 'Condicoes B'),
      ('${ORG_C}', 'condpag-inv-c', 'Condicoes Invariant C', 'Condicoes C')
      on conflict (id) do nothing;

    insert into public.user_organizations (user_id, organization_id, role, accepted_at) values
      ('${AGENTE_A}', '${ORG_A}', 'agent', now()),
      ('${AGENTE_B}', '${ORG_B}', 'agent', now()),
      ('${GERENTE_A}', '${ORG_A}', 'manager', now())
      on conflict do nothing;

    -- Pedido ANTERIOR à 0370: texto livre, sem vínculo. É o que precisa abrir
    -- e continuar legível depois da coluna nova.
    insert into public.commercial_orders
      (id, organization_id, numero, cliente_nome, status, condicao_pagamento)
    values
      ('${PEDIDO_LEGADO}', '${ORG_A}'::uuid, 900001, 'Cliente Legado', 'aprovado', 'boleto 45')
    on conflict (id) do nothing;
  `);
});

describe("RLS de payment_conditions (0370)", () => {
  it("1. membro lê as condições da própria organização", () => {
    expect(contar(AGENTE_A, ORG_A)).toBeGreaterThanOrEqual(3);
  });

  it("2. membro não lê a condição da vizinha", () => {
    expect(contar(AGENTE_A, ORG_B)).toBe(0);
    expect(contar(AGENTE_B, ORG_A)).toBe(0);
  });

  it("3. agent (não manager) não escreve; manager escreve", () => {
    let negado = false;
    try {
      como(
        AGENTE_A,
        `insert into public.payment_conditions (organization_id, nome, prazo_dias)
         values ('${ORG_A}'::uuid, 'Invasao Agent', 1);`,
      );
    } catch {
      negado = true;
    }
    expect(negado).toBe(true);
    expect(nomesDaOrg(ORG_A)).not.toContain("Invasao Agent");

    como(
      GERENTE_A,
      `insert into public.payment_conditions (organization_id, nome, prazo_dias)
       values ('${ORG_A}'::uuid, 'Pix 7', 7);`,
    );
    expect(nomesDaOrg(ORG_A)).toContain("Pix 7");
  });

  it("4. sem organização e anon não leem", () => {
    expect(contar(VISITANTE, ORG_A)).toBe(0);
    let out = "";
    let negado = false;
    try {
      out = sql(`
        set role anon;
        select set_config('request.jwt.claims', '', false);
        select count(*) from public.payment_conditions;
      `);
    } catch (erro) {
      negado = String(erro).includes("permission denied");
    }
    expect(negado || out === "0").toBe(true);
  });
});

describe("seed das condições (0370)", () => {
  it("a organização nova nasce com as três opções de hoje", () => {
    expect(nomesDaOrg(ORG_B)).toEqual(["Agendado 30", "Agendado 45", "À vista"]);
  });

  it("rodar o seed de novo não duplica", () => {
    sql(`select public.fn_semear_condicoes_pagamento('${ORG_B}'::uuid);`);
    sql(`select public.fn_semear_condicoes_pagamento('${ORG_B}'::uuid);`);
    expect(nomesDaOrg(ORG_B)).toEqual(["Agendado 30", "Agendado 45", "À vista"]);
  });

  it("organização que já cadastrou não é reescrita", () => {
    sql(`delete from public.payment_conditions where organization_id = '${ORG_C}'::uuid;`);
    sql(`
      insert into public.payment_conditions (organization_id, nome, prazo_dias, instrumento)
      values ('${ORG_C}'::uuid, 'Cheque 45', 45, 'cheque');
    `);
    sql(`select public.fn_semear_condicoes_pagamento('${ORG_C}'::uuid);`);
    expect(nomesDaOrg(ORG_C)).toEqual(["Cheque 45"]);
  });

  it("nome é único sem diferenciar maiúsculas", () => {
    let recusado = false;
    try {
      sql(`
        insert into public.payment_conditions (organization_id, nome, prazo_dias)
        values ('${ORG_A}'::uuid, 'agendado 30', 30);
      `);
    } catch (erro) {
      recusado = String(erro).includes("duplicate key");
    }
    expect(recusado).toBe(true);
  });
});

describe("pedido legado (sem condicao_id)", () => {
  it("abre com o texto e o vínculo nulo", () => {
    const out = como(
      AGENTE_A,
      `select coalesce(condicao_pagamento, '(nulo)') || '|' || coalesce(condicao_id::text, 'nulo')
         from public.commercial_orders where id = '${PEDIDO_LEGADO}'::uuid;`,
    );
    expect(out.split("\n").filter(Boolean).pop()).toBe("boleto 45|nulo");
  });

  it("condição de outra organização não é aplicável: o vínculo cross-org não é lido", () => {
    // A RLS impede a leitura da condição da vizinha, então a rota não tem como
    // validá-la; o teste da rota cobre a recusa. Aqui a prova é a leitura zero.
    const out = como(
      AGENTE_A,
      `select count(*) from public.payment_conditions
        where id in (select id from public.payment_conditions where organization_id = '${ORG_B}'::uuid);`,
    );
    expect(out.split("\n").filter(Boolean).pop()).toBe("0");
  });
});

describe("RPC de criação de pedido: a guarda é tenant + ativo (0370)", () => {
  /** Chama o RPC como postgres (a função é security definer e só service_role executa). */
  function criarPeloRpc(numero: number, condicaoId: string): string {
    return sql(`
      select public.fn_criar_pedido_com_estoque(
        '${ORG_A}'::uuid,
        ${numero},
        jsonb_build_object(
          'cliente_nome', 'Probe RPC',
          'status', 'aprovado',
          'condicao_id', '${condicaoId}'
        ),
        jsonb_build_array(jsonb_build_object(
          'quantidade', 1,
          'preco_unit_cents', 100,
          'subtotal_cents', 100,
          'produto_codigo', 'PROBE',
          'produto_nome', 'Item probe'
        )),
        null, false, false, false
      );
    `);
  }

  it("recusa condição inativa com condicao_pagamento_invalida", () => {
    // psql -tA imprime o comando (`INSERT 0 1`) junto do RETURNING; fica só o uuid.
    const inativa =
      sql(`
        insert into public.payment_conditions (organization_id, nome, prazo_dias, ativo)
        values ('${ORG_A}'::uuid, 'Inativa Probe', 5, false)
        returning id;
      `)
        .split("\n")
        .map((l) => l.trim())
        .find((l) => /^[0-9a-f-]{36}$/i.test(l)) ?? "";
    expect(inativa).not.toBe("");

    let erro = "";
    try {
      criarPeloRpc(900010, inativa);
    } catch (e) {
      erro = String(e);
    }
    expect(erro).toContain("condicao_pagamento_invalida");
    // E nada foi gravado: a exceção desfaz o insert do pedido.
    const gravados = sql(
      `select count(*) from public.commercial_orders where organization_id = '${ORG_A}'::uuid and numero = 900010;`,
    );
    expect(gravados).toBe("0");
  });

  it("aceita condição ativa da organização e grava o vínculo", () => {
    const ativa = sql(
      `select id from public.payment_conditions where organization_id = '${ORG_A}'::uuid and nome = 'À vista' limit 1;`,
    ).trim();
    const vinculo = sql(`
      select (public.fn_criar_pedido_com_estoque(
        '${ORG_A}'::uuid,
        900011,
        jsonb_build_object(
          'cliente_nome', 'Probe RPC Ativa',
          'status', 'aprovado',
          'condicao_id', '${ativa}'
        ),
        jsonb_build_array(jsonb_build_object(
          'quantidade', 1,
          'preco_unit_cents', 100,
          'subtotal_cents', 100,
          'produto_codigo', 'PROBE',
          'produto_nome', 'Item probe'
        )),
        null, false, false, false
      ))->'pedido'->>'condicao_id';
    `).trim();
    expect(vinculo).toBe(ativa);
  });
});
