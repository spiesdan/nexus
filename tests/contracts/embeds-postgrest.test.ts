/**
 * CONTRATO DOS EMBEDS DO MCP CONTRA O POSTGREST DE VERDADE.
 *
 * O erro de embed ambíguo do #1223 (`PGRST201`, "more than one relationship
 * was found") não aparece em mock de banco: o mock não tem duas FKs para a
 * mesma tabela. Ele só aparece quando o PostgREST resolve o `select` contra o
 * schema real. Em produção, a tool responde "erro interno" no WhatsApp do dono.
 *
 * Este arquivo é o gate que faltava: ele lê o `select` do PRÓPRIO código que
 * roda em produção e o executa contra o PostgREST local do CI. Se alguém
 * remover o hint de um caso com duas pontes, o teste executa o select sem o
 * hint e o PostgREST devolve PGRST201 — vermelho com a causa no nome.
 *
 * Por que ler o fonte em vez de copiar a string aqui: uma cópia passa a
 * descrever um produto que não existe no primeiro dia em que a query muda. A
 * extração falha alto (mensagem dizendo o arquivo e o trecho) quando o formato
 * muda, em vez de medir uma cópia velha em silêncio.
 *
 * Roda no job `e2e` do CI, depois do `pnpm e2e:env` (PostgREST local de pé).
 * Local: `pnpm e2e:env` com o Supabase local rodando e `pnpm test:contracts`.
 */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

interface Caso {
  nome: string;
  tabela: string;
  select: () => string;
}

function ler(relativo: string): string {
  return readFileSync(path.join(process.cwd(), relativo), "utf8");
}

/**
 * Junta os literais de uma constante de texto (`"a" + "b"`). Só aceita
 * concatenação de literais: template com variável dinâmica não é contrato, é
 * query montada em runtime, e aí o seletor precisa ser extraído no ponto de uso.
 */
function constanteDeTexto(fonte: string, nome: string, arquivo: string): string {
  const bloco = new RegExp(`(?:export\\s+)?const\\s+${nome}\\b[^=]*=([\\s\\S]*?);`).exec(fonte)?.[1];
  if (!bloco) throw new Error(`${arquivo}: constante ${nome} não encontrada`);
  const partes = [...bloco.matchAll(/"([^"]*)"/g)].map((m) => m[1]!);
  if (partes.length === 0) throw new Error(`${arquivo}: ${nome} sem literal de texto`);
  return partes.join("");
}

/** O select literal do `from(tabela)` cujo texto contém `contem`. */
function selectDe(fonte: string, tabela: string, contem: string, arquivo: string): string {
  const re = new RegExp(
    `\\.from\\("${tabela}"\\)[\\s\\S]{0,160}?\\.select\\(\\s*"([^"]+)"`,
    "g",
  );
  for (const m of fonte.matchAll(re)) {
    if (m[1]!.includes(contem)) return m[1]!;
  }
  throw new Error(
    `${arquivo}: nenhum .from("${tabela}").select(...) contendo "${contem}". ` +
      "Se a query mudou de forma, ajuste a extração — não copie a string.",
  );
}

const FISCAL = "lib/mcp/tools/fiscal.ts";
const COMERCIO = "lib/mcp/tools/comercio.ts";
const NOTAS = "app/app/notas/page.tsx";

const CASOS: Caso[] = [
  {
    // O caso do #1223. `invoices` alcança `commercial_orders` por duas pontes
    // (`invoices.order_id` e a junção `invoice_orders`): sem o hint da FK
    // direta, o PostgREST devolve PGRST201 e os três modos da tool caem.
    nome: "crm_invoices: invoices → commercial_orders (FK direta com hint)",
    tabela: "invoices",
    select: () => constanteDeTexto(ler(FISCAL), "COLUNAS", FISCAL),
  },
  {
    nome: "consultar_carga: shipment_orders → shipments",
    tabela: "shipment_orders",
    select: () => selectDe(ler(COMERCIO), "shipment_orders", "shipments", COMERCIO),
  },
  {
    nome: "consultar_pedidos: orders → contacts",
    tabela: "orders",
    select: () => selectDe(ler(COMERCIO), "orders", "contacts(", COMERCIO),
  },
  {
    nome: "notas: fiscal_events → invoices",
    tabela: "fiscal_events",
    select: () => selectDe(ler(NOTAS), "fiscal_events", "invoices(", NOTAS),
  },
];

function carregarEnvE2E(): void {
  if (process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY) return;
  const arquivo = path.join(process.cwd(), ".env.e2e");
  if (!existsSync(arquivo)) {
    throw new Error("Falta o .env.e2e — rode `pnpm e2e:env` com o Supabase local de pé.");
  }
  for (const linha of readFileSync(arquivo, "utf8").split("\n")) {
    const m = /^([A-Z0-9_]+)=(.*)$/.exec(linha.trim());
    if (m?.[1] && process.env[m[1]] === undefined) process.env[m[1]] = m[2];
  }
}

function credenciais(): { url: string; chave: string } {
  carregarEnvE2E();
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const chave = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !chave) {
    throw new Error("NEXT_PUBLIC_SUPABASE_URL e SUPABASE_SERVICE_ROLE_KEY são obrigatórios.");
  }
  // O contrato é do schema LOCAL. Rodar contra a nuvem mediria outro banco e,
  // pior, escreveria (ou leria) dado de produção com service role.
  const host = new URL(url).hostname;
  if (host !== "127.0.0.1" && host !== "localhost") {
    throw new Error(`O contrato dos embeds só roda no Supabase local; veio ${host}.`);
  }
  return { url, chave };
}

async function consultar(tabela: string, select: string): Promise<{ status: number; corpo: string }> {
  const { url, chave } = credenciais();
  const alvo = `${url}/rest/v1/${tabela}?select=${encodeURIComponent(select)}&limit=1`;
  const r = await fetch(alvo, {
    headers: { apikey: chave, Authorization: `Bearer ${chave}`, Accept: "application/json" },
  });
  return { status: r.status, corpo: await r.text() };
}

describe("embeds do MCP contra o PostgREST do CI", () => {
  it.each(CASOS)("$nome resolve no schema real", async (caso) => {
    const select = caso.select();
    const { status, corpo } = await consultar(caso.tabela, select);

    expect(
      status,
      `PostgREST recusou o embed de ${caso.tabela}: ${corpo}\nselect: ${select}`,
    ).toBe(200);
  });

  it("o caso do #1223 é sensível ao hint: sem ele, PGRST201", async () => {
    const comHint = CASOS[0]!.select();
    const semHint = comHint.replace(/commercial_orders![a-z0-9_]+\(/i, "commercial_orders(");
    expect(semHint, "o select do crm_invoices deixou de usar hint de FK").not.toBe(comHint);

    const { status, corpo } = await consultar("invoices", semHint);
    // Se este caso passar a devolver 200, o schema perdeu a segunda ponte e o
    // hint virou decoração: revise o caso e o comentário, não apague o controle.
    //
    // 300 e não 400: o PostgREST v16 responde "Multiple Choices" (300) quando o
    // embed casa com mais de uma relação; o 400 é de versões/erros de sintaxe.
    // O invariante é o código PGRST201 no corpo — o status só precisa ser de
    // recusa, nunca 200.
    expect(status, `sem o hint, o embed deveria ser ambíguo: ${corpo}`).toBeOneOf([300, 400]);
    expect(corpo, "o erro tem de ser o de relação ambígua (PGRST201)").toContain("PGRST201");
  });
});
