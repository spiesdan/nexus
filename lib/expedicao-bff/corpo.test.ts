import { describe, expect, it } from "vitest";

import { lerCorpoComTeto } from "./corpo";

function reqComStream(chunks: Uint8Array[], headers: Record<string, string> = {}): Request {
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const c of chunks) controller.enqueue(c);
      controller.close();
    },
  });
  return new Request("https://app.invalid/api", {
    method: "POST",
    headers,
    body: stream,
    duplex: "half",
  } as RequestInit & { duplex: "half" });
}

describe("leitura de corpo com teto rígido (F-1)", () => {
  it("lê os bytes brutos até o limite (inclusive bytes não-UTF8)", async () => {
    const bytes = new Uint8Array([0x7b, 0x22, 0xff, 0x22, 0x7d]);
    const res = await lerCorpoComTeto(reqComStream([bytes]), 16);
    expect(res.ok).toBe(true);
    if (res.ok) expect(res.bytes).toEqual(Buffer.from(bytes));
  });

  it("rejeita cedo por Content-Length acima do limite sem ler o corpo", async () => {
    let cancelado = false;
    const stream = new ReadableStream<Uint8Array>({
      pull() {
        return new Promise(() => {});
      },
      cancel() {
        cancelado = true;
      },
    });
    const req = new Request("https://app.invalid/api", {
      method: "POST",
      headers: { "content-length": "999999" },
      body: stream,
      duplex: "half",
    } as RequestInit & { duplex: "half" });
    const res = await lerCorpoComTeto(req, 256 * 1024);
    expect(res).toEqual({ ok: false, motivo: "muito_grande" });
    expect(cancelado).toBe(false);
  });

  it("rejeita corpo chunked/sem Content-Length que passa do limite e cancela o stream", async () => {
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array(100));
        controller.enqueue(new Uint8Array(100));
        controller.enqueue(new Uint8Array(100));
      },
    });
    const req = new Request("https://app.invalid/api", {
      method: "POST",
      body: stream,
      duplex: "half",
    } as RequestInit & { duplex: "half" });
    const res = await lerCorpoComTeto(req, 150);
    expect(res).toEqual({ ok: false, motivo: "muito_grande" });
  });

  it("corpo vazio/ausente devolve Buffer vazio; stream quebrado → leitura_falhou", async () => {
    const semCorpo = await lerCorpoComTeto(new Request("https://app.invalid/api"), 10);
    expect(semCorpo).toEqual({ ok: true, bytes: Buffer.alloc(0) });

    const erro = new ReadableStream<Uint8Array>({
      pull() {
        throw new Error("boom");
      },
    });
    const reqErro = new Request("https://app.invalid/api", {
      method: "POST",
      body: erro,
      duplex: "half",
    } as RequestInit & { duplex: "half" });
    expect(await lerCorpoComTeto(reqErro, 10)).toEqual({ ok: false, motivo: "leitura_falhou" });
  });
});
