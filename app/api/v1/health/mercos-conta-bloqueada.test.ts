import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

/**
 * Health com a conta do Mercos bloqueada por pagamento: o check não pode ficar
 * só em `erro_ao_consultar`; o motivo classificado (`reason`) diz que é conta
 * bloqueada, e o verbose traz a mensagem completa.
 */
const estado = vi.hoisted(() => ({ runs: [] as unknown[] }));

const SEGREDO = "segredo-interno-de-teste-com-tamanho-suficiente";

vi.mock("@/lib/env", () => ({
  env: {
    NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:9",
    SUPABASE_SERVICE_ROLE_KEY: "chave-de-teste",
    UPSTASH_REDIS_REST_URL: "http://127.0.0.1:9",
    UPSTASH_REDIS_REST_TOKEN: "token-de-teste",
    INTERNAL_CRON_SECRET: SEGREDO,
    INTERNAL_SECRET: "",
  },
}));

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => {
    const from = () => {
      let colunas = "";
      const b: Record<string, unknown> = {
        select: (cols: string) => {
          colunas = cols;
          return b;
        },
        eq: () => b,
        neq: () => b,
        order: () => b,
        limit: () => b,
        maybeSingle: async () => ({
          data: estado.runs.length > 0 ? { organization_id: "org-1" } : null,
          error: null,
        }),
        then: (resolve: (v: unknown) => unknown) =>
          Promise.resolve(
            resolve({
              data: colunas.includes("errors") ? estado.runs : [],
              error: null,
            }),
          ),
      };
      return b;
    };
    return { from };
  },
}));

function pedido(query = "", headers: Record<string, string> = {}) {
  return new NextRequest(`https://crm.exemplo.com.br/api/v1/health${query}`, { headers });
}

describe("GET /api/v1/health — conta do Mercos bloqueada", () => {
  beforeEach(() => {
    process.env.MERCOS_PAUSADO = "false";
    process.env.ORCAMENTO_CODE_PEPPER = "p".repeat(44);
    estado.runs = [
      {
        tipo: "importacao",
        status: "error",
        orders_new: 0,
        created_at: new Date().toISOString(),
        summary: {},
        errors: [
          {
            motivo: "mercos_conta_bloqueada",
            detalhe:
              "mercos_conta_bloqueada: a conta do Mercos está bloqueada temporariamente por pagamento não identificado",
          },
        ],
      },
    ];
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("{}", { status: 503, headers: { "content-type": "application/json" } })),
    );
    vi.resetModules();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    delete process.env.ORCAMENTO_CODE_PEPPER;
    delete process.env.MERCOS_PAUSADO;
  });

  it("publica reason conta_bloqueada no check público, não só erro_ao_consultar", async () => {
    const { GET } = await import("./route");
    const { data } = await (await GET(pedido())).json();
    expect(data.checks.mercos_import).toMatchObject({
      status: "degraded",
      reason: "conta_bloqueada",
    });
  });

  it("no modo verbose, o erro diz que a conta está bloqueada no Mercos", async () => {
    const { GET } = await import("./route");
    const res = await GET(pedido("?verbose=1", { authorization: `Bearer ${SEGREDO}` }));
    const { data } = await res.json();
    expect(data.checks.mercos_import).toMatchObject({
      status: "degraded",
      reason: "conta_bloqueada",
    });
    expect(data.checks.mercos_import.error).toMatch(/conta do Mercos está bloqueada temporariamente/);
  });
});
