/**
 * 0390 — RASCUNHO DE NOTA AVULSA: RLS POR ORGANIZAÇÃO E POR PAPEL.
 *
 * A tabela `fiscal_invoice_drafts` é compartilhada na organização: viewer lê,
 * agent+ cria/edita/descarta. O rascunho não é nota fiscal, mas pode guardar
 * nome/documento/endereço do cliente — então isolamento cross-tenant e gate de
 * papel são medidos com `set role authenticated` + JWT simulado (o mesmo
 * caminho do PostgREST), e não com o superusuário `postgres` (que bypassa RLS).
 */
import { execFileSync } from "node:child_process";

import { beforeAll, beforeEach, describe, expect, it } from "vitest";

import { countAs, sql, writeCountAs } from "./gov-helpers";

const container = process.env.TEST_DB_CONTAINER;
if (!container) {
  throw new Error(
    "TEST_DB_CONTAINER not set — rode esta suíte via `pnpm test:db` (scripts/test-db.sh)",
  );
}
const containerName: string = container;

function sqlRecusado(script: string): string {
  try {
    execFileSync(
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
      { input: script, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"] },
    );
  } catch (erro) {
    return String(erro);
  }
  throw new Error("o banco aceitou uma operação que deveria ser negada");
}

const ORG_A = "0390aaaa-0000-4000-8000-000000000001";
const ORG_B = "0390bbbb-0000-4000-8000-000000000002";
const AGENT_A = "0390aaaa-1111-4000-8000-000000000001";
const VIEWER_A = "0390aaaa-1111-4000-8000-000000000002";
const AGENT_B = "0390bbbb-1111-4000-8000-000000000001";
const RASCUNHO_A = "0390aaaa-2222-4000-8000-000000000001";
const RASCUNHO_B = "0390bbbb-2222-4000-8000-000000000001";

beforeAll(() => {
  sql(`
    insert into auth.users (id, email) values
      ('${AGENT_A}',  'rascunho-agent-a@invariant.test'),
      ('${VIEWER_A}', 'rascunho-viewer-a@invariant.test'),
      ('${AGENT_B}',  'rascunho-agent-b@invariant.test')
      on conflict (id) do nothing;

    insert into public.organizations (id, slug, legal_name, display_name) values
      ('${ORG_A}', 'rascunho-inv-a', 'Rascunho Invariant A', 'Rascunho A'),
      ('${ORG_B}', 'rascunho-inv-b', 'Rascunho Invariant B', 'Rascunho B')
      on conflict (id) do nothing;

    insert into public.user_organizations (user_id, organization_id, role, accepted_at) values
      ('${AGENT_A}',  '${ORG_A}', 'agent',  now()),
      ('${VIEWER_A}', '${ORG_A}', 'viewer', now()),
      ('${AGENT_B}',  '${ORG_B}', 'agent',  now())
      on conflict do nothing;
  `);
});

beforeEach(() => {
  sql(`
    delete from public.fiscal_invoice_drafts
     where organization_id in ('${ORG_A}', '${ORG_B}');

    insert into public.fiscal_invoice_drafts
      (id, organization_id, payload, created_by, updated_by, version)
    values
      ('${RASCUNHO_A}', '${ORG_A}', '{"cliente":{"nome":"Mercado A"}}'::jsonb, '${AGENT_A}', '${AGENT_A}', 1),
      ('${RASCUNHO_B}', '${ORG_B}', '{"cliente":{"nome":"Mercado B"}}'::jsonb, '${AGENT_B}', '${AGENT_B}', 1);
  `);
});

describe("fiscal_invoice_drafts — RLS, policies e grants (0390)", () => {
  it("RLS ligada com as 4 policies; anon sem privilégio; service_role lê as duas orgs", () => {
    const rls = sql(
      `select relrowsecurity::text from pg_class where oid = 'public.fiscal_invoice_drafts'::regclass;`,
    );
    expect(rls).toBe("true");
    const policies = sql(
      `select count(*) from pg_policies where schemaname = 'public' and tablename = 'fiscal_invoice_drafts';`,
    );
    expect(Number(policies)).toBe(4);
    const anon = sql(
      `select has_table_privilege('anon', 'public.fiscal_invoice_drafts', 'select')::text;`,
    );
    expect(anon).toBe("false");
    const service = sql(`
      set role service_role;
      select count(*) from public.fiscal_invoice_drafts
       where organization_id in ('${ORG_A}', '${ORG_B}');
    `);
    expect(Number(service.split("\n").filter(Boolean).pop())).toBeGreaterThanOrEqual(2);
  });

  it("anon não lê a tabela (permission denied)", () => {
    const erro = sqlRecusado(`
      set role anon;
      select count(*) from public.fiscal_invoice_drafts;
    `);
    expect(erro).toContain("permission denied");
  });
});

describe("fiscal_invoice_drafts — isolamento cross-tenant", () => {
  it("viewer e agent da org A leem o próprio rascunho e ZERO da org B", () => {
    expect(
      countAs(VIEWER_A, `select count(*) from public.fiscal_invoice_drafts where organization_id = '${ORG_A}';`),
    ).toBe(1);
    expect(
      countAs(VIEWER_A, `select count(*) from public.fiscal_invoice_drafts where organization_id = '${ORG_B}';`),
    ).toBe(0);
    expect(
      countAs(AGENT_A, `select count(*) from public.fiscal_invoice_drafts where organization_id = '${ORG_A}';`),
    ).toBe(1);
    expect(
      countAs(AGENT_A, `select count(*) from public.fiscal_invoice_drafts where organization_id = '${ORG_B}';`),
    ).toBe(0);
  });

  it("agent da org B lê ZERO da org A", () => {
    expect(
      countAs(AGENT_B, `select count(*) from public.fiscal_invoice_drafts where organization_id = '${ORG_A}';`),
    ).toBe(0);
  });

  it("agent da org B não altera, não apaga e não insere rascunho na org A", () => {
    expect(
      writeCountAs(
        AGENT_B,
        `update public.fiscal_invoice_drafts set payload = '{"x":1}'::jsonb where id = '${RASCUNHO_A}'`,
      ),
    ).toBe(0);
    expect(
      writeCountAs(
        AGENT_B,
        `delete from public.fiscal_invoice_drafts where id = '${RASCUNHO_A}'`,
      ),
    ).toBe(0);
    expect(
      writeCountAs(
        AGENT_B,
        `insert into public.fiscal_invoice_drafts (organization_id, payload, created_by)
         values ('${ORG_A}', '{"x":1}'::jsonb, '${AGENT_B}')`,
      ),
    ).toBe(0);

    // Nada mudou na linha da org A (controle positivo fora da RLS).
    const intacto = sql(`
      select payload->'cliente'->>'nome' || '|' || version::text
        from public.fiscal_invoice_drafts where id = '${RASCUNHO_A}';
    `);
    expect(intacto).toBe("Mercado A|1");
  });

  it("agent da org B não consegue mover o próprio rascunho para a org A (WITH CHECK)", () => {
    expect(
      writeCountAs(
        AGENT_B,
        `update public.fiscal_invoice_drafts set organization_id = '${ORG_A}' where id = '${RASCUNHO_B}'`,
      ),
    ).toBe(0);
    const orgAtual = sql(
      `select organization_id::text from public.fiscal_invoice_drafts where id = '${RASCUNHO_B}';`,
    );
    expect(orgAtual).toBe(ORG_B);
  });
});

describe("fiscal_invoice_drafts — gate de papel (viewer lê, agent escreve)", () => {
  it("viewer da org A não cria, não atualiza e não apaga rascunho da própria org", () => {
    expect(
      writeCountAs(
        VIEWER_A,
        `insert into public.fiscal_invoice_drafts (organization_id, payload, created_by)
         values ('${ORG_A}', '{"x":1}'::jsonb, '${VIEWER_A}')`,
      ),
    ).toBe(0);
    expect(
      writeCountAs(
        VIEWER_A,
        `update public.fiscal_invoice_drafts set payload = '{"x":1}'::jsonb where id = '${RASCUNHO_A}'`,
      ),
    ).toBe(0);
    expect(
      writeCountAs(
        VIEWER_A,
        `delete from public.fiscal_invoice_drafts where id = '${RASCUNHO_A}'`,
      ),
    ).toBe(0);
    const linha = sql(
      `select payload->'cliente'->>'nome' || '|' || version::text from public.fiscal_invoice_drafts where id = '${RASCUNHO_A}';`,
    );
    expect(linha).toBe("Mercado A|1");
  });

  it("agent da org A cria, atualiza e apaga rascunho da própria org (controle positivo pareado)", () => {
    const NOVO = "0390aaaa-3333-4000-8000-000000000001";
    expect(
      writeCountAs(
        AGENT_A,
        `insert into public.fiscal_invoice_drafts (id, organization_id, payload, created_by, updated_by)
         values ('${NOVO}', '${ORG_A}', '{"cliente":{"nome":"Novo"}}'::jsonb, '${AGENT_A}', '${AGENT_A}')`,
      ),
    ).toBe(1);
    expect(
      writeCountAs(
        AGENT_A,
        `update public.fiscal_invoice_drafts
            set payload = '{"cliente":{"nome":"Editado"}}'::jsonb,
                version = version + 1,
                updated_by = '${AGENT_A}'
          where id = '${RASCUNHO_A}'`,
      ),
    ).toBe(1);
    expect(
      writeCountAs(
        AGENT_A,
        `delete from public.fiscal_invoice_drafts where id = '${RASCUNHO_A}'`,
      ),
    ).toBe(1);

    const depois = sql(`
      select (select count(*) from public.fiscal_invoice_drafts where id = '${RASCUNHO_A}')::text
             || '|' ||
             (select payload->'cliente'->>'nome' from public.fiscal_invoice_drafts where id = '${NOVO}');
    `);
    expect(depois).toBe("0|Novo");
  });
});

describe("fiscal_invoice_drafts — CHECKs técnicos do banco", () => {
  it("recusa payload que não é objeto, payload acima do teto e version < 1", () => {
    const naoObjeto = sqlRecusado(`
      insert into public.fiscal_invoice_drafts (organization_id, payload, created_by)
      values ('${ORG_A}', '[]'::jsonb, '${AGENT_A}');
    `);
    expect(naoObjeto).toContain("fiscal_invoice_drafts_payload_object");

    const oversize = sqlRecusado(`
      insert into public.fiscal_invoice_drafts (organization_id, payload, created_by)
      values ('${ORG_A}', jsonb_build_object('x', repeat('a', 262145)), '${AGENT_A}');
    `);
    expect(oversize).toContain("fiscal_invoice_drafts_payload_tamanho");

    const versaoZero = sqlRecusado(`
      insert into public.fiscal_invoice_drafts (organization_id, payload, created_by, version)
      values ('${ORG_A}', '{}'::jsonb, '${AGENT_A}', 0);
    `);
    expect(versaoZero).toContain("fiscal_invoice_drafts_version_min");
  });
});
