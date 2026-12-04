import { afterEach, describe, expect, it, vi } from "vitest";

import { validateOpenRouterKey } from "@/lib/ai/provider-validators";

/**
 * POR QUE ESTE ARQUIVO EXISTE
 *
 * O validador da OpenRouter chamava `/api/v1/models`, que é PÚBLICO: ele
 * responde 200 sem header nenhum. Qualquer string era gravada como credencial
 * validada, e a falha só aparecia no primeiro turno do agente — como
 * `runtime_error: User not found.`, mensagem que não fala de credencial.
 *
 * O caso decisivo é o último: ele prende o ENDEREÇO da primeira chamada. Sem
 * ele, alguém "simplifica" o validador de volta para uma requisição só, o
 * catálogo responde 200 para chave falsa, e os dois primeiros casos aqui
 * continuariam verdes — a família do teste que concorda com o próprio defeito.
 */

const chamadas: string[] = [];

function fetchFalso(respostas: Record<string, { status: number; body?: unknown }>) {
  return vi.fn(async (url: string) => {
    chamadas.push(url);
    const chave = Object.keys(respostas).find((k) => url.includes(k));
    const r = chave ? respostas[chave]! : { status: 404 };
    return {
      ok: r.status >= 200 && r.status < 300,
      status: r.status,
      json: async () => r.body ?? {},
    } as unknown as Response;
  });
}

afterEach(() => {
  chamadas.length = 0;
  vi.unstubAllGlobals();
});

describe("validateOpenRouterKey", () => {
  it("recusa a chave que a OpenRouter não reconhece", async () => {
    // Era ESTE o caso que passava: /api/v1/models devolve 200 para qualquer um.
    vi.stubGlobal(
      "fetch",
      fetchFalso({ "/api/v1/key": { status: 401 }, "/api/v1/models": { status: 200 } }),
    );
    const r = await validateOpenRouterKey("sk-or-v1-nao-existe");
    expect(r.ok).toBe(false);
    expect(r.ok === false && r.error).toBe("auth_failed_401");
  });

  it("aceita a chave boa e devolve o catálogo", async () => {
    vi.stubGlobal(
      "fetch",
      fetchFalso({
        "/api/v1/key": { status: 200, body: { data: { label: "x" } } },
        "/api/v1/models": { status: 200, body: { data: [{ id: "minimax/minimax-m3:free" }] } },
      }),
    );
    const r = await validateOpenRouterKey("sk-or-v1-boa");
    expect(r.ok).toBe(true);
    expect(r.ok === true && r.models).toEqual(["minimax/minimax-m3:free"]);
  });

  it("catálogo fora do ar não recusa chave que já provou ser válida", async () => {
    // Trocar erro de credencial por erro de disponibilidade faria o operador
    // caçar defeito na chave certa.
    vi.stubGlobal(
      "fetch",
      fetchFalso({ "/api/v1/key": { status: 200 }, "/api/v1/models": { status: 503 } }),
    );
    const r = await validateOpenRouterKey("sk-or-v1-boa");
    expect(r.ok).toBe(true);
    expect(r.ok === true && r.models).toEqual([]);
  });

  it("a PROVA é o endpoint autenticado, e é o primeiro a ser chamado", async () => {
    vi.stubGlobal(
      "fetch",
      fetchFalso({ "/api/v1/key": { status: 200 }, "/api/v1/models": { status: 200 } }),
    );
    await validateOpenRouterKey("sk-or-v1-boa");
    expect(chamadas[0]).toContain("/api/v1/key");
  });
});

describe("validateOpenCodeKey — a Go exige credencial no /models", () => {
  it("bate no endpoint autenticado com Bearer e a sessão estável", async () => {
    const chamadas: { url: string; headers: Headers }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        chamadas.push({ url, headers: new Headers(init?.headers) });
        return {
          ok: true,
          status: 200,
          json: async () => ({ data: [{ id: "deepseek-v4.1-flash" }, { id: "glm-5.3" }] }),
        } as unknown as Response;
      }),
    );

    const { validateOpenCodeKey } = await import("@/lib/ai/provider-validators");
    await expect(validateOpenCodeKey("sk-fake-da-go")).resolves.toEqual({
      ok: true,
      models: ["deepseek-v4.1-flash", "glm-5.3"],
    });

    expect(chamadas).toHaveLength(1);
    expect(chamadas[0]!.url).toBe("https://opencode.ai/zen/go/v1/models");
    expect(chamadas[0]!.headers.get("authorization")).toBe("Bearer sk-fake-da-go");
    expect(chamadas[0]!.headers.get("x-opencode-session")).toMatch(/^[0-9a-f]{16}$/);
  });

  it("401 vira auth_failed_401 — chave inválida não grava como validada", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({ ok: false, status: 401 }) as unknown as Response),
    );
    const { validateOpenCodeKey } = await import("@/lib/ai/provider-validators");
    await expect(validateOpenCodeKey("chave-errada")).resolves.toEqual({
      ok: false,
      error: "auth_failed_401",
    });
  });
});
