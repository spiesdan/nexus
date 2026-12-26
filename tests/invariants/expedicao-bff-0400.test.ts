import { beforeAll, describe, expect, it } from "vitest";

import { motivoDoErro, sql } from "./psql-transporte";

/**
 * 0400 — ESTADO DO BFF DA EXPEDIÇÃO (P1, A-03b/C-04/L5): token curto Fleetbase
 * cifrado por sessão, arquivos/provas no bucket privado, provisionamento do
 * bucket e expurgo L5 dos tokens.
 *
 * Medido em Postgres real (baseline aplicado):
 *  - as duas tabelas nascem com RLS ligada e SEM policy; anon/authenticated
 *    não têm grant algum (permission denied), só service_role;
 *  - `expedicao_bff_tokens_fleetbase`: um token por sessão (unique), cifra
 *    com IV/tag/tamanho válidos, expiração <= 51 min (cobre renovação dentro
 *    da sessão de 20 min com TTL 30 min), revogação exige motivo;
 *  - `expedicao_bff_arquivos`: bucket privado fixo, MIME allowlist, limite
 *    8 MiB, sha256 hex64, nome sanitizado sem path/controle, status fechado,
 *    `expira_em` obrigatório e posterior a `created_at`;
 *  - bucket `expedicao-provas` existe privado, 8 MiB, allowlist fechada e sem
 *    policy de `storage.objects` para anon/authenticated;
 *  - `fn_expedicao_bff_tokens_expurgar` apaga token expirado/revogado além do
 *    prazo em lotes, preserva válidos/recentes, é idempotente e fail-closed
 *    para prazo/limite nulo/<=0, só executável por service_role.
 */
const ORG_A = "0e0400aa-0000-4000-8000-000000000001";
const ORG_B = "0e0400aa-0000-4000-8000-000000000002";
const USER_A = "0e0400aa-1111-4000-8000-000000000001";
const COMPANY_A = "0e0400aa-2222-4000-8000-000000000001";

function sessaoId(n: string): string {
  return `0e0400aa-3333-4000-8000-${n.padStart(12, "0")}`;
}
function jtiId(n: string): string {
  return `0e0400aa-4444-4000-8000-${n.padStart(12, "0")}`;
}
function hash(n: string): string {
  return n.repeat(64).slice(0, 64);
}

const SESSION_A = sessaoId("01");
const SESSION_B = sessaoId("02");
const SESSION_C = sessaoId("03");
const SESSION_D = sessaoId("04");
const SESSION_E = sessaoId("05");
const SESSION_F = sessaoId("06");
const SESSION_G = sessaoId("07");
const SHA = "c".repeat(64);
const CIFRA = "\\x0102030405060708";

function erro(script: string): string {
  try {
    sql(script);
    return "";
  } catch (e) {
    return motivoDoErro(e);
  }
}

beforeAll(() => {
  const sessoes = [
    SESSION_A,
    SESSION_B,
    SESSION_C,
    SESSION_D,
    SESSION_E,
    SESSION_F,
    SESSION_G,
  ]
    .map(
      (id, i) =>
        `('${id}', '${ORG_A}', '${hash(String(i + 1))}', '${USER_A}', 'agent',
          '${COMPANY_A}', array['expedicao:read']::text[], 'v1', '${jtiId(String(i + 1))}',
          now() + interval '20 minutes')`,
    )
    .join(",\n");
  sql(`
    insert into auth.users (id, email) values
      ('${USER_A}', 'bff-a@expedicao-inv.test')
      on conflict (id) do nothing;
    insert into public.organizations (id, slug, legal_name, display_name) values
      ('${ORG_A}', 'expedicao-bff-inv-a', 'Expedição BFF A', 'Expedição BFF A'),
      ('${ORG_B}', 'expedicao-bff-inv-b', 'Expedição BFF B', 'Expedição BFF B')
      on conflict (id) do nothing;
    insert into public.expedicao_sso_sessoes
      (id, organization_id, token_hash, user_id, papel, company_uuid, scope, kid, jti, expira_em)
    values
      ${sessoes}
      on conflict (id) do nothing;
  `);
});

describe("RLS e grants das tabelas do BFF (0400)", () => {
  it("as 2 tabelas têm RLS ligada e zero policy (service-role-only)", () => {
    const linhas = sql(`
      select c.relname || ':' || c.relrowsecurity
        from pg_class c join pg_namespace n on n.oid = c.relnamespace
       where n.nspname = 'public'
         and c.relname in ('expedicao_bff_tokens_fleetbase', 'expedicao_bff_arquivos')
       order by c.relname
    `);
    expect(linhas.split("\n").filter(Boolean)).toEqual([
      "expedicao_bff_arquivos:true",
      "expedicao_bff_tokens_fleetbase:true",
    ]);
    expect(
      sql(`
        select count(*) from pg_policies
         where schemaname = 'public'
           and tablename in ('expedicao_bff_tokens_fleetbase', 'expedicao_bff_arquivos')
      `),
    ).toBe("0");
  });

  it("authenticated e anon não leem nem escrevem; service_role lê e grava", () => {
    for (const tabela of ["expedicao_bff_tokens_fleetbase", "expedicao_bff_arquivos"]) {
      expect(erro(`set role authenticated; select count(*) from public.${tabela};`)).toContain(
        "permission denied",
      );
      expect(erro(`set role anon; select count(*) from public.${tabela};`)).toContain(
        "permission denied",
      );
    }
    expect(
      sql(`set role service_role; select count(*) from public.expedicao_bff_arquivos;`)
        .split("\n")
        .filter(Boolean)
        .at(-1),
    ).toBe("0");
  });
});

function tokenSql(opts: {
  sessao?: string;
  org?: string;
  cifra?: string;
  iv?: string;
  tag?: string;
  expira?: string;
  createdAt?: string;
  revogado?: string;
  revogadoMotivo?: string;
} = {}): string {
  const sessao = opts.sessao ?? SESSION_A;
  const org = opts.org ?? ORG_A;
  const cifra = opts.cifra ?? CIFRA;
  const iv = opts.iv ?? "\\x0102030405060708090a0b0c";
  const tag = opts.tag ?? "\\x0102030405060708090a0b0c0d0e0f10";
  const expira = opts.expira ?? "now() + interval '20 minutes'";
  const createdAt = opts.createdAt ?? "now()";
  const revogado = opts.revogado ?? "null";
  const motivo = opts.revogadoMotivo ?? "null";
  return `
    insert into public.expedicao_bff_tokens_fleetbase
      (organization_id, session_id, token_cifrado, token_iv, token_tag, token_kid,
       expira_em, created_at, revogado_em, revogado_motivo)
    values
      ('${org}', '${sessao}', '${cifra}'::bytea, '${iv}'::bytea, '${tag}'::bytea, 'v1',
       ${expira}, ${createdAt}, ${revogado}, ${motivo});
  `;
}


describe("expedicao_bff_tokens_fleetbase (A-03b)", () => {
  it("aceita token válido, recusa segundo token para a mesma sessão e cifra/expiração inválidas", () => {
    sql(tokenSql());
    expect(sql(`select count(*) from public.expedicao_bff_tokens_fleetbase where session_id = '${SESSION_A}'`)).toBe("1");
    expect(erro(tokenSql({ sessao: SESSION_A }))).toContain(
      "expedicao_bff_tokens_fleetbase_session_key",
    );
    expect(erro(tokenSql({ sessao: SESSION_B, iv: "\\x0102" }))).toContain(
      "expedicao_bff_tokens_fleetbase_cifra_formato",
    );
    expect(
      erro(tokenSql({ sessao: SESSION_B, expira: "now() + interval '52 minutes'" })),
    ).toContain("expedicao_bff_tokens_fleetbase_expira_check");
    expect(
      erro(tokenSql({ sessao: SESSION_B, expira: "now() - interval '1 second'" })),
    ).toContain("expedicao_bff_tokens_fleetbase_expira_check");
    expect(
      erro(
        tokenSql({
          sessao: SESSION_B,
          revogado: "now()",
        }),
      ),
    ).toContain("expedicao_bff_tokens_fleetbase_revogado_check");
    expect(
      erro(tokenSql({ sessao: SESSION_B, org: "0e0400aa-9999-4000-8000-000000000009" })),
    ).toContain("expedicao_bff_tokens_fleetbase_organization_id_fkey");
  });

  it("F-3: renovação dentro da sessão de 20 min com TTL 30 min (até ~50 min) é aceita; >51 min recusada", () => {
    // Token emitido t0-19min (dentro da sessão de 20 min) com TTL 30 min:
    // expira_em - created_at = 49 min, que o CHECK antigo de 31 min rejeitava.
    sql(
      tokenSql({
        sessao: SESSION_C,
        createdAt: "now() - interval '19 minutes'",
        expira: "now() + interval '30 minutes'",
      }),
    );
    expect(
      sql(`select count(*) from public.expedicao_bff_tokens_fleetbase where session_id = '${SESSION_C}'`),
    ).toBe("1");

    // Renovação (upsert) atualiza expira_em sem mexer em created_at; até 50 min ok.
    sql(`
      update public.expedicao_bff_tokens_fleetbase
         set expira_em = created_at + interval '50 minutes'
       where session_id = '${SESSION_C}';
    `);
    expect(
      sql(`select (expira_em = created_at + interval '50 minutes')::text from public.expedicao_bff_tokens_fleetbase where session_id = '${SESSION_C}'`),
    ).toBe("true");

    // Acima do teto de 51 min segue recusado.
    expect(
      erro(`
        update public.expedicao_bff_tokens_fleetbase
           set expira_em = created_at + interval '52 minutes'
         where session_id = '${SESSION_C}';
      `),
    ).toContain("expedicao_bff_tokens_fleetbase_expira_check");
  });
});

describe("expedicao_bff_arquivos (C-04)", () => {
  function arquivoSql(opts: {
    bucket?: string;
    path?: string;
    nome?: string;
    mime?: string;
    tamanho?: number;
    sha?: string;
    status?: string;
    expira?: string;
  } = {}): string {
    const bucket = opts.bucket ?? "expedicao-provas";
    const path = opts.path ?? "org-a/arquivo-1";
    const nome = opts.nome ?? "prova.png";
    const mime = opts.mime ?? "image/png";
    const tamanho = opts.tamanho ?? 1024;
    const sha = opts.sha ?? SHA;
    const status = opts.status ?? "ativo";
    const expira = opts.expira ?? "now() + interval '30 days'";
    return `
      insert into public.expedicao_bff_arquivos
        (organization_id, session_id, enviado_por, bucket, storage_path, nome_sanitizado,
         mime, tamanho_bytes, sha256, status, expira_em)
      values
        ('${ORG_A}', '${SESSION_A}', '${USER_A}', '${bucket}', '${path}', '${nome}',
         '${mime}', ${tamanho}, '${sha}', '${status}', ${expira});
    `;
  }

  it("aceita metadado válido e recusa bucket/MIME/tamanho/sha/nome/status/expiração inválidos", () => {
    sql(arquivoSql());
    expect(sql(`select count(*) from public.expedicao_bff_arquivos where organization_id = '${ORG_A}'`)).toBe("1");
    expect(erro(arquivoSql({ path: "org-a/arquivo-1" }))).toContain(
      "expedicao_bff_arquivos_storage_path_key",
    );
    expect(erro(arquivoSql({ path: "org-a/2", bucket: "public" }))).toContain(
      "expedicao_bff_arquivos_bucket_check",
    );
    expect(erro(arquivoSql({ path: "org-a/3", mime: "image/svg+xml" }))).toContain(
      "expedicao_bff_arquivos_mime_check",
    );
    expect(erro(arquivoSql({ path: "org-a/4", tamanho: 0 }))).toContain(
      "expedicao_bff_arquivos_tamanho_check",
    );
    expect(erro(arquivoSql({ path: "org-a/5", tamanho: 8388609 }))).toContain(
      "expedicao_bff_arquivos_tamanho_check",
    );
    expect(erro(arquivoSql({ path: "org-a/6", sha: "nao-hex" }))).toContain(
      "expedicao_bff_arquivos_sha256_formato",
    );
    expect(erro(arquivoSql({ path: "org-a/7", nome: "../fora.png" }))).toContain(
      "expedicao_bff_arquivos_nome_formato",
    );
    expect(erro(arquivoSql({ path: "org-a/8", status: "publico" }))).toContain(
      "expedicao_bff_arquivos_status_check",
    );
    expect(erro(arquivoSql({ path: "org-a/9", expira: "null" }))).toContain(
      "null value in column \"expira_em\"",
    );
    expect(erro(arquivoSql({ path: "org-a/10", expira: "now() - interval '1 day'" }))).toContain(
      "expedicao_bff_arquivos_expira_check",
    );
  });
});

describe("bucket privado expedicao-provas (C-04 / F-4)", () => {
  it("provisionado idempotente, public=false, 8 MiB, allowlist JPEG/PNG/WebP/PDF e sem policy em storage.objects", () => {
    const bucket = sql(`
      select public::text || '|' || file_size_limit::text || '|' ||
             (select string_agg(m, ',' order by m) from unnest(allowed_mime_types) m)
        from storage.buckets
       where id = 'expedicao-provas'
    `);
    expect(bucket.split("\n").filter(Boolean).at(-1)).toBe(
      "false|8388608|application/pdf,image/jpeg,image/png,image/webp",
    );
    expect(
      sql(`
        select count(*) from pg_policies
         where schemaname = 'storage'
           and tablename = 'objects'
           and (
             coalesce(qual, '') ilike '%expedicao-provas%'
             or coalesce(with_check, '') ilike '%expedicao-provas%'
           )
      `),
    ).toBe("0");
  });
});

describe("expurgo L5 dos tokens Fleetbase (F-5)", () => {
  it("apaga expirado/revogado além do prazo em lote, preserva válido/recente, é idempotente e fail-closed", () => {
    // D: expirado há 10 dias (além da retenção de 7 dias) → apaga.
    sql(
      tokenSql({
        sessao: SESSION_D,
        createdAt: "now() - interval '10 days 40 minutes'",
        expira: "now() - interval '10 days'",
      }),
    );
    // E: expirado há ~30 min (dentro da retenção de 7 dias) → preserva.
    sql(
      tokenSql({
        sessao: SESSION_E,
        createdAt: "now() - interval '60 minutes'",
        expira: "now() - interval '30 minutes'",
      }),
    );
    // F: válido (expira no futuro) → preserva.
    sql(tokenSql({ sessao: SESSION_F }));
    // G: expira no futuro, mas revogado há 10 dias → apaga pela revogação.
    sql(
      tokenSql({
        sessao: SESSION_G,
        createdAt: "now() - interval '20 minutes'",
        expira: "now() + interval '20 minutes'",
        revogado: "now() - interval '10 days'",
        revogadoMotivo: "'logout'",
      }),
    );

    expect(erro(`select public.fn_expedicao_bff_tokens_expurgar(null, 100);`)).toContain(
      "prazo/limite invalido",
    );
    expect(erro(`select public.fn_expedicao_bff_tokens_expurgar(0, 100);`)).toContain(
      "prazo/limite invalido",
    );
    expect(erro(`select public.fn_expedicao_bff_tokens_expurgar(7, 0);`)).toContain(
      "prazo/limite invalido",
    );
    expect(
      erro(`set role authenticated; select public.fn_expedicao_bff_tokens_expurgar(7, 100);`),
    ).toContain("permission denied");
    expect(
      erro(`set role anon; select public.fn_expedicao_bff_tokens_expurgar(7, 100);`),
    ).toContain("permission denied");

    const apagadas = sql(`select public.fn_expedicao_bff_tokens_expurgar(7, 100);`)
      .split("\n")
      .filter(Boolean)
      .at(-1);
    expect(apagadas).toBe("2");
    expect(
      sql(`select count(*) from public.expedicao_bff_tokens_fleetbase where session_id in ('${SESSION_D}', '${SESSION_G}')`),
    ).toBe("0");
    expect(
      sql(`select count(*) from public.expedicao_bff_tokens_fleetbase where session_id in ('${SESSION_E}', '${SESSION_F}')`),
    ).toBe("2");

    // Idempotente 2×: segunda chamada não apaga mais nada.
    expect(
      sql(`select public.fn_expedicao_bff_tokens_expurgar(7, 100);`)
        .split("\n")
        .filter(Boolean)
        .at(-1),
    ).toBe("0");
  });
});
