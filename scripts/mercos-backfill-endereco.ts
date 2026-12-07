/**
 * BACKFILL DO ENDEREÇO LEGADO DO MERCOS — dry-run por padrão.
 *
 * 485 contatos criados em 06/09/2026 têm o endereço em
 * `source_metadata.mercos` e as colunas vazias. Este script LÊ a produção,
 * conta o que preencheria e gera o SQL transacional + a lista de ids para o
 * backup. Quem aplica é o DevOps, com `psql -1`, depois do `pg_dump`.
 *
 * Uso (na VPS, com as envs do app):
 *   pnpm exec tsx scripts/mercos-backfill-endereco.ts --org <uuid>
 *   pnpm exec tsx scripts/mercos-backfill-endereco.ts --org <uuid> --saida /tmp
 *
 * Saída:
 *   <saida>/mercos-backfill-<org>.sql   — transação única, idempotente
 *   <saida>/mercos-backfill-<org>-ids.txt — ids para o pg_dump
 *
 * O SQL nunca sobrescreve coluna preenchida: cada campo só é trocado quando
 * está NULL/vazio. Rodar duas vezes não muda nada depois da primeira.
 */
import { writeFileSync } from "node:fs";
import { join } from "node:path";

import { createClient } from "@supabase/supabase-js";

import { completarComEnderecoLegado } from "../lib/contacts/endereco-legado-mercos";

const URL_SUPABASE = process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL || "";
const CHAVE = process.env.SUPABASE_SERVICE_ROLE_KEY || "";

function argumento(nome: string): string | null {
  const i = process.argv.indexOf(nome);
  return i >= 0 ? (process.argv[i + 1] ?? null) : null;
}

function sqlTexto(valor: string | null | undefined): string {
  if (valor == null || valor === "") return "null";
  return `'${valor.replace(/'/g, "''")}'`;
}

async function main() {
  const org = argumento("--org");
  const saida = argumento("--saida") ?? "/tmp";
  if (!org) {
    console.error("Informe --org <uuid>.");
    process.exit(2);
  }
  if (!URL_SUPABASE || !CHAVE) {
    console.error("Faltam NEXT_PUBLIC_SUPABASE_URL e SUPABASE_SERVICE_ROLE_KEY.");
    process.exit(2);
  }

  const admin = createClient(URL_SUPABASE, CHAVE, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  const PAGINA = 1000;
  const candidatos: Array<{
    id: string;
    antes: Record<string, string | null>;
    depois: Record<string, string | null>;
  }> = [];
  const porCampo: Record<string, number> = {
    logradouro: 0,
    numero_end: 0,
    bairro: 0,
    cidade: 0,
    uf: 0,
    cep: 0,
  };
  let lidos = 0;

  for (let inicio = 0; ; inicio += PAGINA) {
    const { data, error } = await admin
      .from("contacts")
      .select("id, logradouro, numero_end, bairro, cidade, uf, cep, source_metadata")
      .eq("organization_id", org)
      .or("logradouro.is.null,logradouro.eq.")
      .order("id")
      .range(inicio, inicio + PAGINA - 1);
    if (error) throw new Error(`Leitura dos contatos falhou: ${error.message}`);
    const linhas = (data ?? []) as Array<Record<string, unknown>>;
    if (linhas.length === 0) break;
    lidos += linhas.length;

    for (const bruto of linhas) {
      const antes = {
        logradouro: (bruto.logradouro as string | null) ?? null,
        numero_end: (bruto.numero_end as string | null) ?? null,
        bairro: (bruto.bairro as string | null) ?? null,
        cidade: (bruto.cidade as string | null) ?? null,
        uf: (bruto.uf as string | null) ?? null,
        cep: (bruto.cep as string | null) ?? null,
      };
      // Lista vazia/só espaço também entra; o fallback decide se tem rua.
      const completo = completarComEnderecoLegado({
        id: String(bruto.id),
        ...antes,
        source_metadata: bruto.source_metadata,
      });
      const depois = {
        logradouro: completo.logradouro ?? null,
        numero_end: completo.numero_end ?? null,
        bairro: completo.bairro ?? null,
        cidade: completo.cidade ?? null,
        uf: completo.uf ?? null,
        cep: completo.cep ?? null,
      };
      if (!depois.logradouro) continue;
      for (const campo of Object.keys(porCampo)) {
        const a = (antes[campo] ?? "").trim();
        const d = (depois[campo] ?? "").trim();
        if (!a && d) porCampo[campo] += 1;
      }
      candidatos.push({ id: String(bruto.id), antes, depois });
    }

    if (linhas.length < PAGINA) break;
  }

  const ids = candidatos.map((c) => c.id);
  const caminhoIds = join(saida, `mercos-backfill-${org}-ids.txt`);
  writeFileSync(caminhoIds, ids.join("\n") + "\n", "utf8");

  const valores = candidatos
    .map(
      (c) =>
        `(${sqlTexto(c.id)}, ${sqlTexto(c.depois.logradouro)}, ${sqlTexto(c.depois.numero_end)}, ` +
        `${sqlTexto(c.depois.bairro)}, ${sqlTexto(c.depois.cidade)}, ${sqlTexto(c.depois.uf)}, ${sqlTexto(c.depois.cep)})`,
    )
    .join(",\n  ");
  const sql = `-- Backfill do endereço legado do Mercos (org ${org})
-- ${candidatos.length} contatos; só preenche coluna vazia.
begin;
update public.contacts as c set
  logradouro = case when c.logradouro is null or btrim(c.logradouro) = '' then v.logradouro else c.logradouro end,
  numero_end = case when c.numero_end is null or btrim(c.numero_end) = '' then v.numero_end else c.numero_end end,
  bairro     = case when c.bairro is null or btrim(c.bairro) = '' then v.bairro else c.bairro end,
  cidade     = case when c.cidade is null or btrim(c.cidade) = '' then v.cidade else c.cidade end,
  uf         = case when c.uf is null or btrim(c.uf) = '' then v.uf else c.uf end,
  cep        = case when c.cep is null or btrim(c.cep) = '' then v.cep else c.cep end
from (values
  ${valores}
) as v(id, logradouro, numero_end, bairro, cidade, uf, cep)
where c.id = v.id and c.organization_id = '${org}';
commit;
`;
  const caminhoSql = join(saida, `mercos-backfill-${org}.sql`);
  writeFileSync(caminhoSql, sql, "utf8");

  console.log(
    JSON.stringify(
      {
        org,
        lidos,
        candidatos: candidatos.length,
        por_campo: porCampo,
        sql: caminhoSql,
        ids: caminhoIds,
        proximo_passo: `pg_dump ... contacts ... > /tmp/contacts-antes.sql; psql "$DATABASE_URL" -1 -f ${caminhoSql}`,
      },
      null,
      2,
    ),
  );
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
