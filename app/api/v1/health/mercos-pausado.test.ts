import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

/**
 * Com o Mercos pausado por decisão do dono, o health tem de NOMEAR o estado,
 * manter o check `ok` (sem degradar e sem bloquear release) e nem consultar
 * as runs do Mercos.
 */
vi.mock("@/lib/env", () => ({
  env: {
    NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:9",
    NEXT_PUBLIC_SUPABASE_ANON_KEY: "anon-de-teste",
    SUPABASE_SERVICE_ROLE_KEY: "chave-de-teste",
    UPSTASH_REDIS_REST_URL: "http://127.0.0.1:9",
    UPSTASH_REDIS_REST_TOKEN: "token-de-teste",
    INTERNAL_CRON_SECRET: "segredo-interno-de-teste-com-tamanho-suficiente",
    INTERNAL_SECRET: "",
    WAHA_API_BASE_URL: "http://127.0.0.1:9",
    WAHA_API_KEY: "waha-de-teste",
  },
}));

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => {
    throw new Error("não deveria consultar o banco com o Mercos pausado");
  },
}));

describe("GET /api/v1/health — Mercos pausado por decisão do dono", () => {
  beforeEach(() => {
    process.env.MERCOS_PAUSADO = "true";
    process.env.ORCAMENTO_CODE_PEPPER = "p".repeat(44);
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(JSON.stringify({}), {
            status: 200,
            headers: { "content-type": "application/json" },
          }),
      ),
    );
    vi.resetModules();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    delete process.env.MERCOS_PAUSADO;
    delete process.env.ORCAMENTO_CODE_PEPPER;
  });

  it("mostra estado nomeado e status ok no check mercos_import", async () => {
    const { GET } = await import("./route");
    const res = await GET(new NextRequest("https://crm.exemplo.com.br/api/v1/health"));
    const { data } = await res.json();
    expect(data.checks.mercos_import).toMatchObject({
      status: "ok",
      pausado: true,
      estado: "pausado_por_decisao_do_dono",
      motivo: "pausado por decisão do dono",
    });
    expect(data.checks.mercos_import.status).not.toBe("degraded");
    expect(data.checks.mercos_import.error).toBeUndefined();
  });
});
