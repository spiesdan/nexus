// @vitest-environment node
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * G2 v1.16.1 — B3/B4 (ADV-FILE-*, ADV-PUB-03/07, ADV-API-16/17, ADV-AUTH-07/14,
 * ADV-NOT-02/04/05, ADV-REP-03/07, ADV-CUS-01/02):
 *
 * O middleware publicava `x-pathname` na RESPOSTA com o caminho cru. Isso ecoava
 * id/token/número da URL em 200/403/404 (o harness lê corpo + cabeçalhos) e
 * fazia recursos próprios e inexistentes divergirem no cabeçalho. O valor
 * continua indo só na REQUISIÇÃO (Server Components leem via `headers()`), e
 * nenhuma resposta do proxy pode trazer `x-pathname`.
 */
const { limitarPublicoGet, getUser } = vi.hoisted(() => ({
  limitarPublicoGet: vi.fn(
    async (..._args: unknown[]): Promise<number | null> => null,
  ),
  getUser: vi.fn(
    async (): Promise<{
      data: { user: { id: string } | null };
      error: null;
    }> => ({
      data: { user: { id: "user-sintetico-1" } },
      error: null,
    }),
  ),
}));

vi.mock("@/lib/env", () => ({
  env: {
    NEXT_PUBLIC_SUPABASE_URL: "https://supabase.test",
    NEXT_PUBLIC_SUPABASE_ANON_KEY: "anon",
    NEXT_PUBLIC_APP_URL: "https://crm.exemplo.com",
    INTERNAL_SECRET: "s".repeat(32),
    ORCAMENTO_CODE_PEPPER: "p".repeat(44),
    MOTORISTA_APP_ORIGIN: "",
    IMPERSONATE_COOKIE_SECRET: "i".repeat(32),
  },
}));

vi.mock("@/lib/comercial/orcamento-limite", () => ({
  limitarOrcamentoPublico: vi.fn(async () => null),
}));

vi.mock("@/lib/http/limite-publico-expedicao", () => ({
  limitarPublicoGet,
}));

vi.mock("@supabase/ssr", () => ({
  createServerClient: vi.fn(() => ({
    auth: { getUser },
    rpc: vi.fn(async () => ({ data: false, error: null })),
  })),
}));

import { proxy } from "@/proxy";

function pedir(
  path: string,
  init?: ConstructorParameters<typeof NextRequest>[1],
): NextRequest {
  return new NextRequest(`https://crm.exemplo.com${path}`, init);
}

function semXPathnameNaResposta(res: Response, path: string): void {
  expect(res.headers.get("x-pathname")).toBeNull();
  // O header interno do Next para repassar a requisição ao Server Component
  // continua presente (é consumido pelo runtime, não sai no HTTP).
  expect(res.headers.get("x-middleware-request-x-pathname")).toBe(path);
}

beforeEach(() => {
  vi.stubEnv("BILLING_GATE_ENABLED", "false");
  limitarPublicoGet.mockReset();
  limitarPublicoGet.mockResolvedValue(null);
  getUser.mockReset();
  getUser.mockResolvedValue({ data: { user: { id: "user-sintetico-1" } }, error: null });
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("proxy — x-pathname só na requisição, nunca na resposta", () => {
  it("GET /public/tracking/:numero 200 não ecoa o número nem o token no header", async () => {
    const path = "/public/tracking/SYNTH-TRK-A-0001";
    const res = await proxy(pedir(`${path}?token=token-sintetico-a`));
    expect(res.status).toBe(200);
    semXPathnameNaResposta(res, path);
  });

  it("GET /public/inspection/:token 200 não ecoa o token no header", async () => {
    const path = "/public/inspection/token-forte-sintetico-123";
    const res = await proxy(pedir(path));
    expect(res.status).toBe(200);
    semXPathnameNaResposta(res, path);
  });

  it("POST /public/tracking/:numero/verify também não ecoa o número no header", async () => {
    const path = "/public/tracking/SYNTH-TRK-A-0001/verify";
    const res = await proxy(pedir(path, { method: "POST" }));
    expect(res.status).toBe(200);
    semXPathnameNaResposta(res, path);
  });

  it("429 do rate limit público não traz x-pathname", async () => {
    limitarPublicoGet.mockResolvedValueOnce(42);
    const res = await proxy(pedir("/public/tracking/SYNTH-TRK-A-0001?token=token-sintetico-a"));
    expect(res.status).toBe(429);
    expect(res.headers.get("x-pathname")).toBeNull();
    expect(await res.text()).not.toContain("SYNTH-TRK-A-0001");
  });

  it("GET /api/v1/expedicao-bff/files/:id (allowlist) também segue sem x-pathname", async () => {
    const path = "/api/v1/expedicao-bff/files/87436bb7-ae5c-4fbe-b3fe-84f7161ef09a";
    const res = await proxy(pedir(path));
    expect(res.status).toBe(200);
    semXPathnameNaResposta(res, path);
  });

  it("GET /api/v1/expedicao/orders/:id e PATCH members/:id também ficam sem x-pathname", async () => {
    const ordersPath = "/api/v1/expedicao/orders/0b000000-0000-4000-8000-0000000000b1";
    const orders = await proxy(pedir(ordersPath));
    expect(orders.status).toBe(200);
    semXPathnameNaResposta(orders, ordersPath);

    const memberPath = "/api/v1/expedicao-bff/members/e0000000-0000-4000-8000-0000000000b1";
    const member = await proxy(pedir(memberPath, { method: "PATCH" }));
    expect(member.status).toBe(200);
    semXPathnameNaResposta(member, memberPath);
  });

  it("401 de API anônima e redirect de página também não trazem x-pathname", async () => {
    getUser.mockResolvedValue({ data: { user: null }, error: null });
    const api401 = await proxy(pedir("/api/v1/private/recurso"));
    expect(api401.status).toBe(401);
    expect(api401.headers.get("x-pathname")).toBeNull();

    const page = await proxy(pedir("/app/inbox"));
    expect(page.status).toBe(307);
    expect(page.headers.get("location")).toContain("/login");
    expect(page.headers.get("x-pathname")).toBeNull();
    expect(getUser).toHaveBeenCalled();
  });

  it("o código do proxy não escreve mais x-pathname no response", async () => {
    const { readFileSync } = await import("node:fs");
    const fonte = readFileSync("proxy.ts", "utf8");
    expect(fonte).not.toMatch(/response\.headers\.set\(\s*["']x-pathname["']/);
    expect(fonte).toMatch(/request\.headers\.set\(\s*["']x-pathname["']/);
  });
});
