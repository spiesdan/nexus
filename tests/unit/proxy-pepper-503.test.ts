/**
 * O PROXY FECHA /o/ — página e PDF, não só a API.
 *
 * O parecer da Segurança cobrou o branch que responde 503 antes de qualquer
 * render: sem ele, a página e o PDF (que não passam pela API) continuariam
 * tentando usar uma chave inválida.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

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

import { proxy } from "@/proxy";

const PEGADOS = { ...process.env };

beforeEach(() => {
  process.env.ORCAMENTO_CODE_PEPPER = "p".repeat(44);
  process.env.INTERNAL_SECRET = "s".repeat(32);
});

afterEach(() => {
  process.env.ORCAMENTO_CODE_PEPPER = PEGADOS.ORCAMENTO_CODE_PEPPER;
  process.env.INTERNAL_SECRET = PEGADOS.INTERNAL_SECRET;
});

function pedir(path: string): NextRequest {
  return new NextRequest(`https://crm.exemplo.com${path}`);
}

describe("proxy — link público com chave inválida", () => {
  it("pepper curto: página e PDF respondem 503", async () => {
    process.env.ORCAMENTO_CODE_PEPPER = "1234567890";
    expect((await proxy(pedir("/o/ABCDEFGHJKMN"))).status).toBe(503);
    expect((await proxy(pedir("/o/ABCDEFGHJKMN/pdf"))).status).toBe(503);
  });

  it("pepper válido e segredo curto: código curto passa, v1 responde 503", async () => {
    process.env.INTERNAL_SECRET = "x".repeat(31);
    expect((await proxy(pedir("/o/ABCDEFGHJKMN"))).status).not.toBe(503);
    expect((await proxy(pedir("/o/v1.abc.def"))).status).toBe(503);
  });

  it("pepper válido e segredo válido: página e PDF seguem", async () => {
    expect((await proxy(pedir("/o/ABCDEFGHJKMN"))).status).not.toBe(503);
    expect((await proxy(pedir("/o/ABCDEFGHJKMN/pdf"))).status).not.toBe(503);
  });
});
