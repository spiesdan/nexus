/**
 * A CHAMADA DA OPencode GO, MEDIDA PELO REQUEST.
 *
 * O registry é o que EXECUTA. Sem este teste, "opencode no registry" poderia
 * ser uma fábrica que aponta para o endpoint errado ou esquece o header que a
 * Go exige — e a falha só apareceria no primeiro turno em produção.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { generateText } from "ai";

import { createDefaultRegistry } from "@/lib/agent-engine/edge/llm/providers";

const CHAVE = "sk-fake-da-go-para-teste";

const fetchOriginal = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = fetchOriginal;
});

describe("OpenCode Go no registry", () => {
  it("bate em /chat/completions com Bearer e x-opencode-session", async () => {
    const chamadas: { url: string; headers: Headers }[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" || input instanceof URL ? String(input) : input.url;
      chamadas.push({ url, headers: new Headers(init?.headers) });
      return new Response(
        JSON.stringify({
          id: "chatcmpl-fake",
          object: "chat.completion",
          created: 1,
          model: "deepseek-v4.1-flash",
          choices: [
            { index: 0, message: { role: "assistant", content: "ok" }, finish_reason: "stop" },
          ],
          usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }) as typeof globalThis.fetch;

    const modelo = createDefaultRegistry().opencode!(CHAVE, "deepseek-v4.1-flash");
    try {
      await generateText({ model: modelo, prompt: "oi" });
    } catch {
      // O corpo do stub pode não fechar o schema do SDK; o request já saiu.
    }

    expect(chamadas).toHaveLength(1);
    expect(chamadas[0]!.url).toBe("https://opencode.ai/zen/go/v1/chat/completions");
    expect(chamadas[0]!.headers.get("authorization")).toBe(`Bearer ${CHAVE}`);
    const sessao = chamadas[0]!.headers.get("x-opencode-session");
    expect(sessao).toMatch(/^[0-9a-f]{16}$/);
    expect(sessao).not.toContain(CHAVE);
  });
});
