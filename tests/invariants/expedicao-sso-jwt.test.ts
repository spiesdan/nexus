import { beforeAll, describe, expect, it } from "vitest";

import { motivoDoErro, sql } from "./psql-transporte";

/**
 * 0399 — SSO DA EXPEDIÇÃO (P1, A-03): anti-replay de jti e sessões curtas.
 *
 * Medido em Postgres real (baseline aplicado):
 *  - as duas tabelas nascem com RLS ligada e SEM policy; anon/authenticated não
 *    têm grant algum (permission denied em leitura e escrita), só service_role;
 *  - `expedicao_sso_replay`: `jti` é único GLOBAL (o mesmo jti em outra org é
 *    replay e colide), formato de jti/kid/subject é validado;
 *  - `expedicao_sso_sessoes`: token_hash único (64 hex), jti único, papel e
 *    scope na allowlist fechada, TTL > 0 e <= 30 min, revogação exige motivo,
 *    FKs de organização/usuário.
 */
const ORG_A = "0e0399aa-0000-4000-8000-000000000001";
const ORG_B = "0e0399aa-0000-4000-8000-000000000002";
const USER_A = "0e0399aa-1111-4000-8000-000000000001";
const USER_B = "0e0399aa-1111-4000-8000-000000000002";
const COMPANY_A = "0e0399aa-2222-4000-8000-000000000001";
const JTI_1 = "0e0399aa-3333-4000-8000-000000000001";
const JTI_2 = "0e0399aa-3333-4000-8000-000000000002";
const JTI_3 = "0e0399aa-3333-4000-8000-000000000003";
const JTI_4 = "0e0399aa-3333-4000-8000-000000000004";
const TOKEN_HASH_A = "a".repeat(64);
const TOKEN_HASH_B = "b".repeat(64);
const TOKEN_HASH_C = "c".repeat(64);
const TOKEN_HASH_D = "d".repeat(64);

function erro(script: string): string {
  try {
    sql(script);
    return "";
  } catch (e) {
    return motivoDoErro(e);
  }
}

beforeAll(() => {
  sql(`
    insert into auth.users (id, email) values
      ('${USER_A}', 'sso-a@expedicao-inv.test'),
      ('${USER_B}', 'sso-b@expedicao-inv.test')
      on conflict (id) do nothing;
    insert into public.organizations (id, slug, legal_name, display_name) values
      ('${ORG_A}', 'expedicao-sso-inv-a', 'Expedição SSO A', 'Expedição SSO A'),
      ('${ORG_B}', 'expedicao-sso-inv-b', 'Expedição SSO B', 'Expedição SSO B')
      on conflict (id) do nothing;
  `);
});

describe("RLS e grants das tabelas de SSO", () => {
  it("as 2 tabelas têm RLS ligada e zero policy (service-role-only)", () => {
    const linhas = sql(`
      select c.relname || ':' || c.relrowsecurity
        from pg_class c join pg_namespace n on n.oid = c.relnamespace
       where n.nspname = 'public'
         and c.relname in ('expedicao_sso_replay', 'expedicao_sso_sessoes')
       order by c.relname
    `);
    expect(linhas.split("\n").filter(Boolean)).toEqual([
      "expedicao_sso_replay:true",
      "expedicao_sso_sessoes:true",
    ]);
    expect(
      sql(`
        select count(*) from pg_policies
         where schemaname = 'public'
           and tablename in ('expedicao_sso_replay', 'expedicao_sso_sessoes')
      `),
    ).toBe("0");
  });

  it("authenticated e anon não leem nem escrevem; service_role lê e grava", () => {
    for (const tabela of ["expedicao_sso_replay", "expedicao_sso_sessoes"]) {
      expect(
        erro(`set role authenticated; select count(*) from public.${tabela};`),
      ).toContain("permission denied");
      expect(erro(`set role anon; select count(*) from public.${tabela};`)).toContain(
        "permission denied",
      );
      expect(
        erro(`
          set role authenticated;
          insert into public.expedicao_sso_replay (organization_id, jti, kid, subject, expira_em)
          values ('${ORG_A}', '${JTI_1}', 'v1', 'x', now() + interval '60 seconds');
        `),
      ).toContain("permission denied");
      expect(
        erro(`
          set role anon;
          update public.expedicao_sso_sessoes set expira_em = now();
        `),
      ).toContain("permission denied");
    }
    expect(
      sql(`set role service_role; select count(*) from public.expedicao_sso_replay;`)
        .split("\n")
        .filter(Boolean)
        .at(-1),
    ).toBe("0");
  });
});

describe("expedicao_sso_replay (anti-replay do jti)", () => {
  it("aceita o primeiro uso e recusa o mesmo jti em QUALQUER org (unique global)", () => {
    sql(`
      insert into public.expedicao_sso_replay (organization_id, jti, kid, subject, expira_em)
      values ('${ORG_A}', '${JTI_1}', 'v1', '${USER_A}', now() + interval '60 seconds');
    `);
    expect(
      erro(`
        insert into public.expedicao_sso_replay (organization_id, jti, kid, subject, expira_em)
        values ('${ORG_A}', '${JTI_1}', 'v1', '${USER_A}', now() + interval '60 seconds')
      `),
    ).toContain("expedicao_sso_replay_jti_key");
    expect(
      erro(`
        insert into public.expedicao_sso_replay (organization_id, jti, kid, subject, expira_em)
        values ('${ORG_B}', '${JTI_1}', 'v1', '${USER_B}', now() + interval '60 seconds')
      `),
    ).toContain("expedicao_sso_replay_jti_key");
    // Outro jti na outra org convive normalmente.
    sql(`
      insert into public.expedicao_sso_replay (organization_id, jti, kid, subject, expira_em)
      values ('${ORG_B}', '${JTI_2}', 'v1', '${USER_B}', now() + interval '60 seconds');
    `);
    expect(
      sql(
        `select count(*) from public.expedicao_sso_replay where organization_id = '${ORG_B}'`,
      ),
    ).toBe("1");
  });

  it("valida formato de jti/kid/subject e FK de organização", () => {
    expect(
      erro(`
        insert into public.expedicao_sso_replay (organization_id, jti, kid, subject, expira_em)
        values ('${ORG_A}', 'nao-e-uuid', 'v1', '${USER_A}', now() + interval '60 seconds')
      `),
    ).toContain("expedicao_sso_replay_jti_formato");
    expect(
      erro(`
        insert into public.expedicao_sso_replay (organization_id, jti, kid, subject, expira_em)
        values ('${ORG_A}', '${JTI_3}', '   ', '${USER_A}', now() + interval '60 seconds')
      `),
    ).toContain("expedicao_sso_replay_kid_formato");
    expect(
      erro(`
        insert into public.expedicao_sso_replay (organization_id, jti, kid, subject, expira_em)
        values ('${ORG_A}', '${JTI_3}', 'v1', '   ', now() + interval '60 seconds')
      `),
    ).toContain("expedicao_sso_replay_subject_formato");
    expect(
      erro(`
        insert into public.expedicao_sso_replay (organization_id, jti, kid, subject, expira_em)
        values ('0e0399aa-9999-4000-8000-000000000001', '${JTI_3}', 'v1', '${USER_A}', now() + interval '60 seconds')
      `),
    ).toContain("expedicao_sso_replay_organization_id_fkey");
  });
});

describe("expedicao_sso_sessoes (sessão curta do BFF)", () => {
  function inserirSessao(opts: {
    org?: string;
    tokenHash?: string;
    userId?: string;
    papel?: string;
    scope?: string[];
    jti?: string;
    expira?: string;
  } = {}): string {
    const org = opts.org ?? ORG_A;
    const tokenHash = opts.tokenHash ?? TOKEN_HASH_A;
    const userId = opts.userId ?? USER_A;
    const papel = opts.papel ?? "agent";
    const scope = opts.scope ?? ["expedicao:read", "expedicao:write", "expedicao:dispatch"];
    const jti = opts.jti ?? JTI_3;
    const expira = opts.expira ?? "now() + interval '20 minutes'";
    return `
      insert into public.expedicao_sso_sessoes
        (organization_id, token_hash, user_id, papel, company_uuid, scope, kid, jti, expira_em)
      values
        ('${org}', '${tokenHash}', '${userId}', '${papel}', '${COMPANY_A}',
         array[${scope.map((s) => `'${s}'`).join(", ")}]::text[], 'v1', '${jti}', ${expira});
    `;
  }

  it("aceita sessão válida e recusa token_hash/jti duplicados", () => {
    sql(inserirSessao());
    expect(erro(inserirSessao({ tokenHash: TOKEN_HASH_A, jti: JTI_4 }))).toContain(
      "expedicao_sso_sessoes_token_hash_key",
    );
    expect(erro(inserirSessao({ tokenHash: TOKEN_HASH_B, jti: JTI_3 }))).toContain(
      "expedicao_sso_sessoes_jti_key",
    );
    expect(sql(`select count(*) from public.expedicao_sso_sessoes where organization_id = '${ORG_A}'`)).toBe(
      "1",
    );
  });

  it("valida token_hash hex64, papel e scope fechado", () => {
    expect(
      erro(inserirSessao({ tokenHash: "token-em-texto", jti: JTI_4 })),
    ).toContain("expedicao_sso_sessoes_token_hash_formato");
    expect(
      erro(inserirSessao({ tokenHash: TOKEN_HASH_B, jti: JTI_4, papel: "admin" })),
    ).toContain("expedicao_sso_sessoes_papel_check");
    expect(
      erro(inserirSessao({ tokenHash: TOKEN_HASH_B, jti: JTI_4, scope: ["expedicao:admin"] })),
    ).toContain("expedicao_sso_sessoes_scope_check");
    expect(
      erro(inserirSessao({ tokenHash: TOKEN_HASH_B, jti: JTI_4, scope: [] })),
    ).toContain("expedicao_sso_sessoes_scope_check");
  });

  it("valida TTL (0 < exp <= 30 min) e revogação com motivo", () => {
    expect(
      erro(inserirSessao({ tokenHash: TOKEN_HASH_B, jti: JTI_4, expira: "now() - interval '1 second'" })),
    ).toContain("expedicao_sso_sessoes_expira_check");
    expect(
      erro(
        inserirSessao({
          tokenHash: TOKEN_HASH_B,
          jti: JTI_4,
          expira: "now() + interval '31 minutes'",
        }),
      ),
    ).toContain("expedicao_sso_sessoes_expira_check");
    expect(
      erro(`
        update public.expedicao_sso_sessoes
           set revogado_em = now()
         where token_hash = '${TOKEN_HASH_A}'
      `),
    ).toContain("expedicao_sso_sessoes_revogado_check");
    sql(`
      update public.expedicao_sso_sessoes
         set revogado_em = now(), revogado_motivo = 'logout'
       where token_hash = '${TOKEN_HASH_A}';
    `);
    expect(
      sql(
        `select count(*) from public.expedicao_sso_sessoes where token_hash = '${TOKEN_HASH_A}' and revogado_motivo = 'logout'`,
      ),
    ).toBe("1");
    sql(inserirSessao({ org: ORG_B, tokenHash: TOKEN_HASH_C, userId: USER_B, jti: JTI_4 }));
    expect(
      erro(inserirSessao({ tokenHash: TOKEN_HASH_D, userId: "0e0399aa-9999-4000-8000-000000000001", jti: "0e0399aa-3333-4000-8000-000000000009" })),
    ).toContain("expedicao_sso_sessoes_user_id_fkey");
  });

  it("service_role lê as sessões e o authenticated/anon não", () => {
    expect(
      sql(`set role service_role; select count(*) from public.expedicao_sso_sessoes;`)
        .split("\n")
        .filter(Boolean)
        .at(-1),
    ).toBe("2");
    expect(
      erro(`set role authenticated; select count(*) from public.expedicao_sso_sessoes;`),
    ).toContain("permission denied");
    expect(erro(`set role anon; select count(*) from public.expedicao_sso_sessoes;`)).toContain(
      "permission denied",
    );
  });
});

describe("fn_expedicao_sso_expurgar (F-5/L5)", () => {
  const JTI_EXP_A = "0e0399aa-4444-4000-8000-000000000001";
  const JTI_EXP_B = "0e0399aa-4444-4000-8000-000000000002";
  const TOKEN_EXP_A = "e".repeat(64);
  const TOKEN_EXP_B = "f".repeat(64);

  it("nega execução a authenticated/anon e libera só service_role", () => {
    expect(
      sql(`
        select has_function_privilege('authenticated', 'public.fn_expedicao_sso_expurgar(integer,integer)', 'execute')
            || ':' ||
               has_function_privilege('anon', 'public.fn_expedicao_sso_expurgar(integer,integer)', 'execute')
            || ':' ||
               has_function_privilege('service_role', 'public.fn_expedicao_sso_expurgar(integer,integer)', 'execute')
      `)
        .split("\n")
        .filter(Boolean)
        .at(-1),
    ).toBe("false:false:true");
    expect(erro(`set role authenticated; select public.fn_expedicao_sso_expurgar(1, 10);`)).toContain(
      "permission denied",
    );
    expect(erro(`set role anon; select public.fn_expedicao_sso_expurgar(1, 10);`)).toContain(
      "permission denied",
    );
  });

  it("prazo/limite nulo ou <= 0 → fail-closed (exceção), sem apagar nada", () => {
    for (const args of ["null, 10", "1, null", "0, 10", "1, 0", "-1, 10"]) {
      expect(erro(`select public.fn_expedicao_sso_expurgar(${args});`), args).toContain(
        "prazo/limite invalido",
      );
    }
  });

  it("purga só expirados além do prazo nas duas tabelas; preserva válidos e é idempotente 2×", () => {
    sql(`
      insert into public.expedicao_sso_replay (organization_id, jti, kid, subject, expira_em)
      values
        ('${ORG_A}', '${JTI_EXP_A}', 'v1', '${USER_A}', now() - interval '2 days'),
        ('${ORG_B}', '${JTI_EXP_B}', 'v1', '${USER_B}', now() - interval '2 days')
        on conflict do nothing;
      insert into public.expedicao_sso_sessoes
        (organization_id, token_hash, user_id, papel, company_uuid, scope, kid, jti, created_at, expira_em)
      values
        ('${ORG_A}', '${TOKEN_EXP_A}', '${USER_A}', 'viewer', '${COMPANY_A}',
         array['expedicao:read']::text[], 'v1', '0e0399aa-4444-4000-8000-000000000003',
         now() - interval '10 days', now() - interval '10 days' + interval '20 minutes'),
        ('${ORG_B}', '${TOKEN_EXP_B}', '${USER_B}', 'viewer', '${COMPANY_A}',
         array['expedicao:read']::text[], 'v1', '0e0399aa-4444-4000-8000-000000000004',
         now() - interval '10 days', now() - interval '10 days' + interval '20 minutes')
        on conflict do nothing;
    `);
    const antesReplay = sql(`select count(*) from public.expedicao_sso_replay`).split("\n").filter(Boolean).at(-1);
    const antesSessoes = sql(`select count(*) from public.expedicao_sso_sessoes`).split("\n").filter(Boolean).at(-1);
    expect(antesReplay).toBe("4");
    expect(antesSessoes).toBe("4");

    const apagadas1 = sql(`select public.fn_expedicao_sso_expurgar(1, 100);`).split("\n").filter(Boolean).at(-1);
    expect(apagadas1).toBe("4");
    expect(sql(`select count(*) from public.expedicao_sso_replay`).split("\n").filter(Boolean).at(-1)).toBe("2");
    expect(sql(`select count(*) from public.expedicao_sso_sessoes`).split("\n").filter(Boolean).at(-1)).toBe("2");
    expect(
      sql(`select count(*) from public.expedicao_sso_replay where expira_em < now()`).split("\n").filter(Boolean).at(-1),
    ).toBe("0");
    expect(
      sql(`select count(*) from public.expedicao_sso_sessoes where expira_em < now()`).split("\n").filter(Boolean).at(-1),
    ).toBe("0");
    // jti/sessões válidos (inclusive o de B e o revogado dentro do TTL) ficam.
    expect(
      sql(`select count(*) from public.expedicao_sso_replay where jti = '${JTI_2}'`).split("\n").filter(Boolean).at(-1),
    ).toBe("1");
    expect(
      sql(`select count(*) from public.expedicao_sso_sessoes where token_hash = '${TOKEN_HASH_C}'`).split("\n").filter(Boolean).at(-1),
    ).toBe("1");

    // 2ª execução idempotente: nada a apagar.
    const apagadas2 = sql(`select public.fn_expedicao_sso_expurgar(1, 100);`).split("\n").filter(Boolean).at(-1);
    expect(apagadas2).toBe("0");
  });
});
