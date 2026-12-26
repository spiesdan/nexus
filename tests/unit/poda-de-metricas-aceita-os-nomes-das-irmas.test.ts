/**
 * A PODA DA SÉRIE DE MÉTRICAS DE API ACEITA OS NOMES QUE O CRON MANDA.
 *
 * ## O defeito que este gate fecha (0394)
 *
 * O PostgREST resolve sobrecarga pelo NOME do argumento, nunca pela posição.
 * O cron `app/api/v1/cron/data-retention/route.ts` drena TODAS as podas pelo
 * mesmo laço `drenar`, mandando `{ p_retencao_dias: dias, p_limite:
 * TAMANHO_DO_LOTE }`. `public.fn_api_metricas_expurgar` nasceu na 0330 com
 * `(p_dias integer, p_limite integer)`: os mesmos dois `int`, na mesma ordem,
 * mas `p_dias` no lugar de `p_retencao_dias`. Para quem resolve por nome isso é
 * OUTRA função: a chamada diária não achava sobrecarga nenhuma e respondia
 * `PGRST202` — medido em produção em 2026-12-21T04:40:01Z, `[data-retention]
 * poda falhou` com `Could not find the function public.fn_api_metricas_expurgar
 * (p_limite, p_retencao_dias) in the schema cache`, a rota 5xx e a série
 * `api_request_samples` sem poda.
 *
 * É a mesma classe da 0244 (nonces de OAuth): o cron fala dois nomes e cada
 * poda do laço precisa declarar exatamente esses dois. Aqui a lista de podas é
 * DERIVADA das chamadas `drenar(db, "fn_...")` do próprio route — uma poda nova
 * no laço entra na régua sem ninguém lembrar de editar esta lista.
 *
 * Nada disso aparece em `typecheck`/`lint`: o nome do argumento do RPC é texto.
 * Por isso o contrato mora aqui, em `tests/unit`, lendo os dois lados (o que o
 * cron envia e o que o schema declara). O runtime nomeado é exercitado em
 * `tests/invariants/api-metricas-retencao.test.ts` (chamada com `p_retencao_dias
 * => ..., p_limite => ...`).
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const BASELINE = readFileSync("supabase/baseline.sql", "utf8");
const CRON = readFileSync("app/api/v1/cron/data-retention/route.ts", "utf8");
const MIGRATION = readFileSync(
  "supabase/migrations/20261221120000_0394_api_metricas_expurgo_nomes.sql",
  "utf8",
);
const MANIFEST = readFileSync("supabase/migrations/MANIFEST.md", "utf8");

/** Os dois nomes que o cron manda em `db.rpc(nome, { ... })`. */
const NOMES_DO_CRON = ["p_retencao_dias", "p_limite"];

const ALVO = "fn_api_metricas_expurgar";

/** Todas as funções drenadas pelo laço `drenar` do cron, na ordem do arquivo. */
const PODAS = [...CRON.matchAll(/drenar\(db,\s*"([a-z0-9_]+)"/g)].map((m) => m[1] as string);

const RE_CRIA = (fn: string) =>
  new RegExp(
    `create\\s+(?:or\\s+replace\\s+)?function\\s+"?public"?\\s*\\.\\s*"?${fn}"?\\s*\\(`,
    "gi",
  );

const RE_DERRUBA = (fn: string) =>
  new RegExp(
    `drop\\s+function\\s+if\\s+exists\\s+"?public"?\\s*\\.\\s*"?${fn}"?\\s*\\(\\s*int(?:eger)?\\s*,\\s*int(?:eger)?\\s*\\)`,
    "gi",
  );

/**
 * Nomes dos parâmetros declarados em cada `create [or replace] function
 * public.<fn>(...)` do texto, na ordem da declaração.
 */
function nomesDeclarados(texto: string, fn: string): string[][] {
  const achados: string[][] = [];
  for (const m of texto.matchAll(RE_CRIA(fn))) {
    const abre = (m.index ?? 0) + m[0].length - 1;
    let profundidade = 0;
    let fecha = -1;
    for (let i = abre; i < texto.length; i += 1) {
      if (texto[i] === "(") profundidade += 1;
      else if (texto[i] === ")") {
        profundidade -= 1;
        if (profundidade === 0) {
          fecha = i;
          break;
        }
      }
    }
    if (fecha === -1) continue;
    achados.push(
      texto
        .slice(abre + 1, fecha)
        .split(",")
        .map((p) => p.trim().split(/\s+/)[0] ?? "")
        .filter((nome) => nome.length > 0),
    );
  }
  return achados;
}

/** A assinatura em vigor num arquivo: a última declaração da função. */
function assinaturaEmVigor(texto: string, fn: string): string[] {
  const todas = nomesDeclarados(texto, fn);
  expect(todas.length, `${fn} não é declarada em create [or replace] no arquivo`).toBeGreaterThan(0);
  return todas[todas.length - 1]!;
}

describe("a poda da série de métricas de API aceita os nomes das irmãs (0394)", () => {
  it("o laço drenar do cron lista as seis podas, incluindo fn_api_metricas_expurgar e a do SSO (0399)", () => {
    expect(new Set(PODAS)).toEqual(
      new Set([
        "fn_podar_fila_de_jobs",
        "fn_expurgar_auditoria_vencida",
        "fn_expurgar_espelho_da_agenda",
        "fn_expurgar_nonces_de_oauth",
        "fn_expedicao_sso_expurgar",
        ALVO,
      ]),
    );
  });

  it("o cron fala dois nomes, e são estes", () => {
    const citados = [...new Set(CRON.match(/\bp_[a-z_]+\b/g) ?? [])].sort();
    expect(citados).toEqual([...NOMES_DO_CRON].sort());
    expect(CRON).toMatch(/await db\.rpc\(nome, \{\s*p_retencao_dias: dias,\s*p_limite: TAMANHO_DO_LOTE,/);
  });

  it("TODAS as podas do mesmo laço declaram exatamente os dois nomes", () => {
    for (const fn of PODAS) {
      expect(assinaturaEmVigor(BASELINE, fn), `${fn} não declara os nomes que o cron envia`).toEqual(
        NOMES_DO_CRON,
      );
    }
  });

  it("a instalação NOVA e a ATUALIZAÇÃO derrubam a assinatura antiga antes de recriar (baseline)", () => {
    for (const texto of [BASELINE, MIGRATION]) {
      const derruba = [...texto.matchAll(RE_DERRUBA(ALVO))].map((m) => m.index ?? -1);
      const cria = [...texto.matchAll(RE_CRIA(ALVO))].map((m) => m.index ?? -1);
      expect(derruba.length, "não derruba a assinatura (int, int)").toBeGreaterThan(0);
      expect(cria.length, "não recria a função").toBeGreaterThan(0);
      // O dump do baseline é reaplicado inteiro pelo update.sh: o drop precisa
      // vir ANTES do primeiro create (senão o create or replace quebra com
      // "cannot change name of input parameter" na instalação existente).
      expect(Math.min(...derruba)).toBeLessThan(Math.min(...cria));
      expect(Math.min(...derruba)).toBeLessThan(Math.max(...cria));
    }
  });

  it("migration 0394, baseline e cron fecham na MESMA assinatura e nos mesmos grants", () => {
    expect(assinaturaEmVigor(MIGRATION, ALVO)).toEqual(NOMES_DO_CRON);
    expect(assinaturaEmVigor(BASELINE, ALVO)).toEqual(NOMES_DO_CRON);
    for (const texto of [MIGRATION, BASELINE]) {
      expect(texto).toMatch(
        /revoke execute on function public\.fn_api_metricas_expurgar\(integer, integer\)\s+from public, anon, authenticated;/,
      );
      expect(texto).toMatch(
        /grant execute on function public\.fn_api_metricas_expurgar\(integer, integer\)\s+to service_role;/,
      );
    }
    // A regra de retenção não mudou: piso de 7 dias no corpo e DELETE em lotes.
    expect(MIGRATION).toContain("greatest(coalesce(p_retencao_dias, 7), 7)");
    expect(MIGRATION).toContain("make_interval(days => v_dias)");
    expect(MIGRATION).toContain("limit v_limite");
    expect(MIGRATION).toMatch(/delete from public\.api_request_samples s/);
  });

  it("a 0394 está registrada no MANIFEST", () => {
    expect(MANIFEST).toMatch(
      /\| `20261221120000`\s*\|\s*`0394_api_metricas_expurgo_nomes`\s*\|/,
    );
  });
});
