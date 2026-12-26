import { beforeAll, describe, expect, it } from "vitest";

import { sql } from "./psql-transporte";

/**
 * 0396 — TIMELINE DA CARGA (F1): função definer estreita, RLS do audit intacta.
 *
 * O que este invariante mede em Postgres real (baseline aplicado):
 *  - `api_audit_log` continua admin-only para leitura direta (viewer → 0 linhas);
 *  - a função `fn_expedicao_carga_timeline(p_shipment, p_limite)` é STABLE,
 *    SECURITY DEFINER com search_path fixo + pg_temp, sem SQL dinâmico nem
 *    escrita, e devolve dados da MESMA organização com projeção whitelist;
 *  - viewer da org lê; viewer de outra org / carga inexistente → NULL;
 *    platform admin segue a regra existente;
 *  - `p_limite` é clampado em 1..200 no SQL;
 *  - nunca sai actor_ip, actor_user_agent, request_id, metadata bruta, e-mail
 *    ou telefone; `ator.nome` só de full_name de membro da mesma org;
 *  - eventos ligados por resource_id de itens/provas e por metadata.shipment_id
 *    entram; os de outra carga/org ficam de fora.
 */
const ORG_A = "0e0396aa-0000-4000-8000-000000000001";
const ORG_B = "0e0396aa-0000-4000-8000-000000000002";
const USER_VIEWER_A = "0e0396aa-1111-4000-8000-000000000001";
const USER_VIEWER_B = "0e0396aa-1111-4000-8000-000000000002";
const USER_PLATFORM = "0e0396aa-1111-4000-8000-000000000003";
const USER_SEM_VINCULO = "0e0396aa-1111-4000-8000-000000000004";

const SHIP_A = "0e0396aa-2222-4000-8000-000000000001";
const SHIP_B = "0e0396aa-2222-4000-8000-000000000002";
const SHIP_OUTRA_A = "0e0396aa-2222-4000-8000-000000000003";
const SHIP_LIMITE = "0e0396aa-2222-4000-8000-000000000004";

const ORDER_A = "0e0396aa-3333-4000-8000-000000000001";
const ORDER_B = "0e0396aa-3333-4000-8000-000000000002";
const ORDER_OUTRA = "0e0396aa-3333-4000-8000-000000000003";
const ORDER_LIMITE = "0e0396aa-3333-4000-8000-000000000004";
const SO_A = "0e0396aa-4444-4000-8000-000000000001";
const PROVA_A = "0e0396aa-5555-4000-8000-000000000001";

function comoUsuario(userId: string, script: string): string {
  return sql(`
    set role authenticated;
    select set_config('request.jwt.claims', '{"sub":"${userId}"}', false);
    ${script}
  `)
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean)
    .at(-1) as string;
}

function chamar(userId: string, shipment: string, limite?: number): string {
  const args = limite === undefined ? `'${shipment}'` : `'${shipment}', ${limite}`;
  return comoUsuario(
    userId,
    `select coalesce(public.fn_expedicao_carga_timeline(${args})::text, 'NULL');`,
  );
}

interface EventoAuditoriaResposta {
  tipo: string;
  em: string;
  ator: { user_id: string | null; nome: string | null };
  resource: { id: string | null };
  detalhes: Record<string, unknown>;
}

interface PresencasResposta {
  acoes_carga: string[];
  itens_separados: string[];
  itens_status: string[];
  provas: string[];
  destinos_entrada: string[];
  entrada_sem_destino: boolean;
}

function json(resposta: string): {
  eventos: EventoAuditoriaResposta[];
  eventos_fim?: EventoAuditoriaResposta[];
  total: number;
  primeiro_em: string | null;
  presencas?: PresencasResposta;
} {
  expect(resposta).not.toBe("NULL");
  return JSON.parse(resposta) as {
    eventos: EventoAuditoriaResposta[];
    eventos_fim?: EventoAuditoriaResposta[];
    total: number;
    primeiro_em: string | null;
    presencas?: PresencasResposta;
  };
}

beforeAll(() => {
  sql(`
    delete from public.api_audit_log where organization_id in ('${ORG_A}', '${ORG_B}');

    insert into auth.users (id, email, raw_user_meta_data) values
      ('${USER_VIEWER_A}', 'viewer-a@invariant.test', '{"full_name":"Pessoa A"}'::jsonb),
      ('${USER_VIEWER_B}', 'viewer-b@invariant.test', '{"full_name":"Pessoa B"}'::jsonb),
      ('${USER_PLATFORM}', 'platform@invariant.test', '{"full_name":"Admin Plataforma"}'::jsonb),
      ('${USER_SEM_VINCULO}', 'sem-vinculo@invariant.test', '{"full_name":"Sem Vinculo"}'::jsonb)
    on conflict (id) do update set raw_user_meta_data = excluded.raw_user_meta_data;

    insert into public.organizations (id, slug, legal_name, display_name) values
      ('${ORG_A}', 'inv-0396-a', 'Org A 0396', 'Org A 0396'),
      ('${ORG_B}', 'inv-0396-b', 'Org B 0396', 'Org B 0396')
    on conflict (id) do nothing;

    insert into public.user_organizations (user_id, organization_id, role) values
      ('${USER_VIEWER_A}', '${ORG_A}', 'viewer'),
      ('${USER_VIEWER_B}', '${ORG_B}', 'viewer')
    on conflict (user_id, organization_id) do update set role = excluded.role, revoked_at = null;

    insert into public.platform_admins (user_id, granted_by, reason)
      values ('${USER_PLATFORM}', '${USER_VIEWER_A}', 'invariante 0396')
      on conflict (user_id) do nothing;

    insert into public.shipments (id, organization_id, numero, status, created_at, started_at) values
      ('${SHIP_A}', '${ORG_A}', 3961, 'em_rota', '2026-12-25T10:00:00Z', '2026-12-25T11:00:00Z'),
      ('${SHIP_OUTRA_A}', '${ORG_A}', 3962, 'montando', '2026-12-25T09:00:00Z', null),
      ('${SHIP_B}', '${ORG_B}', 3963, 'em_rota', '2026-12-25T09:00:00Z', null),
      ('${SHIP_LIMITE}', '${ORG_A}', 3964, 'montando', '2026-12-25T09:00:00Z', null)
    on conflict (id) do nothing;

    insert into public.commercial_orders
      (id, organization_id, numero, cliente_nome, status, total_cents)
    values
      ('${ORDER_A}', '${ORG_A}', 3961, 'Cliente A', 'aprovado', 1000),
      ('${ORDER_B}', '${ORG_B}', 3962, 'Cliente B', 'aprovado', 1000),
      ('${ORDER_OUTRA}', '${ORG_A}', 3963, 'Cliente Outra', 'aprovado', 1000),
      ('${ORDER_LIMITE}', '${ORG_A}', 3964, 'Cliente Limite', 'aprovado', 1000)
    on conflict (id) do nothing;

    insert into public.shipment_orders (id, organization_id, shipment_id, order_id, sequencia)
    values ('${SO_A}', '${ORG_A}', '${SHIP_A}', '${ORDER_A}', 1)
    on conflict (id) do nothing;

    insert into public.shipment_proofs (id, organization_id, shipment_id, order_id, storage_path)
    values ('${PROVA_A}', '${ORG_A}', '${SHIP_A}', '${ORDER_A}', '${ORG_A}/${ORDER_A}/prova.png')
    on conflict (id) do nothing;
  `);
});

describe("0396 — fn_expedicao_carga_timeline: propriedades e grants", () => {
  it("é STABLE, SECURITY DEFINER, search_path fixo com pg_temp e não escreve", () => {
    const info = sql(`
      select p.provolatile::text || '|' || p.prosecdef::text || '|' ||
             coalesce(array_to_string(p.proconfig, ','), '')
        from pg_proc p
        join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'public'
         and p.proname = 'fn_expedicao_carga_timeline';
    `);
    expect(info).toMatch(/^s\|true\|/);
    expect(info).toContain("pg_temp");
    expect(info).toContain("search_path=public");

    const corpo = sql(`
      select pg_get_functiondef('public.fn_expedicao_carga_timeline(uuid,integer)'::regprocedure);
    `);
    expect(corpo).not.toMatch(/\binsert\s+into\b/i);
    expect(corpo).not.toMatch(/\bupdate\s+public\./i);
    expect(corpo).not.toMatch(/\bdelete\s+from\b/i);
    expect(corpo).not.toMatch(/\btruncate\b/i);
    expect(corpo).not.toMatch(/execute\s+format|execute\s+'/i);
  });

  it("anon/service_role não executam; authenticated executa; PUBLIC sem grant direto", () => {
    const anon = sql(
      `select has_function_privilege('anon', 'public.fn_expedicao_carga_timeline(uuid,integer)', 'execute')::text;`,
    );
    const auth = sql(
      `select has_function_privilege('authenticated', 'public.fn_expedicao_carga_timeline(uuid,integer)', 'execute')::text;`,
    );
    const service = sql(
      `select has_function_privilege('service_role', 'public.fn_expedicao_carga_timeline(uuid,integer)', 'execute')::text;`,
    );
    expect(anon).toBe("false");
    expect(auth).toBe("true");
    expect(service).toBe("false");

    const acl = sql(`
      select coalesce(p.proacl::text, '') from pg_proc p
        join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'public' and p.proname = 'fn_expedicao_carga_timeline';
    `);
    // PUBLIC é o grantee vazio (`=X/...` no começo/lista); `authenticated=X/`
    // é o grant nominal correto.
    expect(acl).not.toMatch(/(^|[{,])=X\//);
  });

  it("api_audit_log continua admin-only para leitura direta do viewer", () => {
    sql(`
      insert into public.api_audit_log
        (organization_id, actor_user_id, action, resource_type, resource_id, metadata, created_at)
      values
        ('${ORG_A}', '${USER_VIEWER_A}', 'shipment.created', 'shipments', '${SHIP_A}',
         '{"status":"montando","numero":3961}'::jsonb, '2026-12-25T10:00:01Z');
    `);
    const direto = comoUsuario(
      USER_VIEWER_A,
      `select count(*) from public.api_audit_log where organization_id = '${ORG_A}';`,
    );
    expect(direto).toBe("0");
    // A política existente não foi afrouxada: a timeline lê via função.
    const eventos = json(chamar(USER_VIEWER_A, SHIP_A));
    expect(eventos.eventos.some((e) => e.tipo === "shipment.created")).toBe(true);
  });
});

describe("0396 — isolamento por organização e platform admin", () => {
  it("viewer da mesma org lê a própria carga; viewer de outra org e carga inexistente → NULL", () => {
    const propria = chamar(USER_VIEWER_A, SHIP_A);
    expect(propria).not.toBe("NULL");

    expect(chamar(USER_VIEWER_A, SHIP_B)).toBe("NULL");
    expect(chamar(USER_VIEWER_B, SHIP_A)).toBe("NULL");
    expect(chamar(USER_VIEWER_A, "0e0396aa-9999-4000-8000-000000000000")).toBe("NULL");
  });

  it("platform admin segue a regra existente (fn_is_platform_admin)", () => {
    const r = chamar(USER_PLATFORM, SHIP_A);
    expect(r).not.toBe("NULL");
    expect(json(r).eventos.length).toBeGreaterThan(0);
  });

  it("eventos de outra carga/org e de recurso estranho não entram; item/prova/metadata entram", () => {
    sql(`
      insert into public.api_audit_log
        (organization_id, actor_user_id, action, resource_type, resource_id, metadata, created_at)
      values
        ('${ORG_A}', '${USER_VIEWER_A}', 'shipment.updated', 'shipments', '${SHIP_A}', '{}'::jsonb, '2026-12-25T10:02:00Z'),
        ('${ORG_A}', '${USER_VIEWER_A}', 'shipment.updated', 'shipments', '${SHIP_OUTRA_A}', '{}'::jsonb, '2026-12-25T10:02:01Z'),
        ('${ORG_B}', '${USER_VIEWER_B}', 'shipment.updated', 'shipments', '${SHIP_B}', '{}'::jsonb, '2026-12-25T10:02:02Z'),
        ('${ORG_B}', '${USER_VIEWER_B}', 'shipment.updated', 'shipments', '${SHIP_A}', '{}'::jsonb, '2026-12-25T10:02:03Z'),
        ('${ORG_A}', '${USER_VIEWER_A}', 'shipment_order.separado', 'shipment_orders', '${SO_A}', '{}'::jsonb, '2026-12-25T10:03:00Z'),
        ('${ORG_A}', '${USER_VIEWER_A}', 'shipment.proof_uploaded', 'shipment_proofs', '${PROVA_A}', '{}'::jsonb, '2026-12-25T10:04:00Z'),
        ('${ORG_A}', '${USER_VIEWER_A}', 'shipment.google_check.registrado', 'shipment_destination_google_checks', '0e0396aa-6666-4000-8000-000000000001', '{"shipment_id":"${SHIP_A}"}'::jsonb, '2026-12-25T10:05:00Z'),
        ('${ORG_A}', '${USER_VIEWER_A}', 'shipment.updated', 'shipments', '${SHIP_OUTRA_A}', '{"shipment_id":"${SHIP_A}"}'::jsonb, '2026-12-25T10:06:00Z')
      on conflict do nothing;
    `);
    const r = json(chamar(USER_VIEWER_A, SHIP_A));
    const tipos = r.eventos.map((e) => `${e.tipo}|${e.resource.id}`);
    expect(tipos).toContain(`shipment_order.separado|${SO_A}`);
    expect(tipos).toContain(`shipment.proof_uploaded|${PROVA_A}`);
    expect(tipos).toContain(
      "shipment.google_check.registrado|0e0396aa-6666-4000-8000-000000000001",
    );
    // O evento da OUTRA carga com metadata.shipment_id desta carga entra; o da
    // outra carga sem metadata fica de fora; nada da ORG_B vaza.
    expect(
      r.eventos.filter((e) => e.resource.id === SHIP_OUTRA_A).map((e) => e.em),
    ).toEqual(["2026-12-25T10:06:00+00:00"]);
    expect(r.eventos.some((e) => e.resource.id === SHIP_B)).toBe(false);
    for (const e of r.eventos) expect(e.resource.id).not.toBe(SHIP_B);
  });
});

describe("0396 — p_limite clampado 1..200 no SQL", () => {
  it("9999 → 200, 0 → 1, default → 100; total real preservado", () => {
    sql(`
      insert into public.api_audit_log
        (organization_id, actor_user_id, action, resource_type, resource_id, metadata, created_at)
      select '${ORG_A}', '${USER_VIEWER_A}',
             case when g = 1 then 'shipment.created' else 'shipment.updated' end,
             'shipments', '${SHIP_LIMITE}',
             jsonb_build_object('numero', g), timestamp '2026-12-25T12:00:00Z' + (g || ' seconds')::interval
        from generate_series(1, 250) g;
    `);
    const gigante = json(chamar(USER_VIEWER_A, SHIP_LIMITE, 9999));
    expect(gigante.total).toBe(250);
    expect(gigante.eventos).toHaveLength(200);

    const zero = json(chamar(USER_VIEWER_A, SHIP_LIMITE, 0));
    expect(zero.total).toBe(250);
    expect(zero.eventos).toHaveLength(1);

    const padrao = json(chamar(USER_VIEWER_A, SHIP_LIMITE));
    expect(padrao.total).toBe(250);
    expect(padrao.eventos).toHaveLength(100);

    const negativo = json(chamar(USER_VIEWER_A, SHIP_LIMITE, -50));
    expect(negativo.eventos).toHaveLength(1);

    // O primeiro_em é o menor created_at real, mesmo com o corte no limite.
    expect(padrao.primeiro_em).toBe("2026-12-25T12:00:01+00:00");
    // A janela `eventos` é a dos mais antigos (ASC): inclui o shipment.created
    // (g=1) mesmo com 250 eventos; a janela `eventos_fim` traz os mais recentes.
    expect(padrao.eventos[0]?.tipo).toBe("shipment.created");
    expect(padrao.eventos[0]?.em).toBe("2026-12-25T12:00:01+00:00");
    expect(gigante.eventos_fim).toHaveLength(200);
    expect(gigante.eventos_fim?.[0]?.em).toBe("2026-12-25T12:04:10+00:00");
    // Presenças resumem TODO o conjunto (fora da janela também).
    expect(padrao.presencas?.acoes_carga).toEqual(
      expect.arrayContaining(["shipment.created", "shipment.updated"]),
    );
  });
});

describe("0396 — whitelist sem PII e nome de exibição só de membro da mesma org", () => {
  it("remove IP/UA/request_id/metadata bruta/e-mail/telefone; mantém campos seguros", () => {
    const SHIP_PII = "0e0396aa-2222-4000-8000-000000000009";
    sql(`
      insert into public.shipments (id, organization_id, numero, status, created_at)
        values ('${SHIP_PII}', '${ORG_A}', 3969, 'montando', '2026-12-25T12:00:00Z')
        on conflict (id) do nothing;
      insert into public.api_audit_log
        (organization_id, actor_user_id, actor_ip, actor_user_agent, request_id, action,
         resource_type, resource_id, metadata, created_at)
      values
        ('${ORG_A}', '${USER_VIEWER_A}', '203.0.113.9'::inet, 'Mozilla/5.0', 'req-segredo',
         'shipment.updated', 'shipments', '${SHIP_PII}',
         jsonb_build_object(
           'status_antes', 'montando',
           'status_depois', 'em_rota',
           'destino', 'Canoinhas/SC',
           'versao', 3,
           'email', 'cliente@segredo.test',
           'telefone', '41999998888',
           'anexo', 'documento-privado.pdf'
         ),
         '2026-12-25T12:00:01Z'),
        ('${ORG_A}', '${USER_SEM_VINCULO}', null, null, null,
         'shipment.updated', 'shipments', '${SHIP_PII}', '{}'::jsonb, '2026-12-25T12:00:02Z'),
        ('${ORG_A}', '${USER_VIEWER_B}', null, null, null,
         'shipment.updated', 'shipments', '${SHIP_PII}', '{}'::jsonb, '2026-12-25T12:00:03Z');
    `);
    const texto = chamar(USER_VIEWER_A, SHIP_PII);
    const r = json(texto);
    const evento = r.eventos.find((e) => e.ator.user_id === USER_VIEWER_A)!;
    expect(evento.ator.nome).toBe("Pessoa A");
    expect(evento.detalhes).toEqual({
      status_antes: "montando",
      status_depois: "em_rota",
      destino: "Canoinhas/SC",
      versao: 3,
    });
    const semVinculo = r.eventos.find((e) => e.ator.user_id === USER_SEM_VINCULO)!;
    expect(semVinculo.ator.nome).toBeNull();
    const deOutraOrg = r.eventos.find((e) => e.ator.user_id === USER_VIEWER_B)!;
    expect(deOutraOrg.ator.nome).toBeNull();

    for (const proibido of [
      "203.0.113.9",
      "Mozilla/5.0",
      "req-segredo",
      "cliente@segredo.test",
      "41999998888",
      "documento-privado.pdf",
      "viewer-a@invariant.test",
      "actor_ip",
      "actor_user_agent",
      "request_id",
    ]) {
      expect(texto).not.toContain(proibido);
    }
  });
});
