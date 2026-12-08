import { spawn } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { ultimoDocumentoJson } from "../../workers/mercos/saida-json.mjs";

/**
 * A RODADA DE 08/12/2026, REPRODUZIDA — 5.858 números na lista, todos sem
 * data (o cartão do Mercos não traz a data), e UM pedido novo (19916) que
 * ainda não está no Nexus.
 *
 * O defeito medido: 19916 virava `sem_detalhe`, o script tentava gravar essa
 * situação em `mercos_reconciliacoes` (o check não aceita), o upsert falhava e
 * a rodada dizia só `não verificado: 1 erro(s) de leitura/escrita`. O número
 * ficava escondido. O teste prova o formato real da lista e do artefato:
 *
 *  - 5.858 sem data NÃO é falha (o censo veio inteiro e a janela é um
 *    subconjunto da lista); o motivo da rodada é o pedido não confirmado;
 *  - 19916 aparece NOMEADO no motivo e em `sem_detalhe`;
 *  - nenhum POST tenta gravar `situacao: "sem_detalhe"` (o erro de hoje);
 *  - `registros_fora_da_janela` não fica negativo.
 *
 * O segundo caso é a rodada saudável: lista com data na janela e todos os
 * pedidos presentes no banco -> `completa`/`verificada`, saída 0.
 */
const ORG = "4bc721ce-157a-41b9-97ae-ba633650859c";
const AGORA = "2026-12-08T22:00:00Z";

interface CorpoDePost {
  situacao?: string;
  [chave: string]: unknown;
}

function numerosDoIn(url: URL, coluna: string): number[] {
  const valor = url.searchParams.get(coluna) ?? "";
  const dentro = /^in\.\((.*)\)$/.exec(valor);
  if (!dentro) return [];
  return (dentro[1] ?? "")
    .split(",")
    .map((n) => Number(n.trim()))
    .filter((n) => Number.isInteger(n));
}

function servidorDeMentira(opcoes: {
  pedidosPresentes: ReadonlySet<number>;
  aoGravar?: (corpo: CorpoDePost) => void;
}) {
  const posts: CorpoDePost[] = [];
  let ausentesGravados = 0;
  const servidor = createServer((req: IncomingMessage, res: ServerResponse) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    let corpo = "";
    req.on("data", (pedaco) => (corpo += pedaco.toString()));
    req.on("end", () => {
      if (req.method === "HEAD" || req.headers.prefer?.includes("count=exact")) {
        res.writeHead(200, {
          "content-type": "application/json",
          "content-range": `*/${ausentesGravados}`,
        });
        res.end(req.method === "HEAD" ? undefined : "[]");
        return;
      }
      if (req.method === "GET") {
        res.writeHead(200, { "content-type": "application/json" });
        if (url.pathname.endsWith("/commercial_orders")) {
          const numeros = new Set([
            ...numerosDoIn(url, "numero_mercos"),
            ...numerosDoIn(url, "numero"),
          ]);
          const linhas = [...numeros]
            .filter((n) => opcoes.pedidosPresentes.has(n))
            .map((n) => ({
              id: `pedido-${n}`,
              numero: 900000 + n,
              numero_mercos: n,
              cliente_nome: `Cliente ${n}`,
              cliente_documento: null,
            }));
          res.end(JSON.stringify(linhas));
          return;
        }
        res.end("[]");
        return;
      }
      if (req.method === "POST" || req.method === "PATCH") {
        const objeto = corpo ? (JSON.parse(corpo) as CorpoDePost) : {};
        posts.push(objeto);
        if (objeto.situacao === "ausente") ausentesGravados += 1;
        opcoes.aoGravar?.(objeto);
        if (objeto.situacao === "sem_detalhe") {
          res.writeHead(400, { "content-type": "application/json" });
          res.end(JSON.stringify({ message: "violates check constraint mercos_reconciliacoes_situacao_check" }));
          return;
        }
        res.writeHead(201, { "content-type": "application/json" });
        res.end("[]");
        return;
      }
      res.writeHead(404);
      res.end();
    });
  });
  return { servidor, posts };
}

async function rodar(
  lista: string,
  meta: Record<string, unknown> | null,
  extras: string[] = [],
): Promise<{ codigo: number; stdout: string; stderr: string; posts: CorpoDePost[] }> {
  if (meta) writeFileSync(`${lista}.meta.json`, JSON.stringify(meta));
  const { servidor, posts } = servidorDeMentira({
    pedidosPresentes: new Set(
      (meta?.pedidos_presentes as number[] | undefined) ?? [],
    ),
  });
  await new Promise<void>((resolve) => servidor.listen(0, "127.0.0.1", () => resolve()));
  const porta = (servidor.address() as { port: number }).port;

  const filho = spawn(
    process.execPath,
    [
      "scripts/mercos-reconciliar.mjs",
      "--lista",
      lista,
      "--org",
      ORG,
      "--run-id",
      "diaria-2026-12-08",
      "--limite",
      "6000",
      "--agora",
      AGORA,
      ...extras,
    ],
    {
      cwd: process.cwd(),
      env: {
        ...process.env,
        NEXT_PUBLIC_SUPABASE_URL: `http://127.0.0.1:${porta}`,
        SUPABASE_SERVICE_ROLE_KEY: "fake",
      },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  let stdout = "";
  let stderr = "";
  filho.stdout.on("data", (b) => (stdout += b.toString()));
  filho.stderr.on("data", (b) => (stderr += b.toString()));
  const codigo = await new Promise<number>((resolve) => filho.on("close", resolve));
  await new Promise<void>((resolve) => servidor.close(() => resolve()));
  return { codigo, stdout, stderr, posts };
}

function pasta(): string {
  return mkdtempSync(join(tmpdir(), "recon-5858-"));
}

describe("reconciliação — o caso 5.858 sem data + 1 pedido novo", () => {
  it("nomeia o 19916, não grava sem_detalhe e não inventa '0 na janela'", async () => {
    const dir = pasta();
    const lista = join(dir, "lista.jsonl");
    // Exatamente o intervalo medido: 14.059..19.916 = 5.858 números, todos sem
    // data; 19916 é o único que ainda não está no Nexus.
    const linhas = Array.from({ length: 5858 }, (_, i) => {
      const numero = 14059 + i;
      return JSON.stringify({
        numero,
        id_mercos: `id-${numero}`,
        cliente_nome: `Cliente ${numero}`,
        data_emissao: null,
        status: "Concluído",
        vendedor: null,
      });
    });
    writeFileSync(lista, linhas.join("\n") + "\n", "utf8");

    const r = await rodar(lista, {
      censo_esperado: 5858,
      de: "08/11/2026",
      ate: "09/12/2026",
      gerado_em: "2026-12-08T21:00:00Z",
      pedidos_presentes: Array.from({ length: 5857 }, (_, i) => 14059 + i),
    });
    const documento = ultimoDocumentoJson(r.stdout) as Record<string, unknown>;

    expect(r.stderr).not.toContain("faltam");
    expect(r.codigo).toBe(1); // incompleta: um pedido sem detalhe
    expect(documento.numeros_na_lista).toBe(5858);
    expect(documento.registros_sem_data).toBe(5858);
    expect(documento.censo_acima_do_limite).toBe(false);
    expect(documento.registros_fora_da_janela).toBe(0);
    expect(documento.erros_importacao).toBe(0);
    expect(documento.sem_detalhe).toContain(19916);
    expect(documento.status).toBe("incompleta");
    expect(documento.verificado).toBe(false);
    expect(String(documento.declaracao)).toContain("19916");

    // O erro de hoje: gravar `sem_detalhe`, que o check não aceita.
    expect(r.posts.some((p) => p.situacao === "sem_detalhe")).toBe(false);
  }, 30_000);

  it("a passada de pendências devolve só o 19916, sem gravar nada", async () => {
    const dir = pasta();
    const lista = join(dir, "lista.jsonl");
    const linhas = Array.from({ length: 5858 }, (_, i) => {
      const numero = 14059 + i;
      return JSON.stringify({ numero, id_mercos: `id-${numero}`, cliente_nome: null, data_emissao: null });
    });
    writeFileSync(lista, linhas.join("\n") + "\n", "utf8");

    const r = await rodar(
      lista,
      {
        censo_esperado: 5858,
        de: "08/11/2026",
        ate: "09/12/2026",
        gerado_em: "2026-12-08T21:00:00Z",
        pedidos_presentes: Array.from({ length: 5857 }, (_, i) => 14059 + i),
      },
      ["--somente-pendencias"],
    );
    const documento = ultimoDocumentoJson(r.stdout) as Record<string, unknown>;

    expect(r.codigo).toBe(0);
    expect(documento.precisa_detalhe).toEqual([19916]);
    expect(r.posts).toHaveLength(0);
  }, 30_000);

  it("detalhe confirma o ausente: a rodada não verifica e diz quantos", async () => {
    const dir = pasta();
    const lista = join(dir, "lista.jsonl");
    const detalhes = join(dir, "detalhes.jsonl");
    writeFileSync(
      lista,
      JSON.stringify({ numero: 19916, id_mercos: "id-19916", cliente_nome: "Cliente 19916", data_emissao: null }) + "\n",
      "utf8",
    );
    writeFileSync(
      detalhes,
      JSON.stringify({
        numero: 19916,
        cliente: { razao: "Cliente 19916", documento: null },
        itens: [{ codigo: "A", descricao: "Item", quantidade: 1, subtotal: "10,00" }],
        total_cents: 1000,
      }) + "\n",
      "utf8",
    );

    const r = await rodar(
      lista,
      {
        censo_esperado: 1,
        de: "08/11/2026",
        ate: "09/12/2026",
        gerado_em: "2026-12-08T21:00:00Z",
        pedidos_presentes: [],
      },
      ["--detalhes", detalhes],
    );
    const documento = ultimoDocumentoJson(r.stdout) as Record<string, unknown>;

    expect(r.codigo).toBe(1);
    expect(documento.consultados_no_detalhe).toBe(1);
    expect(documento.ausentes_por_numero).toEqual([19916]);
    expect(documento.sem_detalhe).toEqual([]);
    expect(documento.ausentes_depois).toBe(1);
    expect(documento.verificado).toBe(false);
    expect(String(documento.declaracao)).toContain("1 ausente(s)");
    expect(r.posts.some((p) => p.situacao === "ausente")).toBe(true);
  }, 30_000);

  it("falha de detalhe nomeia o número e o motivo (HTTP 429)", async () => {
    const dir = pasta();
    const lista = join(dir, "lista.jsonl");
    const falhas = join(dir, "detalhes-falhas.json");
    writeFileSync(
      lista,
      JSON.stringify({ numero: 19916, id_mercos: "id-19916", cliente_nome: "Cliente 19916", data_emissao: null }) + "\n",
      "utf8",
    );
    writeFileSync(falhas, JSON.stringify({ falhas: [{ numero: 19916, erro: "HTTP 429" }] }), "utf8");

    const r = await rodar(
      lista,
      {
        censo_esperado: 1,
        de: "08/11/2026",
        ate: "09/12/2026",
        gerado_em: "2026-12-08T21:00:00Z",
        pedidos_presentes: [],
      },
      ["--falhas", falhas],
    );
    const documento = ultimoDocumentoJson(r.stdout) as Record<string, unknown>;

    expect(r.codigo).toBe(1);
    expect(documento.sem_detalhe).toEqual([19916]);
    expect(documento.erros_importacao).toBe(0);
    expect(String(documento.declaracao)).toContain("19916: HTTP 429");
    expect(r.posts.some((p) => p.situacao === "sem_detalhe")).toBe(false);
  }, 30_000);

  it("rodada saudável com datas na janela verifica", async () => {
    const dir = pasta();
    const lista = join(dir, "lista.jsonl");
    const numeros = Array.from({ length: 20 }, (_, i) => 19883 + i);
    const linhas = numeros.map((numero) =>
      JSON.stringify({
        numero,
        id_mercos: `id-${numero}`,
        cliente_nome: `Cliente ${numero}`,
        data_emissao: "2026-12-01",
        status: "Concluído",
        vendedor: null,
      }),
    );
    writeFileSync(lista, linhas.join("\n") + "\n", "utf8");

    const r = await rodar(lista, {
      censo_esperado: 20,
      de: "08/11/2026",
      ate: "09/12/2026",
      gerado_em: "2026-12-08T21:00:00Z",
      pedidos_presentes: numeros,
    });
    const documento = ultimoDocumentoJson(r.stdout) as Record<string, unknown>;

    expect(r.codigo).toBe(0);
    expect(documento.registros_sem_data).toBe(0);
    expect(documento.sem_detalhe).toEqual([]);
    expect(documento.erros_importacao).toBe(0);
    expect(documento.status).toBe("completa");
    expect(documento.verificado).toBe(true);
    expect(documento.declaracao).toBe("nenhum pedido de fora");
  }, 30_000);
});
