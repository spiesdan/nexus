/**
 * O DOCUMENTO DO DESTINATÁRIO QUANDO O MERCOS MUDA (0370/hotfix 3.2.7).
 *
 * O trigger em `commercial_orders` roda para importação e sincronização:
 * revincula quando há cadastro com o documento novo; sem cadastro, atualiza
 * cnpj/metadado do vinculado SÓ quando não houve edição manual.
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

const ORG = "d0d1e0a2-9900-4000-8000-00000000000a";
const ORG_B = "d0d1e0a2-9900-4000-8000-00000000000b";
const ORG_C = "d0d1e0a2-9900-4000-8000-00000000000c";
const VELHO = "d0d1e0a2-9911-4000-8000-00000000000a";
const NOVO = "d0d1e0a2-9911-4000-8000-00000000000b";
const MANUAL = "d0d1e0a2-9911-4000-8000-00000000000c";
const DERIVADO = "d0d1e0a2-9911-4000-8000-00000000000d";
const ORG_D = "d0d1e0a2-9900-4000-8000-00000000000d";
const SEM_META = "d0d1e0a2-9911-4000-8000-00000000000e";

beforeAll(() => {
  sql(`
    insert into public.organizations (id, slug, legal_name, display_name) values
      ('${ORG}', 'mercdoc-a', 'Merc Doc A', 'A'),
      ('${ORG_B}', 'mercdoc-b', 'Merc Doc B', 'B'),
      ('${ORG_C}', 'mercdoc-c', 'Merc Doc C', 'C'),
      ('${ORG_D}', 'mercdoc-d', 'Merc Doc D', 'D')
      on conflict (id) do nothing;

    insert into public.contacts (id, organization_id, display_name, cnpj, source_metadata) values
      ('${VELHO}', '${ORG}'::uuid, 'Cliente Velho', '75014258000308',
       '{"mercos":{"documento":"75014258000308"}}'),
      ('${NOVO}', '${ORG}'::uuid, 'Cliente Novo', '75014258000227',
       '{"mercos":{"documento":"75014258000227"}}'),
      ('${MANUAL}', '${ORG_B}'::uuid, 'Cliente Manual', '75014258000999',
       '{"mercos":{"documento":"75014258000100"}}'),
      ('${DERIVADO}', '${ORG_C}'::uuid, 'Cliente Derivado', '75014258000308',
       '{"mercos":{"documento":"75014258000308"}}'),
      ('${SEM_META}', '${ORG_D}'::uuid, 'Cliente Sem Meta', '75014258000308', '{}')
      on conflict (id) do nothing;

    insert into public.commercial_orders
      (id, organization_id, numero, cliente_nome, cliente_documento, contact_id, status, origem)
    values
      ('d0d1e0a2-9922-4000-8000-00000000000a', '${ORG}'::uuid, 920001, 'Cliente Velho', '75014258000308', '${VELHO}'::uuid, 'aprovado', 'mercos'),
      ('d0d1e0a2-9922-4000-8000-00000000000b', '${ORG_B}'::uuid, 920002, 'Cliente Manual', '75014258000308', '${MANUAL}'::uuid, 'aprovado', 'mercos'),
      ('d0d1e0a2-9922-4000-8000-00000000000c', '${ORG_C}'::uuid, 920003, 'Cliente Derivado', '75014258000308', '${DERIVADO}'::uuid, 'aprovado', 'mercos'),
      ('d0d1e0a2-9922-4000-8000-00000000000d', '${ORG_D}'::uuid, 920004, 'Cliente Sem Meta', '75014258000308', '${SEM_META}'::uuid, 'aprovado', 'mercos')
      on conflict (id) do nothing;
  `);
});

describe("trigger 0370 — documento do contato", () => {
  it("revincula ao cadastro que tem o documento novo e não altera o antigo", () => {
    sql(`
      update public.commercial_orders
         set cliente_documento = '75014258000227'
       where id = 'd0d1e0a2-9922-4000-8000-00000000000a'::uuid;
    `);
    const vinculo = sql(`
      select contact_id from public.commercial_orders
       where id = 'd0d1e0a2-9922-4000-8000-00000000000a'::uuid;
    `);
    expect(vinculo).toBe(NOVO);

    const velho = sql(`
      select cnpj from public.contacts where id = '${VELHO}'::uuid;
    `);
    expect(velho).toBe("75014258000308");
  });

  it("sem cadastro correspondente, atualiza cnpj e metadado do derivado", () => {
    sql(`
      update public.commercial_orders
         set cliente_documento = '75014258000227'
       where id = 'd0d1e0a2-9922-4000-8000-00000000000c'::uuid;
    `);
    const linha = sql(`
      select cnpj || '|' || (source_metadata->'mercos'->>'documento')
        from public.contacts where id = '${DERIVADO}'::uuid;
    `);
    expect(linha).toBe("75014258000227|75014258000227");
  });

  it("source_metadata '{}' ganha o objeto mercos antes da chave documento", () => {
    sql(`
      update public.commercial_orders
         set cliente_documento = '75014258000227'
       where id = 'd0d1e0a2-9922-4000-8000-00000000000d'::uuid;
    `);
    const linha = sql(`
      select cnpj || '|' || (source_metadata->'mercos'->>'documento')
        from public.contacts where id = '${SEM_META}'::uuid;
    `);
    expect(linha).toBe("75014258000227|75014258000227");
  });

  it("cnpj editado à mão não é sobrescrito", () => {
    sql(`
      update public.commercial_orders
         set cliente_documento = '75014258000227'
       where id = 'd0d1e0a2-9922-4000-8000-00000000000b'::uuid;
    `);
    const linha = sql(`
      select cnpj || '|' || (source_metadata->'mercos'->>'documento')
        from public.contacts where id = '${MANUAL}'::uuid;
    `);
    expect(linha).toBe("75014258000999|75014258000100");
  });
});
