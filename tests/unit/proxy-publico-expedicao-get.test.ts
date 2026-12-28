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

import { proxy } from "@/proxy";

function pedir(path: string, method = "GET"): NextRequest {
  return new NextRequest(`https://crm.exemplo.com${path}`, { method });
}

beforeEach(() => {
  limitarPublicoGet.mockReset();
  limitarPublicoGet.mockResolvedValue(null);
});

describe("proxy — rate limit dos GETs públicos da Expedição (SEG-1401-01)", () => {
  it("GET /public/tracking/:numero passa pelo limitador com rota e credencial e responde no-store/no-referrer", async () => {
    const r = await proxy(pedir("/public/tracking/SYNTH-TRK-A-0001"));
    expect(r.status).toBe(200);
    expect(limitarPublicoGet).toHaveBeenCalledTimes(1);
    const [headers, entrada] = limitarPublicoGet.mock.calls[0]! as unknown as [
      Headers,
      { rota: string; credencial: string },
    ];
    expect(headers).toBeInstanceOf(Headers);
    expect(entrada).toEqual({ rota: "tracking_get", credencial: "SYNTH-TRK-A-0001" });
    expect(r.headers.get("cache-control")).toContain("no-store");
    expect(r.headers.get("referrer-policy")).toBe("no-referrer");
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

  it("429 quando o limitador nega: Retry-After + no-store + no-referrer + x-request-id", async () => {
    limitarPublicoGet.mockResolvedValue(42);
    const r = await proxy(pedir("/public/tracking/SYNTH-TRK-A-0001"));
    expect(r.status).toBe(429);
    expect(r.headers.get("retry-after")).toBe("42");
    expect(r.headers.get("cache-control")).toContain("no-store");
    expect(r.headers.get("referrer-policy")).toBe("no-referrer");
    expect(r.headers.get("x-request-id")).toBeTruthy();
    expect(await r.text()).not.toContain("SYNTH-TRK-A-0001");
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
