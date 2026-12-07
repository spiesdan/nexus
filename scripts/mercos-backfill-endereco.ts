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
 * A geração do SQL mora em `scripts/lib/mercos-backfill-sql.ts` (testável sem
 * banco); aqui é só leitura, contagem e escrita dos arquivos.
 */
import { writeFileSync } from "node:fs";
import { join } from "node:path";

import { createClient } from "@supabase/supabase-js";

import { completarComEnderecoLegado } from "../lib/contacts/endereco-legado-mercos";
import {
  gerarSqlBackfill,
  validarOrg,
  type CandidatoDoBackfill,
} from "./lib/mercos-backfill-sql";

const URL_SUPABASE = process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL || "";
const CHAVE = process.env.SUPABASE_SERVICE_ROLE_KEY || "";

function argumento(nome: string): string | null {
  const i = process.argv.indexOf(nome);
  return i >= 0 ? (process.argv[i + 1] ?? null) : null;
}

async function main() {
  const orgBruta = argumento("--org");
  const saida = argumento("--saida") ?? "/tmp";
  if (!orgBruta) {
    console.error("Informe --org <uuid>.");
    process.exit(2);
  }
  // A org entra no WHERE e no nome do arquivo: valida ANTES de qualquer leitura.
  const org = validarOrg(orgBruta);
  if (!URL_SUPABASE || !CHAVE) {
    console.error("Faltam NEXT_PUBLIC_SUPABASE_URL e SUPABASE_SERVICE_ROLE_KEY.");
    process.exit(2);
  }

  const admin = createClient(URL_SUPABASE, CHAVE, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  const PAGINA = 1000;
  const candidatos: CandidatoDoBackfill[] = [];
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
      // Sem filtro de logradouro aqui: o critério é `btrim` em memória, porque
      // logradouro só com espaço também é vazio para o gate.
      .not("source_metadata", "is", null)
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
      // Coluna com conteúdo real vence: não sobrescreve nem entra no SQL.
      if ((antes.logradouro ?? "").trim()) continue;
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
      candidatos.push({ id: String(bruto.id), depois });
    }

    if (linhas.length < PAGINA) break;
  }

  const { sql } = gerarSqlBackfill({ org, candidatos });
  const caminhoSql = join(saida, `mercos-backfill-${org}.sql`);
  writeFileSync(caminhoSql, sql, "utf8");

  const caminhoIds = join(saida, `mercos-backfill-${org}-ids.txt`);
  writeFileSync(caminhoIds, candidatos.map((c) => c.id).join("\n") + (candidatos.length ? "\n" : ""), "utf8");

  console.log(
    JSON.stringify(
      {
        org,
        lidos,
        candidatos: candidatos.length,
        por_campo: porCampo,
        sql: caminhoSql,
        ids: caminhoIds,
        proximo_passo:
          candidatos.length === 0
            ? "nada a fazer"
            : `pg_dump ... contacts ... > /tmp/contacts-antes.sql; psql "$DATABASE_URL" -1 -f ${caminhoSql}`,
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
