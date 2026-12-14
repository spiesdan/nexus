import { execFileSync } from "node:child_process";
import { beforeAll, describe, expect, it } from "vitest";

/**
 * A ALÍQUOTA DO SIMPLES DO MÊS NÃO SE ALTERA COM PAPEL DE LEITURA.
 *
 * A tabela `fiscal_rtc_aliquotas_sn` (0380) guarda a alíquota efetiva do DAS
 * vezes a partilha — o número que entra no crédito do destinatário. Leitura é
 * org-scoped (a emissão lê a linha do mês); escrita é `manager`+, como
 * `fiscal_settings`, porque um membro comum trocando o percentual emite
 * tributo errado para a empresa inteira.
 *
 * `rls-isolation.test.ts` mede o eixo de leitura; este arquivo mede o eixo de
 * ESCRITA, que aquele molde não sabe medir. A rota HTTP também exigirá
 * `manager`, e isso não substitui a prova: o PostgREST atende direto.
 *
 * Conectar como `postgres` mediria nada (rolbypassrls = t). Aqui é
 * `set role authenticated` + `request.jwt.claims`, o caminho da produção.
 */

const container = process.env.TEST_DB_CONTAINER;
if (!container) {
  throw new Error(
    "TEST_DB_CONTAINER not set — rode esta suíte via `pnpm test:db` (scripts/test-db.sh)",
  );
}
const containerName: string = container;

function sql(script: string): string {
  return execFileSync(
    "docker",
    [
      "exec", "-i", containerName, "psql", "-U", "postgres", "-d", "postgres",
      "-v", "ON_ERROR_STOP=1", "-tA", "-f", "-",
    ],
    { input: script, encoding: "utf8" },
  ).trim();
}

function comoUsuario(userId: string, script: string): string {
  const out = sql(`
    set role authenticated;
    select set_config('request.jwt.claims', '{"sub":"${userId}"}', false);
    ${script}
  `);
  return out.split("\n").pop() ?? "";
}

function noBanco(script: string): string {
  return sql(`reset role;\n${script}`).split("\n").pop() ?? "";
}

const ORG_A = "eeeeeeee-0000-4000-8000-00000000000a";
const ORG_B = "eeeeeeee-0000-4000-8000-00000000000b";
const MANAGER_A = "eeeeeeee-1111-4000-8000-00000000000a";
const AGENT_A = "eeeeeeee-1111-4000-8000-00000000000c";
const MANAGER_B = "eeeeeeee-1111-4000-8000-00000000000b";

const DAS_ORIGINAL = "9.4500";

beforeAll(() => {
  sql(`
    insert into auth.users (id, email) values
      ('${MANAGER_A}', 'rtc-mgr-a@invariant.test'),
      ('${AGENT_A}',   'rtc-agent-a@invariant.test'),
      ('${MANAGER_B}', 'rtc-mgr-b@invariant.test')
      on conflict (id) do nothing;

    insert into public.organizations (id, slug, legal_name, display_name) values
      ('${ORG_A}', 'rtc-inv-a', 'RTC Invariant A', 'RTC A'),
      ('${ORG_B}', 'rtc-inv-b', 'RTC Invariant B', 'RTC B')
      on conflict (id) do nothing;

    insert into public.user_organizations (user_id, organization_id, role, accepted_at) values
      ('${MANAGER_A}', '${ORG_A}', 'manager', now()),
      ('${AGENT_A}',   '${ORG_A}', 'agent',   now()),
      ('${MANAGER_B}', '${ORG_B}', 'manager', now())
      on conflict do nothing;

    insert into public.fiscal_rtc_aliquotas_sn (
      organization_id, competencia, aliquota_das, anexo, faixa,
      p_ibs_partilha, p_cbs_partilha, memoria_calculo
    )
    select v.org, '2027-02-01', ${DAS_ORIGINAL}, 1, 1, 0.17, 15.33,
           'Invariante de escrita: 9,45% × 15,33% (CBS) e 9,45% × 0,17% (IBS)'
      from (values ('${ORG_A}'::uuid), ('${ORG_B}'::uuid)) as v(org)
     where not exists (
       select 1 from public.fiscal_rtc_aliquotas_sn t
        where t.organization_id = v.org and t.competencia = '2027-02-01'
     );
  `);
});

describe("fiscal_rtc_aliquotas_sn — quem lê e quem muda a alíquota", () => {
  it("o agent da org A LÊ a alíquota da própria org", () => {
    const lidas = comoUsuario(
      AGENT_A,
      `select count(*) from public.fiscal_rtc_aliquotas_sn where organization_id = '${ORG_A}';`,
    );
    expect(Number(lidas)).toBeGreaterThan(0);
  });

  it("o agent da org A lê ZERO linhas da org B", () => {
    const vizinha = comoUsuario(
      AGENT_A,
      `select count(*) from public.fiscal_rtc_aliquotas_sn where organization_id = '${ORG_B}';`,
    );
    expect(vizinha).toBe("0");
  });

  it("o agent NÃO altera a alíquota da própria org", () => {
    // Prova por estado final, não por mensagem de erro.
    comoUsuario(
      AGENT_A,
      `do $$ begin
         update public.fiscal_rtc_aliquotas_sn set aliquota_das = 1
          where organization_id = '${ORG_A}' and competencia = '2027-02-01';
       exception when others then null; end $$;
       select 1;`,
    );

    const das = noBanco(
      `select aliquota_das from public.fiscal_rtc_aliquotas_sn
        where organization_id = '${ORG_A}' and competencia = '2027-02-01';`,
    );
    expect(Number(das)).toBe(Number(DAS_ORIGINAL));
  });

  it("o agent também não CADASTRA uma linha", () => {
    comoUsuario(
      AGENT_A,
      `do $$ begin
         insert into public.fiscal_rtc_aliquotas_sn (
           organization_id, competencia, aliquota_das,
           p_ibs_partilha, p_cbs_partilha, memoria_calculo
         ) values ('${ORG_A}', '2027-03-01', 10, 0.17, 15.33, 'forjado pelo agent');
       exception when others then null; end $$;
       select 1;`,
    );

    const forjadas = noBanco(
      `select count(*) from public.fiscal_rtc_aliquotas_sn
        where organization_id = '${ORG_A}' and competencia = '2027-03-01';`,
    );
    expect(forjadas).toBe("0");
  });

  it("o manager da org A MUDA a alíquota (controle positivo)", () => {
    comoUsuario(
      MANAGER_A,
      `update public.fiscal_rtc_aliquotas_sn set aliquota_das = 10.0000
        where organization_id = '${ORG_A}' and competencia = '2027-02-01';
       select 1;`,
    );

    const das = noBanco(
      `select aliquota_das from public.fiscal_rtc_aliquotas_sn
        where organization_id = '${ORG_A}' and competencia = '2027-02-01';`,
    );
    expect(Number(das)).toBe(10);
  });

  it("o manager da org A não muda a alíquota da org B", () => {
    comoUsuario(
      MANAGER_A,
      `do $$ begin
         update public.fiscal_rtc_aliquotas_sn set aliquota_das = 1
          where organization_id = '${ORG_B}' and competencia = '2027-02-01';
       exception when others then null; end $$;
       select 1;`,
    );

    const das = noBanco(
      `select aliquota_das from public.fiscal_rtc_aliquotas_sn
        where organization_id = '${ORG_B}' and competencia = '2027-02-01';`,
    );
    expect(Number(das)).toBe(Number(DAS_ORIGINAL));
  });

  it("a anon key não alcança a tabela — o revoke, não só a policy", () => {
    const podeLer = noBanco(`
      select count(*) from information_schema.role_table_grants
       where table_schema = 'public'
         and table_name = 'fiscal_rtc_aliquotas_sn'
         and grantee = 'anon';
    `);
    expect(podeLer).toBe("0");
  });
});
