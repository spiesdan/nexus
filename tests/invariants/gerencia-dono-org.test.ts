/**
 * 0402 — Dono da organização (Gerência · Fase 1) em Postgres real.
 *
 * Prova: coluna/FK `organizations.owner_user_id`; backfill idempotente
 * (created_by admin ativo não-platform → admin mais antigo não-platform →
 * NULL fail-closed); `fn_is_org_owner` (definer/stable/search_path, só o dono
 * true, anon sem EXECUTE, service_role sem claim false); trigger que bloqueia
 * rebaixar/revogar/apagar a membership do dono inclusive via service_role;
 * caminho update (banco anterior sem os objetos + baseline reaplicado).
 */
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { beforeAll, describe, expect, it } from "vitest";

import { motivoDoErro, sql } from "./psql-transporte";

const BASELINE = readFileSync(join(process.cwd(), "supabase", "baseline.sql"), "utf8");

/** Corpo do backfill extraído do próprio baseline (não reimplementado aqui). */
function blocoBackfill(): string {
  const ini = BASELINE.indexOf("-- Backfill idempotente");
  const fim = BASELINE.indexOf("create or replace function public.fn_is_org_owner", ini);
  if (ini === -1 || fim === -1) throw new Error("backfill 0402 não encontrado no baseline");
  return BASELINE.slice(ini, fim);
}

const BACKFILL = blocoBackfill();

const ORG_CREATED = "40200000-0000-4000-8000-0000000000a1";
const ORG_FALLBACK = "40200000-0000-4000-8000-0000000000a2";
const ORG_PLAT = "40200000-0000-4000-8000-0000000000a3";
const ORG_NOADMIN = "40200000-0000-4000-8000-0000000000a4";
const ORG_CREATED_PLAT = "40200000-0000-4000-8000-0000000000a5";
const ORG_TIE = "40200000-0000-4000-8000-0000000000a6";
const ORG_TRIGGER = "40200000-0000-4000-8000-0000000000a7";
const ORG_UPDATE = "40200000-0000-4000-8000-0000000000a8";
const TODAS_ORGS = [
  ORG_CREATED,
  ORG_FALLBACK,
  ORG_PLAT,
  ORG_NOADMIN,
  ORG_CREATED_PLAT,
  ORG_TIE,
  ORG_TRIGGER,
  ORG_UPDATE,
];

const U1 = "40200000-0000-4000-8000-0000000000c1"; // dono escolhido / created_by elegível
const U2 = "40200000-0000-4000-8000-0000000000c2"; // admin antigo (não escolhido quando created_by existe)
const U3 = "40200000-0000-4000-8000-0000000000c3"; // admin jovem
const U4 = "40200000-0000-4000-8000-0000000000c4"; // platform_admin
const U5 = "40200000-0000-4000-8000-0000000000c5"; // admin revogado
const U6 = "40200000-0000-4000-8000-0000000000c6"; // manager (não admin)
const U7 = "40200000-0000-4000-8000-0000000000c7"; // admin mais antigo (fallback)
const U8 = "40200000-0000-4000-8000-0000000000c8"; // admin jovem (fallback)
const U9 = "40200000-0000-4000-8000-0000000000c9"; // admin desempate id
const U10 = "40200000-0000-4000-8000-0000000000ca"; // admin desempate id
const U11 = "40200000-0000-4000-8000-0000000000cb"; // owner do trigger
const U12 = "40200000-0000-4000-8000-0000000000cc"; // outro membro do trigger
const TODOS_USERS = [U1, U2, U3, U4, U5, U6, U7, U8, U9, U10, U11, U12];

const lista = (ids: string[]): string => ids.map((i) => `'${i}'`).join(",");

function limpar(): void {
  sql(`
    update public.organizations set owner_user_id = null where id in (${lista(TODAS_ORGS)});
    delete from public.user_organizations where organization_id in (${lista(TODAS_ORGS)});
    delete from public.platform_admins where user_id in (${lista(TODOS_USERS)});
    delete from public.organizations where id in (${lista(TODAS_ORGS)});
    delete from auth.users where id in (${lista(TODOS_USERS)});
  `);
}

function semearUsuarios(): void {
  sql(`insert into auth.users (id) values ${TODOS_USERS.map((u) => `('${u}')`).join(",")} on conflict (id) do nothing;`);
}

beforeAll(() => {
  limpar();
  semearUsuarios();
});

describe("0402 — schema, função e privilégios (install)", () => {
  it("organizations.owner_user_id é uuid anulável com FK para auth.users on delete restrict", () => {
    const out = sql(`
      select data_type || '|' || is_nullable from information_schema.columns
       where table_schema='public' and table_name='organizations' and column_name='owner_user_id';
      select pg_get_constraintdef(c.oid)
        from pg_constraint c
       where c.conname='organizations_owner_user_id_fkey' and c.conrelid='public.organizations'::regclass;
    `);
    const [col, fk] = out.split("\n");
    expect(col).toBe("uuid|YES");
    expect(fk).toMatch(/FOREIGN KEY \(owner_user_id\) REFERENCES auth\.users\(id\) ON DELETE RESTRICT/i);
  });

  it("fn_is_org_owner é stable, security definer, search_path fixo, e anon não executa", () => {
    const out = sql(`
      select p.prosecdef::text || '|' || p.provolatile::text || '|' || array_to_string(p.proconfig, ',')
        from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname='public' and p.proname='fn_is_org_owner';
      select has_function_privilege('anon', 'public.fn_is_org_owner(uuid)', 'EXECUTE')::text;
      select has_function_privilege('authenticated', 'public.fn_is_org_owner(uuid)', 'EXECUTE')::text;
      select has_function_privilege('service_role', 'public.fn_is_org_owner(uuid)', 'EXECUTE')::text;
    `);
    const [atrib, anon, auth, svc] = out.split("\n");
    expect(atrib).toBe("true|s|search_path=public, pg_temp");
    expect(anon).toBe("false");
    expect(auth).toBe("true");
    expect(svc).toBe("true");
  });

  it("trigger trg_guard_org_owner_membership existe em user_organizations (before update or delete)", () => {
    const out = sql(`
      select pg_get_triggerdef(t.oid)
        from pg_trigger t
       where t.tgname='trg_guard_org_owner_membership'
         and t.tgrelid='public.user_organizations'::regclass and not t.tgisinternal;
    `);
    expect(out).toMatch(/BEFORE (UPDATE OR DELETE|DELETE OR UPDATE)/i);
    expect(out).toMatch(/fn_guard_org_owner_membership\(\)/);
  });

  it("trigger trg_guard_org_owner_change existe em organizations (before insert or update)", () => {
    const out = sql(`
      select pg_get_triggerdef(t.oid)
        from pg_trigger t
       where t.tgname='trg_guard_org_owner_change'
         and t.tgrelid='public.organizations'::regclass and not t.tgisinternal;
    `);
    expect(out).toMatch(/BEFORE (INSERT OR UPDATE|UPDATE OR INSERT)/i);
    expect(out).toMatch(/fn_guard_org_owner_change\(\)/);
  });
});

describe("0402 — backfill idempotente e fail-closed", () => {
  it("escolhe created_by elegível, senão admin mais antigo, ignora platform_admin e deixa NULL sem admin", () => {
    limpar();
    semearUsuarios();
    sql(`
      insert into public.platform_admins (user_id, granted_by, reason) values ('${U4}', '${U4}', 'teste sintetico');
      insert into public.organizations (id, slug, display_name, legal_name, created_by) values
        ('${ORG_CREATED}',      'inv-ger-created',  'Created',  'Created LTDA',  '${U1}'),
        ('${ORG_FALLBACK}',     'inv-ger-fallback', 'Fallback', 'Fallback LTDA', null),
        ('${ORG_PLAT}',         'inv-ger-plat',     'Plat',     'Plat LTDA',     '${U4}'),
        ('${ORG_NOADMIN}',      'inv-ger-noadmin',  'NoAdmin',  'NoAdmin LTDA',  '${U5}'),
        ('${ORG_CREATED_PLAT}', 'inv-ger-cplat',    'CPlat',    'CPlat LTDA',    '${U4}'),
        ('${ORG_TIE}',          'inv-ger-tie',      'Tie',      'Tie LTDA',      null);

      insert into public.user_organizations (user_id, organization_id, role, revoked_at, created_at) values
        -- created_by elegível (U1) mesmo com admin mais antigo (U2)
        ('${U1}', '${ORG_CREATED}', 'admin', null, '2026-01-02'),
        ('${U2}', '${ORG_CREATED}', 'admin', null, '2026-01-01'),
        -- fallback: U8 mais jovem, U7 mais antigo
        ('${U8}', '${ORG_FALLBACK}', 'admin', null, '2026-02-02'),
        ('${U7}', '${ORG_FALLBACK}', 'admin', null, '2026-02-01'),
        -- só platform_admin (U4) é admin ativo → NULL
        ('${U4}', '${ORG_PLAT}', 'admin', null, '2026-01-01'),
        -- só admin revogado (U5) e manager (U6) → NULL
        ('${U5}', '${ORG_NOADMIN}', 'admin', '2026-01-05', '2026-01-01'),
        ('${U6}', '${ORG_NOADMIN}', 'manager', null, '2026-01-01'),
        -- created_by é platform_admin; outro admin elegível U3 → U3
        ('${U4}', '${ORG_CREATED_PLAT}', 'admin', null, '2026-01-01'),
        ('${U3}', '${ORG_CREATED_PLAT}', 'admin', null, '2026-01-02'),
        -- empate de created_at: desempate determinístico por user_id (U9 < U10)
        ('${U10}', '${ORG_TIE}', 'admin', null, '2026-03-01T00:00:00Z'),
        ('${U9}',  '${ORG_TIE}', 'admin', null, '2026-03-01T00:00:00Z');
    `);

    sql(BACKFILL);

    const donos = sql(`
      select slug || '=' || coalesce(owner_user_id::text, 'NULL')
        from public.organizations
       where id in (${lista(TODAS_ORGS)})
       order by slug;
    `).split("\n");
    expect(donos).toEqual([
      "inv-ger-cplat=" + U3,
      "inv-ger-created=" + U1,
      "inv-ger-fallback=" + U7,
      "inv-ger-noadmin=NULL",
      "inv-ger-plat=NULL",
      "inv-ger-tie=" + U9,
    ]);

    // Idempotência: rodar de novo não troca dono já preenchido.
    sql(`update public.organizations set owner_user_id = '${U2}' where id = '${ORG_CREATED}';`);
    sql(BACKFILL);
    expect(
      sql(`select owner_user_id::text from public.organizations where id='${ORG_CREATED}';`),
    ).toBe(U2);
  });
});

describe("0402 — fn_is_org_owner e trigger com sessões reais", () => {
  it("true só para auth.uid() = owner_user_id; admin/outra org/platform_admin/service_role → false; anon negado", () => {
    limpar();
    semearUsuarios();
    sql(`
      insert into public.platform_admins (user_id, granted_by, reason) values ('${U4}', '${U4}', 'teste sintetico');
      insert into public.organizations (id, slug, display_name, legal_name, owner_user_id) values
        ('${ORG_TRIGGER}', 'inv-ger-owner', 'Owner', 'Owner LTDA', '${U11}'),
        ('${ORG_CREATED}', 'inv-ger-outra', 'Outra', 'Outra LTDA', '${U11}');
      insert into public.user_organizations (user_id, organization_id, role) values
        ('${U11}', '${ORG_TRIGGER}', 'admin'),
        ('${U12}', '${ORG_TRIGGER}', 'admin'),
        ('${U4}',  '${ORG_TRIGGER}', 'admin');
    `);

    const avaliar = (uid: string | null, org: string): string =>
      sql(`
        set role authenticated;
        select set_config('request.jwt.claims', '${uid ? JSON.stringify({ sub: uid }) : ""}', false);
        select coalesce(public.fn_is_org_owner('${org}')::text, 'NULL');
      `).split("\n").pop() as string;

    expect(avaliar(U11, ORG_TRIGGER)).toBe("true");
    expect(avaliar(U12, ORG_TRIGGER)).toBe("false"); // admin não-dono
    expect(avaliar(U4, ORG_TRIGGER)).toBe("false"); // platform_admin sem bypass
    expect(avaliar(U11, ORG_CREATED)).toBe("true"); // dono de outra org própria
    expect(avaliar(U12, ORG_CREATED)).toBe("false"); // outra org
    expect(avaliar(null, ORG_TRIGGER)).toBe("false");

    // service_role sem claim (auth.uid() null) → false
    const svc = sql(`
      select set_config('request.jwt.claims', '', false);
      set role service_role;
      select coalesce(public.fn_is_org_owner('${ORG_TRIGGER}')::text, 'NULL');
    `).split("\n").pop();
    expect(svc).toBe("false");

    // anon não tem EXECUTE (a varredura anon pós-apêndice confirma)
    const erroAnon = (() => {
      try {
        sql(`
          set role anon;
          select set_config('request.jwt.claims', '', false);
          select public.fn_is_org_owner('${ORG_TRIGGER}');
        `);
        return "";
      } catch (e) {
        return motivoDoErro(e);
      }
    })();
    expect(erroAnon).toMatch(/permission denied/i);
  });

  it("trigger bloqueia rebaixar/revogar/apagar a membership do dono, inclusive service_role; outro membro passa", () => {
    limpar();
    semearUsuarios();
    sql(`
      insert into public.organizations (id, slug, display_name, legal_name, owner_user_id)
      values ('${ORG_TRIGGER}', 'inv-ger-trg', 'Trigger', 'Trigger LTDA', '${U11}');
      insert into public.user_organizations (user_id, organization_id, role) values
        ('${U11}', '${ORG_TRIGGER}', 'admin'),
        ('${U12}', '${ORG_TRIGGER}', 'admin');
    `);

    const bloqueia = (script: string) => {
      try {
        sql(script);
        return "";
      } catch (e) {
        return motivoDoErro(e);
      }
    };

    expect(
      bloqueia(`update public.user_organizations set role='manager' where user_id='${U11}' and organization_id='${ORG_TRIGGER}';`),
    ).toMatch(/owner_membership_protected/);
    expect(
      bloqueia(`update public.user_organizations set revoked_at=now() where user_id='${U11}' and organization_id='${ORG_TRIGGER}';`),
    ).toMatch(/owner_membership_protected/);
    expect(
      bloqueia(`delete from public.user_organizations where user_id='${U11}' and organization_id='${ORG_TRIGGER}';`),
    ).toMatch(/owner_membership_protected/);
    // mesmo via service_role (backstop contra qualquer handler)
    expect(
      bloqueia(`
        set role service_role;
        update public.user_organizations set role='viewer' where user_id='${U11}' and organization_id='${ORG_TRIGGER}';
      `),
    ).toMatch(/owner_membership_protected/);

    // estado do dono intacto
    expect(
      sql(`select role || '|' || coalesce(revoked_at::text,'null') from public.user_organizations where user_id='${U11}' and organization_id='${ORG_TRIGGER}';`),
    ).toBe("admin|null");

    // controle positivo: outro admin pode ser rebaixado e revogado
    sql(`
      update public.user_organizations set role='manager' where user_id='${U12}' and organization_id='${ORG_TRIGGER}';
      update public.user_organizations set revoked_at=now() where user_id='${U12}' and organization_id='${ORG_TRIGGER}';
    `);
    expect(
      sql(`select role || '|' || (revoked_at is not null)::text from public.user_organizations where user_id='${U12}' and organization_id='${ORG_TRIGGER}';`),
    ).toBe("manager|true");
  });
});

describe("0402 — owner_user_id não muda direto (inclusive platform_admin/service_role) e FK RESTRICT", () => {
  it("platform_admin via RLS e service_role são bloqueados; postgres (caminho controlado) passa; apagar auth user dono falha", () => {
    limpar();
    semearUsuarios();
    sql(`
      insert into public.platform_admins (user_id, granted_by, reason) values ('${U4}', '${U4}', 'teste sintetico');
      insert into public.organizations (id, slug, display_name, legal_name, owner_user_id)
      values ('${ORG_TRIGGER}', 'inv-ger-guard', 'Guard', 'Guard LTDA', '${U11}');
      insert into public.user_organizations (user_id, organization_id, role) values
        ('${U11}', '${ORG_TRIGGER}', 'admin'),
        ('${U12}', '${ORG_TRIGGER}', 'admin');
    `);

    const tentar = (script: string): string => {
      try {
        sql(script);
        return "";
      } catch (e) {
        return motivoDoErro(e);
      }
    };

    // platform_admin (authenticated com claim de platform admin) passa a RLS
    // orgs_write_platform_admin, mas o trigger BEFORE UPDATE bloqueia o dono.
    const errPlat = tentar(`
      set role authenticated;
      select set_config('request.jwt.claims', '${JSON.stringify({ sub: U4, role: "authenticated" })}', false);
      update public.organizations set owner_user_id = '${U12}' where id = '${ORG_TRIGGER}';
    `);
    expect(errPlat).toMatch(/owner_user_change_protected/);

    // service_role também é bloqueado pelo trigger.
    const errSvc = tentar(`
      set role service_role;
      select set_config('request.jwt.claims', '', false);
      update public.organizations set owner_user_id = '${U12}' where id = '${ORG_TRIGGER}';
    `);
    expect(errSvc).toMatch(/owner_user_change_protected/);

    // dono continua o mesmo após as tentativas.
    expect(sql(`select owner_user_id::text from public.organizations where id='${ORG_TRIGGER}';`)).toBe(U11);

    // Caminho controlado (papel postgres / futura RPC SECURITY DEFINER) passa.
    sql(`update public.organizations set owner_user_id='${U12}' where id='${ORG_TRIGGER}';`);
    expect(sql(`select owner_user_id::text from public.organizations where id='${ORG_TRIGGER}';`)).toBe(U12);
    sql(`update public.organizations set owner_user_id='${U11}' where id='${ORG_TRIGGER}';`);

    // FK ON DELETE RESTRICT: apagar o usuário dono em auth.users não zera o dono.
    const errDelete = tentar(`delete from auth.users where id='${U11}';`);
    // A exclusão do auth user dono é barrada fail-closed (trigger da membership
    // dono primeiro, FK ON DELETE RESTRICT como segunda barreira).
    expect(errDelete).toMatch(/owner_membership_protected|foreign key|violates|23503/i);
    expect(sql(`select owner_user_id::text from public.organizations where id='${ORG_TRIGGER}';`)).toBe(U11);

    // INSERT (SEG-1409-02 adendo): platform_admin via JWT e service_role não
    // criam organização já com owner_user_id; postgres (migração) cria.
    const errInsertPlat = tentar(`
      set role authenticated;
      select set_config('request.jwt.claims', '${JSON.stringify({ sub: U4, role: "authenticated" })}', false);
      insert into public.organizations (id, slug, display_name, legal_name, owner_user_id)
      values ('${ORG_CREATED}', 'inv-ger-plat-insert', 'Plat Insert', 'Plat Insert LTDA', '${U4}');
    `);
    expect(errInsertPlat).toMatch(/owner_user_change_protected/);

    const errInsertSvc = tentar(`
      set role service_role;
      select set_config('request.jwt.claims', '', false);
      insert into public.organizations (id, slug, display_name, legal_name, owner_user_id)
      values ('${ORG_CREATED}', 'inv-ger-svc-insert', 'Svc Insert', 'Svc Insert LTDA', '${U12}');
    `);
    expect(errInsertSvc).toMatch(/owner_user_change_protected/);

    // Controle positivo: papel postgres (migração/seed controlado) cria com dono.
    sql(`
      insert into public.organizations (id, slug, display_name, legal_name, owner_user_id)
      values ('${ORG_CREATED}', 'inv-ger-pg-insert', 'Pg Insert', 'Pg Insert LTDA', '${U11}');
    `);
    expect(sql(`select owner_user_id::text from public.organizations where id='${ORG_CREATED}';`)).toBe(U11);
    limpar();
  });
});

describe("0402 — trigger não deixa mover a membership do dono para outra org (SEG-1409-01)", () => {
  it("mover membership do dono por admin multi-org ou service_role falha; mover não-dono passa", () => {
    limpar();
    semearUsuarios();
    sql(`
      insert into public.organizations (id, slug, display_name, legal_name, owner_user_id) values
        ('${ORG_TRIGGER}',  'inv-ger-move-x', 'Move X', 'Move X LTDA', '${U11}'),
        ('${ORG_FALLBACK}', 'inv-ger-move-y', 'Move Y', 'Move Y LTDA', null),
        ('${ORG_TIE}',      'inv-ger-move-z', 'Move Z', 'Move Z LTDA', null);
      insert into public.user_organizations (user_id, organization_id, role) values
        ('${U11}', '${ORG_TRIGGER}',  'admin'),
        ('${U12}', '${ORG_TRIGGER}',  'admin'),
        ('${U12}', '${ORG_FALLBACK}', 'admin');
    `);

    const tentar = (script: string): string => {
      try {
        sql(script);
        return "";
      } catch (e) {
        return motivoDoErro(e);
      }
    };

    // Admin de X e Y move a membership do dono de X para Y (owner de Y nulo):
    // trigger consulta OLD (X) e bloqueia antes de qualquer troca.
    const errAdmin = tentar(`
      set role authenticated;
      select set_config('request.jwt.claims', '${JSON.stringify({ sub: U12, role: "authenticated" })}', false);
      update public.user_organizations set organization_id = '${ORG_FALLBACK}'
       where user_id = '${U11}' and organization_id = '${ORG_TRIGGER}';
    `);
    expect(errAdmin).toMatch(/owner_membership_protected:.*movido/);

    // service_role também não move o dono para org sem dono (destino nulo).
    const errSvc = tentar(`
      set role service_role;
      select set_config('request.jwt.claims', '', false);
      update public.user_organizations set organization_id = '${ORG_TIE}'
       where user_id = '${U11}' and organization_id = '${ORG_TRIGGER}';
    `);
    expect(errSvc).toMatch(/owner_membership_protected:.*movido/);

    // Trocar o user_id da membership do dono também é "mover".
    const errTrocaUser = tentar(`
      update public.user_organizations set user_id = '${U12}'
       where user_id = '${U11}' and organization_id = '${ORG_TRIGGER}';
    `);
    expect(errTrocaUser).toMatch(/owner_membership_protected:.*movido/);

    // Dono continua vinculado a X como admin.
    expect(
      sql(`select organization_id::text || '|' || role from public.user_organizations where user_id='${U11}' and organization_id='${ORG_TRIGGER}';`),
    ).toBe(ORG_TRIGGER + "|admin");

    // Controle positivo: mover membership de não-dono (U12 de Y para Z) passa.
    sql(`
      set role service_role;
      select set_config('request.jwt.claims', '', false);
      update public.user_organizations set organization_id = '${ORG_TIE}'
       where user_id = '${U12}' and organization_id = '${ORG_FALLBACK}';
    `);
    expect(
      sql(`select organization_id::text from public.user_organizations where user_id='${U12}' and organization_id='${ORG_TIE}';`),
    ).toBe(ORG_TIE);
  });
});

describe("0402 — caminho update (banco anterior + baseline reaplicado)", () => {
  it("aplica baseline sobre banco sem coluna/função/trigger: cria tudo, backfill e mantém privilégios", () => {
    limpar();
    semearUsuarios();
    // Simula banco anterior à 0402: sem trigger/funções/FK/coluna.
    sql(`
      drop trigger if exists trg_guard_org_owner_membership on public.user_organizations;
      drop trigger if exists trg_guard_org_owner_change on public.organizations;
      drop function if exists public.fn_guard_org_owner_membership();
      drop function if exists public.fn_guard_org_owner_change();
      drop function if exists public.fn_is_org_owner(uuid);
      alter table public.organizations drop constraint if exists organizations_owner_user_id_fkey;
      alter table public.organizations drop column if exists owner_user_id;

      insert into public.organizations (id, slug, display_name, legal_name, created_by)
      values ('${ORG_UPDATE}', 'inv-ger-update', 'Update', 'Update LTDA', '${U1}');
      insert into public.user_organizations (user_id, organization_id, role)
      values ('${U1}', '${ORG_UPDATE}', 'admin');
    `);

    // Reaplica o baseline (mesmo caminho do update.sh; harness sem ON_ERROR_STOP).
    const container = process.env.TEST_DB_CONTAINER as string;
    const res = spawnSync(
      "docker",
      ["exec", "-i", container, "psql", "-U", "postgres", "-d", "postgres", "-v", "ON_ERROR_STOP=0", "-f", "-"],
      { input: BASELINE, encoding: "utf8" },
    );
    expect(res.status, res.stderr?.slice(-2000)).toBe(0);

    const out = sql(`
      select is_nullable from information_schema.columns
       where table_schema='public' and table_name='organizations' and column_name='owner_user_id';
      select coalesce(owner_user_id::text, 'NULL') from public.organizations where id='${ORG_UPDATE}';
      select p.prosecdef::text from pg_proc p join pg_namespace n on n.oid=p.pronamespace
       where n.nspname='public' and p.proname='fn_is_org_owner';
      select has_function_privilege('anon', 'public.fn_is_org_owner(uuid)', 'EXECUTE')::text;
      select count(*) from pg_trigger where tgname='trg_guard_org_owner_membership'
        and tgrelid='public.user_organizations'::regclass and not tgisinternal;
      select count(*) from pg_trigger where tgname='trg_guard_org_owner_change'
        and tgrelid='public.organizations'::regclass and not tgisinternal;
    `).split("\n");
    expect(out).toEqual(["YES", U1, "true", "false", "1", "1"]);

    // Backfill não sobrescreve dono já definido após reaplicação.
    sql(`update public.organizations set owner_user_id='${U12}' where id='${ORG_UPDATE}';`);
    spawnSync(
      "docker",
      ["exec", "-i", container, "psql", "-U", "postgres", "-d", "postgres", "-v", "ON_ERROR_STOP=0", "-f", "-"],
      { input: BASELINE, encoding: "utf8" },
    );
    expect(
      sql(`select owner_user_id::text from public.organizations where id='${ORG_UPDATE}';`),
    ).toBe(U12);
    limpar();
  }, 180_000);
});
