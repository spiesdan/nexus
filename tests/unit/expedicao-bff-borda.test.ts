/**
 * BFF da Expedição na BORDA (F-1 do HOLD): o proxy precisa deixar a chamada
 * servidor-a-servidor com `Authorization: Bearer exs_...` chegar à rota sem
 * cookie Supabase — e a rota continua respondendo 401 quando o Bearer falta,
 * mesmo que venha um cookie (a autenticação é só Bearer, nunca cookie).
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@/lib/env", () => ({
  env: {
    NEXT_PUBLIC_SUPABASE_URL: "https://supabase.test",
    NEXT_PUBLIC_SUPABASE_ANON_KEY: "anon",
    NEXT_PUBLIC_APP_URL: "https://crm.exemplo.com",
    INTERNAL_SECRET: "s".repeat(32),
    ORCAMENTO_CODE_PEPPER: "p".repeat(44),
    MOTORISTA_APP_ORIGIN: "",
  },
}));

vi.mock("@/lib/comercial/orcamento-limite", () => ({
  limitarOrcamentoPublico: vi.fn(async () => null),
}));

vi.mock("@supabase/ssr", () => ({
  createServerClient: () => ({
    auth: { getUser: async () => ({ data: { user: null }, error: null }) },
    rpc: async () => ({ data: false, error: null }),
  }),
}));

import { proxy } from "@/proxy";

const TOKEN = `exs_${"A".repeat(48)}`;

function pedir(path: string, headers: Record<string, string> = {}): NextRequest {
  return new NextRequest(`https://crm.exemplo.com${path}`, { headers });
}

describe("proxy — /api/v1/expedicao-bff/** não exige cookie de sessão", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it.each([
    "/api/v1/expedicao-bff/session",
    "/api/v1/expedicao-bff/session/logout",
    "/api/v1/expedicao-bff/members/0e0402aa-5555-4000-8000-0000000000a1",
    "/api/v1/expedicao-bff/orders/o-1",
    "/api/v1/expedicao-bff/orders/o-1/publish",
    "/api/v1/expedicao-bff/files",
    "/api/v1/expedicao-bff/files/0e0402aa-6666-4000-8000-0000000000a1",
  ])("%s passa pelo proxy sem cookie (Bearer é validado na rota)", async (rota) => {
    const res = await proxy(pedir(rota, { authorization: `Bearer ${TOKEN}` }));
    expect(res.status).not.toBe(401);
    expect(res.status).toBe(200);
    expect(res.headers.get("x-request-id")).toBeTruthy();
  });

  it("prefixo vizinho não é liberado pelo proxy", async () => {
    const res = await proxy(pedir("/api/v1/expedicao-bffx/session"));
    expect(res.status).toBe(401);
  });
});
