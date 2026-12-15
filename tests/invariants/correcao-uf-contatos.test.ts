/**
 * A CORREÇÃO DE UF DO CONTATO NO BANCO (0384).
 *
 * Prova o que o planejador puro não consegue: a RPC atômica escreve SÓ `uf`,
 * repete no WHERE a barreira de NF-e (autorizada/cancelada/em_emissao nas três
 * origens), respeita CAS, organização e LGPD, e a reversão não desfaz cadastro
 * que mudou depois. A mutação que remove a condição de nota do WHERE faz o
 * caso de NF-e reprovar (o contato voltaria a ser atualizado).
 */
import { beforeAll, describe, expect, it } from "vitest";

import { lastLine, sql } from "./gov-helpers";

const ORG_A = "a0384000-0000-4000-8000-000000000001";
const ORG_B = "b0384000-0000-4000-8000-000000000002";
const USER_A = "a0384000-1111-4000-8000-000000000001";
const USER_B = "b0384000-1111-4000-8000-000000000002";

const C_OK = "a0384000-2222-4000-8000-000000000001";
const C_NOTA_PED = "a0384000-2222-4000-8000-000000000002";
const C_NOTA_IO = "a0384000-2222-4000-8000-000000000003";
const C_NOTA_AVULSA = "a0384000-2222-4000-8000-000000000004";
const C_ANON = "a0384000-2222-4000-8000-000000000005";
const C_CAS = "a0384000-2222-4000-8000-000000000006";
const C_CAS2 = "a0384000-2222-4000-8000-00000000000c";
const C_CAS_ERR = "a0384000-2222-4000-8000-00000000000d";
const C_REV = "a0384000-2222-4000-8000-000000000007";
const C_REV_MUDOU = "a0384000-2222-4000-8000-000000000008";
const C_LEGADO = "a0384000-2222-4000-8000-000000000009";
const C_LEGADO_NOTA = "a0384000-2222-4000-8000-00000000000a";
const C_B = "b0384000-2222-4000-8000-00000000000b";

const PED_NOTA_PED = "a0384000-3333-4000-8000-000000000001";
const PED_NOTA_IO = "a0384000-3333-4000-8000-000000000002";
const PED_B = "b0384000-3333-4000-8000-000000000003";

const INV_PED = "a0384000-4444-4000-8000-000000000001";
const INV_IO = "a0384000-4444-4000-8000-000000000002";
const INV_AVULSA = "a0384000-4444-4000-8000-000000000003";
const INV_LEGADO = "a0384000-4444-4000-8000-000000000004";

const AUDIT_LEGADO = "a0384000-5555-4000-8000-000000000001";
const AUDIT_LEGADO_NOTA = "a0384000-5555-4000-8000-000000000002";

function jsonOut(script: string): Record<string, unknown> {
  const linha = lastLine(sql(script));
  return JSON.parse(linha) as Record<string, unknown>;
}

function aplicar(
  org: string,
  itens: { contact_id: string; de: string | null; para: string; regra: string; prova?: unknown }[],
  ator = USER_A,
): Record<string, unknown> {
  const itensJson = JSON.stringify(itens).replace(/'/g, "''");
  return jsonOut(`
    select public.fn_contact_uf_aplicar_lote(
      '${org}'::uuid, '${ator}'::uuid, 'hash-invariant', '{"total":1}'::jsonb,
      '${itensJson}'::jsonb
    )::text;
  `);
}

function ufDe(id: string): string {
  return sql(`select coalesce(uf, '') from public.contacts where id = '${id}'::uuid;`);
}

beforeAll(() => {
  sql(`
    insert into auth.users (id, email) values
      ('${USER_A}', 'uf-inv-a@invariant.test'),
      ('${USER_B}', 'uf-inv-b@invariant.test')
    on conflict (id) do nothing;

    insert into public.organizations (id, slug, legal_name, display_name) values
      ('${ORG_A}', 'uf-inv-a', 'UF Inv A', 'UF Inv A'),
      ('${ORG_B}', 'uf-inv-b', 'UF Inv B', 'UF Inv B')
    on conflict (id) do nothing;

    insert into public.user_organizations (user_id, organization_id, role, accepted_at) values
      ('${USER_A}', '${ORG_A}', 'manager', now()),
      ('${USER_B}', '${ORG_B}', 'manager', now())
    on conflict do nothing;

    insert into public.contacts
      (id, organization_id, name, cidade, uf, cep, logradouro, numero_end, bairro, is_anonymized, anonymized_at)
    values
      ('${C_OK}', '${ORG_A}', 'Contato Ok', 'Irati', 'SC', '89460-000', 'Rua X', '10', 'Centro', false, null),
      ('${C_NOTA_PED}', '${ORG_A}', 'Nota Pedido', 'Irati', 'SC', null, null, null, null, false, null),
      ('${C_NOTA_IO}', '${ORG_A}', 'Nota InvoiceOrders', 'Irati', 'SC', null, null, null, null, false, null),
      ('${C_NOTA_AVULSA}', '${ORG_A}', 'Nota Avulsa', 'Irati', 'SC', null, null, null, null, false, null),
      ('${C_ANON}', '${ORG_A}', 'Anonimizado', 'Irati', 'SC', null, null, null, null, true, now()),
      ('${C_CAS}', '${ORG_A}', 'Caso CAS', 'Irati', 'SC', null, null, null, null, false, null),
      ('${C_CAS2}', '${ORG_A}', 'Caso CAS 2', 'Irati', 'SC', null, null, null, null, false, null),
      ('${C_CAS_ERR}', '${ORG_A}', 'Caso CAS erro', 'Irati', 'SC', null, null, null, null, false, null),
      ('${C_REV}', '${ORG_A}', 'Reverter', 'Irati', 'SC', null, null, null, null, false, null),
      ('${C_REV_MUDOU}', '${ORG_A}', 'Reverter mudou', 'Irati', 'SC', null, null, null, null, false, null),
      ('${C_LEGADO}', '${ORG_A}', 'Legado antigo', 'Irati', 'PR', null, null, null, null, false, null),
      ('${C_LEGADO_NOTA}', '${ORG_A}', 'Legado com nota', 'Irati', 'PR', null, null, null, null, false, null),
      ('${C_B}', '${ORG_B}', 'Outra org', 'Irati', 'SC', null, null, null, null, false, null)
    on conflict (id) do nothing;

    insert into public.commercial_orders (id, organization_id, numero, contact_id, cliente_nome) values
      ('${PED_NOTA_PED}', '${ORG_A}', 384001, '${C_NOTA_PED}'::uuid, 'Nota Pedido'),
      ('${PED_NOTA_IO}', '${ORG_A}', 384002, '${C_NOTA_IO}'::uuid, 'Nota InvoiceOrders'),
      ('${PED_B}', '${ORG_B}', 384003, '${C_B}'::uuid, 'Outra org')
    on conflict (id) do nothing;

    insert into public.invoices (id, organization_id, order_id, serie, status, total_cents, extras_fiscais) values
      ('${INV_PED}', '${ORG_A}', '${PED_NOTA_PED}'::uuid, '1', 'autorizada', 1000, '{}'::jsonb),
      ('${INV_IO}', '${ORG_A}', null, '1', 'em_emissao', 1000, '{}'::jsonb),
      ('${INV_AVULSA}', '${ORG_A}', null, '1', 'cancelada', 1000, '{"avulsa":{"contact_id":"${C_NOTA_AVULSA}"}}'::jsonb),
      ('${INV_LEGADO}', '${ORG_A}', null, '1', 'autorizada', 1000, '{"avulsa":{"contact_id":"${C_LEGADO_NOTA}"}}'::jsonb)
    on conflict (id) do nothing;

    insert into public.invoice_orders (invoice_id, order_id, organization_id) values
      ('${INV_IO}', '${PED_NOTA_IO}', '${ORG_A}')
    on conflict do nothing;

    insert into public.api_audit_log
      (id, organization_id, actor_user_id, action, resource_type, resource_id, metadata)
    values
      ('${AUDIT_LEGADO}', '${ORG_A}', '${USER_A}'::uuid, 'sentinel.correction_applied', 'contacts', '${C_LEGADO}'::uuid,
       '{"origem":"fiscal.uf_divergente_do_ibge","campo":"uf","antes":"SC","depois":"PR"}'::jsonb),
      ('${AUDIT_LEGADO_NOTA}', '${ORG_A}', '${USER_A}'::uuid, 'sentinel.correction_applied', 'contacts', '${C_LEGADO_NOTA}'::uuid,
       '{"origem":"fiscal.uf_divergente_do_ibge","campo":"uf","antes":"SC","depois":"PR"}'::jsonb)
    on conflict (id) do nothing;
  `);
});

describe("0384 — correção de UF: lote, barreira, CAS, reversão e RLS", () => {
  it("aplica no lote e muda SÓ uf; grava de/para, regra e prova", () => {
    const r = aplicar(ORG_A, [
      {
        contact_id: C_OK,
        de: "SC",
        para: "PR",
        regra: "nome_unico_ibge",
        prova: { fonte: "ibge" },
      },
      {
        contact_id: C_CAS,
        de: "SC",
        para: "PR",
        regra: "nome_unico_ibge",
        prova: { fonte: "ibge" },
      },
    ]);
    expect(r.aplicados).toBe(2);
    expect(r.pulados).toEqual([]);
    expect(sql(`select uf from public.contacts where id='${C_OK}'::uuid;`)).toBe("PR");
    expect(
      sql(
        `select cidade || '|' || cep || '|' || logradouro || '|' || numero_end || '|' || bairro from public.contacts where id='${C_OK}'::uuid;`,
      ),
    ).toBe("Irati|89460-000|Rua X|10|Centro");
    expect(
      sql(
        `select de || '|' || para || '|' || regra || '|' || (prova->>'fonte') || '|' || estado from public.contact_uf_decisions where contact_id='${C_OK}'::uuid;`,
      ),
    ).toBe("SC|PR|nome_unico_ibge|ibge|aplicada");
    expect(
      sql(
        `select aplicados || '|' || pulados from public.contact_uf_correction_batches where id='${r.lote_id}'::uuid;`,
      ),
    ).toBe("2|0");
  });

  it("barra NF-e viva/emitida nas três origens, LGPD e contato de outra org", () => {
    const r = aplicar(ORG_A, [
      { contact_id: C_NOTA_PED, de: "SC", para: "PR", regra: "nome_unico_ibge" },
      { contact_id: C_NOTA_IO, de: "SC", para: "PR", regra: "nome_unico_ibge" },
      { contact_id: C_NOTA_AVULSA, de: "SC", para: "PR", regra: "nome_unico_ibge" },
      { contact_id: C_ANON, de: "SC", para: "PR", regra: "nome_unico_ibge" },
      { contact_id: C_B, de: "SC", para: "PR", regra: "nome_unico_ibge" },
    ]);
    expect(r.aplicados).toBe(0);
    const pulados = r.pulados as { contact_id: string; motivo: string }[];
    expect(pulados.find((p) => p.contact_id === C_NOTA_PED)?.motivo).toBe("nota_emitida");
    expect(pulados.find((p) => p.contact_id === C_NOTA_IO)?.motivo).toBe("nota_emitida");
    expect(pulados.find((p) => p.contact_id === C_NOTA_AVULSA)?.motivo).toBe("nota_emitida");
    expect(pulados.find((p) => p.contact_id === C_ANON)?.motivo).toBe("fora");
    expect(pulados.find((p) => p.contact_id === C_B)?.motivo).toBe("nao_encontrado");
    for (const id of [C_NOTA_PED, C_NOTA_IO, C_NOTA_AVULSA, C_ANON, C_B]) {
      expect(ufDe(id)).toBe("SC");
    }
  });

  it("CAS: se a UF atual não é o de, não escreve e diz cadastro_mudou", () => {
    const r = aplicar(ORG_A, [
      { contact_id: C_CAS_ERR, de: "PR", para: "RS", regra: "nome_unico_ibge" },
    ]);
    expect(r.aplicados).toBe(0);
    expect((r.pulados as { motivo: string }[])[0]?.motivo).toBe("cadastro_mudou");
    expect(ufDe(C_CAS_ERR)).toBe("SC");
  });

  it("reversão por contato exige uf = para; cadastro alterado no meio não volta", () => {
    const decOk = sql(
      `select id from public.contact_uf_decisions where contact_id='${C_OK}'::uuid and estado='aplicada';`,
    );
    const r = jsonOut(`
      select public.fn_contact_uf_reverter('${ORG_A}'::uuid, '${decOk}'::uuid, '${USER_A}'::uuid)::text;
    `);
    expect(r.revertido).toBe(true);
    expect(ufDe(C_OK)).toBe("SC");
    expect(sql(`select estado from public.contact_uf_decisions where id='${decOk}'::uuid;`)).toBe(
      "revertida",
    );
    const denovo = jsonOut(`
      select public.fn_contact_uf_reverter('${ORG_A}'::uuid, '${decOk}'::uuid, '${USER_A}'::uuid)::text;
    `);
    expect(denovo.revertido).toBe(false);
    expect(denovo.motivo).toBe("nao_aplicada");

    const aplicado = aplicar(ORG_A, [
      { contact_id: C_CAS2, de: "SC", para: "RS", regra: "nome_unico_ibge" },
    ]);
    expect(aplicado.aplicados).toBe(1);
    const decCas = sql(
      `select id from public.contact_uf_decisions where contact_id='${C_CAS2}'::uuid and estado='aplicada';`,
    );
    sql(`update public.contacts set uf='BA' where id='${C_CAS2}'::uuid;`);
    const mudou = jsonOut(`
      select public.fn_contact_uf_reverter('${ORG_A}'::uuid, '${decCas}'::uuid, '${USER_A}'::uuid)::text;
    `);
    expect(mudou.revertido).toBe(false);
    expect(mudou.motivo).toBe("cadastro_mudou");
    expect(ufDe(C_CAS2)).toBe("BA");
    expect(sql(`select estado from public.contact_uf_decisions where id='${decCas}'::uuid;`)).toBe(
      "aplicada",
    );
  });

  it("reversão por lote volta o que ainda está igual e lista o que mudou", () => {
    const lote = aplicar(ORG_A, [
      { contact_id: C_REV, de: "SC", para: "PR", regra: "nome_unico_ibge" },
      { contact_id: C_REV_MUDOU, de: "SC", para: "PR", regra: "nome_unico_ibge" },
    ]);
    expect(lote.aplicados).toBe(2);
    sql(`update public.contacts set uf='RS' where id='${C_REV_MUDOU}'::uuid;`);
    const r = jsonOut(`
      select public.fn_contact_uf_reverter_lote('${ORG_A}'::uuid, '${lote.lote_id}'::uuid, '${USER_A}'::uuid)::text;
    `);
    expect(r.revertidos).toBe(1);
    expect((r.pulados as { contact_id: string; motivo: string }[]).length).toBe(1);
    expect((r.pulados as { contact_id: string }[])[0]?.contact_id).toBe(C_REV_MUDOU);
    expect(ufDe(C_REV)).toBe("SC");
    expect(ufDe(C_REV_MUDOU)).toBe("RS");
  });

  it("reversão antiga lê api_audit_log, exige uf = depois e recusa contato com nota", () => {
    const r = jsonOut(`
      select public.fn_contact_uf_reverter_legado('${ORG_A}'::uuid, '${AUDIT_LEGADO}'::uuid, '${USER_A}'::uuid)::text;
    `);
    expect(r.revertido).toBe(true);
    expect(ufDe(C_LEGADO)).toBe("SC");

    const bloqueado = jsonOut(`
      select public.fn_contact_uf_reverter_legado('${ORG_A}'::uuid, '${AUDIT_LEGADO_NOTA}'::uuid, '${USER_A}'::uuid)::text;
    `);
    expect(bloqueado.revertido).toBe(false);
    expect(bloqueado.motivo).toBe("nota_emitida");
    expect(ufDe(C_LEGADO_NOTA)).toBe("PR");
  });

  it("RLS: membro lê só a própria org, authenticated não escreve, funções só service_role", () => {
    const outB = sql(`
      select public.fn_contact_uf_aplicar_lote(
        '${ORG_B}'::uuid, '${USER_B}'::uuid, 'hash-b', '{}'::jsonb,
        '[{"contact_id":"${C_B}","de":"SC","para":"PR","regra":"nome_unico_ibge"}]'::jsonb
      )::text;
    `);
    expect(JSON.parse(lastLine(outB)).aplicados).toBe(1);

    const contagem = (
      user: string,
      org: string,
      tabela: "contact_uf_decisions" | "contact_uf_correction_batches",
    ) =>
      Number(
        lastLine(
          sql(`
            set role authenticated;
            select set_config('request.jwt.claims', '{"sub":"${user}"}', false);
            select count(*) from public.${tabela} where organization_id='${org}'::uuid;
          `),
        ),
      );
    for (const tabela of ["contact_uf_decisions", "contact_uf_correction_batches"] as const) {
      expect(contagem(USER_A, ORG_A, tabela)).toBeGreaterThan(0);
      expect(contagem(USER_A, ORG_B, tabela)).toBe(0);
    }

    const negado = (insert: string) => {
      try {
        sql(`
          set role authenticated;
          select set_config('request.jwt.claims', '{"sub":"${USER_A}"}', false);
          ${insert}
        `);
        return false;
      } catch {
        return true;
      }
    };
    expect(
      negado(`
        insert into public.contact_uf_decisions (organization_id, contact_id, tipo, uf_confirmada, estado)
        values ('${ORG_A}'::uuid, '${C_OK}'::uuid, 'confirmacao', 'SC', 'confirmada');
      `),
    ).toBe(true);
    expect(
      negado(`
        insert into public.contact_uf_correction_batches (organization_id, plano_hash)
        values ('${ORG_A}'::uuid, 'hash-forbidden');
      `),
    ).toBe(true);

    expect(
      sql(
        `select has_function_privilege('authenticated', 'public.fn_contact_uf_aplicar_lote(uuid,uuid,text,jsonb,jsonb)', 'EXECUTE');`,
      ),
    ).toBe("f");
    expect(
      sql(
        `select has_function_privilege('anon', 'public.fn_contact_uf_reverter(uuid,uuid,uuid)', 'EXECUTE');`,
      ),
    ).toBe("f");
    expect(
      sql(
        `select has_function_privilege('service_role', 'public.fn_contact_uf_reverter_legado(uuid,uuid,uuid)', 'EXECUTE');`,
      ),
    ).toBe("t");
  });
});
