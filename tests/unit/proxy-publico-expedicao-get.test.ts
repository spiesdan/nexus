import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const { limitarPublicoGet } = vi.hoisted(() => ({
  limitarPublicoGet: vi.fn(async () => null as number | null),
}));

vi.mock("@/lib/env", () => ({
  env: {
    NEXT_PUBLIC_SUPABASE_URL: "https://supabase.test",
    NEXT_PUBLIC_SUPABASE_ANON_KEY: "anon",
    INTERNAL_SECRET: "s".repeat(32),
    ORCAMENTO_CODE_PEPPER: "p".repeat(44),
  },
}));

vi.mock("@/lib/comercial/orcamento-limite", () => ({
  limitarOrcamentoPublico: vi.fn(async () => null),
}));

vi.mock("@/lib/http/limite-publico-expedicao", () => ({ limitarPublicoGet }));

import { config, proxy } from "@/proxy";

function pedir(path: string, method = "GET"): NextRequest {
  return new NextRequest(`https://crm.exemplo.com${path}`, { method });
}

beforeEach(() => {
  limitarPublicoGet.mockReset();
  limitarPublicoGet.mockResolvedValue(null);
});

describe("proxy — rate limit dos GETs públicos da Expedição (SEG-1401-01)", () => {
  it("GET /public/tracking/:numero NÃO consome rate no proxy (ponto único no handler, B-01) e mantém no-store/no-referrer", async () => {
    const r = await proxy(pedir("/public/tracking/SYNTH-TRK-A-0001"));
    expect(r.status).toBe(200);
    expect(limitarPublicoGet).not.toHaveBeenCalled();
    expect(r.headers.get("cache-control")).toContain("no-store");
    expect(r.headers.get("referrer-policy")).toBe("no-referrer");
  });

  it("B-01: matcher cobre /public/** mesmo com extensão estática (.js/.mjs/.css) e o proxy não redireciona para login", async () => {
    expect(config.matcher).toContain("/public/:path*");
    for (const path of [
      "/public/tracking/x1.js",
      "/public/tracking/x1.mjs",
      "/public/tracking/x1.css",
      "/public/inspection/token-forte-123.js",
    ]) {
      const r = await proxy(pedir(path));
      expect(r.status, path).toBe(200);
      expect(r.headers.get("cache-control"), path).toContain("no-store");
      expect(r.headers.get("referrer-policy"), path).toBe("no-referrer");
    }
  });

  it("B-01: GET /public/inspection/:token com extensão continua limitado no proxy (429 + Retry-After)", async () => {
    limitarPublicoGet.mockResolvedValue(31);
    const r = await proxy(pedir("/public/inspection/token-forte-123.js"));
    expect(r.status).toBe(429);
    expect(r.headers.get("retry-after")).toBe("31");
    expect(limitarPublicoGet).toHaveBeenCalledWith(expect.any(Headers), {
      rota: "inspection_get",
      credencial: "token-forte-123.js",
    });
  });

  it("GET /public/inspection/:token usa rota própria e decodifica a credencial", async () => {
    const r = await proxy(pedir("/public/inspection/token%20sintetico"));
    expect(r.status).toBe(200);
    expect(limitarPublicoGet).toHaveBeenCalledWith(expect.any(Headers), {
      rota: "inspection_get",
      credencial: "token sintetico",
    });
    expect(r.headers.get("cache-control")).toContain("no-store");
    expect(r.headers.get("referrer-policy")).toBe("no-referrer");
  });

  it("429 quando o limitador nega (inspeção): Retry-After + no-store + no-referrer + x-request-id", async () => {
    limitarPublicoGet.mockResolvedValue(42);
    const r = await proxy(pedir("/public/inspection/SYNTH-TOK-A-0001"));
    expect(r.status).toBe(429);
    expect(r.headers.get("retry-after")).toBe("42");
    expect(r.headers.get("cache-control")).toContain("no-store");
    expect(r.headers.get("referrer-policy")).toBe("no-referrer");
    expect(r.headers.get("x-request-id")).toBeTruthy();
    expect(await r.text()).not.toContain("SYNTH-TOK-A-0001");
  });

  it("B-01: header forjado x-expedicao-rate-get é saneado no proxy e nunca vira marcador interno", async () => {
    const req = new NextRequest("https://crm.exemplo.com/public/tracking/SYNTH-TRK-A-0001", {
      headers: { "x-expedicao-rate-get": "1" },
    });
    const r = await proxy(req);
    expect(r.status).toBe(200);
    expect(r.headers.get("x-middleware-request-x-expedicao-rate-get")).toBeNull();

    const reqInspecao = new NextRequest("https://crm.exemplo.com/public/inspection/token-forte-123", {
      headers: { "x-expedicao-rate-get": "1" },
    });
    const r2 = await proxy(reqInspecao);
    expect(r2.headers.get("x-middleware-request-x-expedicao-rate-get")).toBeNull();
    expect(limitarPublicoGet).toHaveBeenCalledTimes(1);
  });

  it("POST /public/.../verify não chama o limitador de GET (tem o próprio nas rotas)", async () => {
    const r = await proxy(pedir("/public/tracking/SYNTH-TRK-A-0001/verify", "POST"));
    expect(r.status).toBe(200);
    expect(limitarPublicoGet).not.toHaveBeenCalled();
  });

  it("POST /public/inspection/:token/resposta também não chama o limitador de GET", async () => {
    const r = await proxy(pedir("/public/inspection/token-sintetico/resposta", "POST"));
    expect(r.status).toBe(200);
    expect(limitarPublicoGet).not.toHaveBeenCalled();
  });
});
