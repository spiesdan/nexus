import { describe, expect, it } from "vitest";

import { countAs, sql } from "./gov-helpers";

/**
 * O VÍNCULO TELEFONE↔USUÁRIO NÃO VAZA ENTRE PESSOAS NEM ENTRE ORGANIZAÇÕES — E
 * O USUÁRIO NÃO ESCREVE O PRÓPRIO VÍNCULO.
 *
 * Por que arquivo próprio: `rls-isolation.test.ts` tem lista fixa, e a doutrina
 * deste repo é que tabela nova com `organization_id` precisa de prova de
 * COMPORTAMENTO, não só de "existe policy". A regra aqui é mais estreita que a
 * de uma tabela tenant-flat: a linha é do USUÁRIO, não só da organização. Um
 * colega de empresa não pode ler o telefone do outro, e ninguém além do
 * service role pode criar, aprovar ou revogar vínculo.
 *
 * O caminho medido é o da produção: `set role authenticated` + JWT claims, a
 * mesma pergunta que a policy faz para `auth.uid()`.
 */

const ORG_A = "dddddddd-0000-4000-8000-00000000000a";
const ORG_B = "dddddddd-0000-4000-8000-00000000000b";
const USER_A1 = "dddddddd-1111-4000-8000-00000000000a";
const USER_A2 = "dddddddd-1111-4000-8000-00000000000b";
const USER_B1 = "dddddddd-1111-4000-8000-00000000000c";

function semear(): void {
  sql(`
    delete from public.user_phones where organization_id in ('${ORG_A}', '${ORG_B}');
    delete from public.user_phone_challenges where organization_id in ('${ORG_A}', '${ORG_B}');
    delete from public.user_organizations where organization_id in ('${ORG_A}', '${ORG_B}');
    delete from public.organizations where id in ('${ORG_A}', '${ORG_B}');
    delete from auth.users where id in ('${USER_A1}', '${USER_A2}', '${USER_B1}');

    insert into auth.users (id, email) values
      ('${USER_A1}', 'telefone-a1@invariant.test'),
      ('${USER_A2}', 'telefone-a2@invariant.test'),
      ('${USER_B1}', 'telefone-b1@invariant.test');

    insert into public.organizations (id, slug, legal_name, display_name) values
      ('${ORG_A}', 'inv-telefone-a', 'inv telefone a', 'inv telefone a'),
      ('${ORG_B}', 'inv-telefone-b', 'inv telefone b', 'inv telefone b');

    insert into public.user_organizations (user_id, organization_id, role, accepted_at) values
      ('${USER_A1}', '${ORG_A}', 'admin', now()),
      ('${USER_A2}', '${ORG_A}', 'agent', now()),
      ('${USER_B1}', '${ORG_B}', 'admin', now());

    insert into public.user_phones
      (organization_id, user_id, phone_e164, status, proof_method, verified_at, approved_at)
    values
      ('${ORG_A}', '${USER_A1}', '+5511987650001', 'active', 'whatsapp_code', now(), now()),
      ('${ORG_A}', '${USER_A2}', '+5511987650002', 'pending', 'whatsapp_code', null, null),
      ('${ORG_B}', '${USER_B1}', '+5511987650003', 'active', 'whatsapp_code', now(), now());
  `);
}

function erroDe(fn: () => unknown): string {
  try {
    fn();
  } catch (e) {
    const err = e as { stderr?: Buffer | string; message?: string };
    return String(err.stderr ?? "") + String(err.message ?? "");
  }
  throw new Error("a escrita passou — a trava/ACL não existe neste banco");
}

describe("vínculo telefone↔usuário · RLS", () => {
  it("cada pessoa lê só o próprio vínculo; o colega e a outra org leem zero", () => {
    semear();

    expect(countAs(USER_A1, `select count(*) from public.user_phones where organization_id = '${ORG_A}'`)).toBe(1);
    expect(countAs(USER_A2, `select count(*) from public.user_phones where organization_id = '${ORG_A}'`)).toBe(1);
    // A1 não enxerga a linha pendente de A2, nem a linha da org B.
    expect(
      countAs(USER_A1, `select count(*) from public.user_phones where phone_e164 = '+5511987650002'`),
    ).toBe(0);
    expect(
      countAs(USER_A1, `select count(*) from public.user_phones where organization_id = '${ORG_B}'`),
    ).toBe(0);
  });

  it("authenticated NÃO escreve: insert, update e delete são recusados", () => {
    semear();

    expect(
      erroDe(() =>
        sql(`
          set role authenticated;
          select set_config('request.jwt.claims', '{"sub":"${USER_A1}"}', false);
          insert into public.user_phones
            (organization_id, user_id, phone_e164, status, proof_method)
          values
            ('${ORG_A}', '${USER_A1}', '+5511987650009', 'active', 'whatsapp_code');
        `),
      ),
    ).toMatch(/permission denied|row-level security/i);

    expect(
      erroDe(() =>
        sql(`
          set role authenticated;
          select set_config('request.jwt.claims', '{"sub":"${USER_A1}"}', false);
          update public.user_phones set status = 'active' where user_id = '${USER_A1}';
        `),
      ),
    ).toMatch(/permission denied|row-level security/i);

    expect(
      erroDe(() =>
        sql(`
          set role authenticated;
          select set_config('request.jwt.claims', '{"sub":"${USER_A1}"}', false);
          delete from public.user_phones where user_id = '${USER_A1}';
        `),
      ),
    ).toMatch(/permission denied|row-level security/i);
  });

  it("a proposta do código é invisível até para o dono do vínculo", () => {
    sql(`
      insert into public.user_phone_challenges
        (organization_id, user_id, public_id, code_hash, code_salt, status, expires_at)
      values
        ('${ORG_A}', '${USER_A1}', 'AB12', 'hash', 'salt', 'pending', now() + interval '5 minutes');
    `);

    expect(
      erroDe(() =>
        sql(`
          set role authenticated;
          select set_config('request.jwt.claims', '{"sub":"${USER_A1}"}', false);
          select count(*) from public.user_phone_challenges;
        `),
      ),
    ).toMatch(/permission denied/i);
  });

  it("o mesmo número não pertence a duas pessoas na mesma organização", () => {
    semear();

    const erro = erroDe(() =>
      sql(`
        insert into public.user_phones
          (organization_id, user_id, phone_e164, status, proof_method, verified_at, approved_at)
        values
          ('${ORG_A}', '${USER_A2}', '+5511987650001', 'active', 'whatsapp_code', now(), now());
      `),
    );
    expect(erro).toContain("user_phones_numero_unico_por_org");
  });

  it("duas entregas concorrentes não criam dois pending do mesmo número", () => {
    semear();

    // A2 já tem pending em +…0002; A1 tenta o MESMO número. O índice não pode
    // cobrir só `active`, senão dois webhooks simultâneos passam.
    const erro = erroDe(() =>
      sql(`
        insert into public.user_phones
          (organization_id, user_id, phone_e164, status, proof_method)
        values
          ('${ORG_A}', '${USER_A1}', '+5511987650002', 'pending', 'whatsapp_code');
      `),
    );
    expect(erro).toContain("user_phones_numero_unico_por_org");
  });

  it("o CHECK recusa active sem aprovação e pending já 'verificado'", () => {
    semear();

    const semAprovacao = erroDe(() =>
      sql(`
        insert into public.user_phones
          (organization_id, user_id, phone_e164, status, proof_method, verified_at)
        values
          ('${ORG_A}', '${USER_A1}', '+5511987650007', 'active', 'whatsapp_code', now());
      `),
    );
    expect(semAprovacao).toContain("user_phones_status_coerente");

    const pendingVerificado = erroDe(() =>
      sql(`
        insert into public.user_phones
          (organization_id, user_id, phone_e164, status, proof_method, verified_at)
        values
          ('${ORG_A}', '${USER_A1}', '+5511987650008', 'pending', 'whatsapp_code', now());
      `),
    );
    expect(pendingVerificado).toContain("user_phones_status_coerente");
  });

  it("um usuário tem no máximo um vínculo pending por organização", () => {
    semear();

    const erro = erroDe(() =>
      sql(`
        insert into public.user_phones
          (organization_id, user_id, phone_e164, status, proof_method)
        values
          ('${ORG_A}', '${USER_A2}', '+5511987650004', 'pending', 'whatsapp_code');
      `),
    );
    expect(erro).toContain("user_phones_um_pendente_por_usuario");
  });
});
