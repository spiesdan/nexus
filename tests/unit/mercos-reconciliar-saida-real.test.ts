import { spawn } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { ultimoDocumentoJson } from "../../workers/mercos/saida-json.mjs";

/**
 * A PROVA DE FORMATO REAL — spawna `scripts/mercos-reconciliar.mjs`.
 *
 * O teste anterior montava `JSON.stringify(..., null, 2)` à mão; isso prova o
 * parser contra uma string escrita pelo teste, não contra o script. Aqui o
 * script roda de verdade (com um PostgREST local que responde `[]`, sem rede
 * externa), imprime o stdout e o parser lê ESSE stdout. É o formato que o
 * worker vê às 21:00.
 */
const ORG = "4bc721ce-157a-41b9-97ae-ba633650859c";

describe("o parser lê a saída real do reconciliador", () => {
  it("script real imprime JSON indentado e o parser o lê", async () => {
    const server = createServer((req, res) => {
      // GET devolve lista vazia; o upsert do resumo é POST 201.
      res.writeHead(req.method === "POST" ? 201 : 200, {
        "content-type": "application/json",
      });
      res.end("[]");
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
    const porta = (server.address() as { port: number }).port;

    const pasta = mkdtempSync(join(tmpdir(), "recon-real-"));
    const lista = join(pasta, "lista.jsonl");
    writeFileSync(
      lista,
      JSON.stringify({
        numero: 19883,
        data_emissao: "2026-12-06T10:00:00Z",
        cliente_nome: "Cliente Teste",
      }) + "\n",
      "utf8",
    );

    const filho = spawn(
      process.execPath,
      [
        "scripts/mercos-reconciliar.mjs",
        "--lista",
        lista,
        "--org",
        ORG,
        "--run-id",
        "teste-real",
        "--agora",
        "2026-12-08T22:00:00Z",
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
    await new Promise<void>((resolve) => server.close(() => resolve()));

    expect(stderr).not.toContain("faltam");
    // "incompleta" (sem meta do censo) => exitCode 1; o stdout tem o documento.
    expect([0, 1]).toContain(codigo);

    const documento = ultimoDocumentoJson(stdout) as Record<string, unknown>;
    expect(documento.run_id).toBe("teste-real");
    expect(documento.numeros_na_lista).toBe(1);
    expect(documento.candidatos).toBe(1);
    expect(documento.status).toBe("incompleta");
    expect(documento.verificado).toBe(false);
  }, 30_000);
});
