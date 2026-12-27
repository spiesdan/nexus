import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({
  signInWithPassword: vi.fn(),
  authRateLimited: vi.fn(async () => false),
  contaBloqueadaPorFalhas: vi.fn(async () => false),
  registrarFalhaDeLogin: vi.fn(async () => undefined),
}));
const { signInWithPassword, authRateLimited, contaBloqueadaPorFalhas, registrarFalhaDeLogin } = mocks;

vi.mock("@/lib/supabase/server", () => ({
  createClient: vi.fn(async () => ({
    auth: {
      signInWithPassword: mocks.signInWithPassword,
      mfa: { listFactors: vi.fn(async () => ({ data: { totp: [] } })) },
    },
  })),
}));

vi.mock("@/lib/auth/rate-limit", () => ({
  authRateLimited: mocks.authRateLimited,
  contaBloqueadaPorFalhas: mocks.contaBloqueadaPorFalhas,
  registrarFalhaDeLogin: mocks.registrarFalhaDeLogin,
  AUTH_LIMITS: { login: { ip: 60, id: 5, windowSec: 300 } },
}));

vi.mock("@/lib/audit", () => ({
  audit: vi.fn(async () => undefined),
  hashEmail: (e: string) => `hash:${e.length}`,
}));

import { POST } from "@/app/api/v1/auth/login/route";
import { PISO_RESPOSTA_FALHA_MS } from "@/lib/auth/login-console-http";

function requisicaoLogin(corpo: unknown): NextRequest {
  return new NextRequest("http://localhost/api/v1/auth/login", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(corpo),
  });
}

const SENHA_ERRADA_SINTETICA = "SenhaErradaSintetica-G2-2026";
const SENHA_VALIDA_SINTETICA = "senha-valida-sintetica";

const EMAILS = [
  "manager-a@example.invalid",
  "manager-b@example.invalid",
  "manager-suspensa@example.invalid",
  "auth11-inexistente@example.invalid",
];

describe("POST /api/v1/auth/login (ADV-AUTH-11)", () => {
  beforeEach(() => {
    signInWithPassword.mockReset();
    signInWithPassword.mockResolvedValue({
      data: { user: null },
      error: { message: "Invalid login credentials" },
    });
    authRateLimited.mockResolvedValue(false);
    contaBloqueadaPorFalhas.mockResolvedValue(false);
    registrarFalhaDeLogin.mockClear();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("credencial errada responde 401 uniforme para existente A/B/SUSPENSA e inexistente", async () => {
    const respostas = [] as Array<{ status: number; texto: string; cc: string | null }>;
    for (const email of EMAILS) {
      const resp = await POST(requisicaoLogin({ email, password: SENHA_ERRADA_SINTETICA }));
      const texto = await resp.text();
      respostas.push({ status: resp.status, texto, cc: resp.headers.get("cache-control") });
    }
    const corpos = new Set(respostas.map((r) => r.texto));
    expect(corpos.size).toBe(1);
    for (const r of respostas) {
      expect(r.status).toBe(401);
      expect(r.cc).toContain("no-store");
      const doc = JSON.parse(r.texto) as { error: { code: string; message: string } };
      expect(Object.keys(doc)).toEqual(["error"]);
      expect(doc.error.code).toBe("invalid_credentials");
      expect(r.texto).not.toContain("@");
      expect(r.texto).not.toContain("exs_");
      expect(r.texto).not.toContain("SenhaErradaSintetica");
    }
    expect(registrarFalhaDeLogin).toHaveBeenCalledTimes(EMAILS.length);
  });

  it("aplica o piso de tempo em falha (não devolve antes de PISO_RESPOSTA_FALHA_MS)", async () => {
    const inicio = performance.now();
    const resp = await POST(requisicaoLogin({ email: EMAILS[3], password: SENHA_ERRADA_SINTETICA }));
    const decorrido = performance.now() - inicio;
    expect(resp.status).toBe(401);
    expect(decorrido).toBeGreaterThanOrEqual(PISO_RESPOSTA_FALHA_MS - 15);
  });

  it("campo extra no corpo é rejeitado (422) sem chamar o GoTrue", async () => {
    const resp = await POST(
      requisicaoLogin({ email: EMAILS[0], password: SENHA_ERRADA_SINTETICA, organization_id: "x" }),
    );
    expect(resp.status).toBe(422);
    expect(signInWithPassword).not.toHaveBeenCalled();
  });

  it("sucesso sem MFA devolve 200 com user_id e no-store", async () => {
    signInWithPassword.mockResolvedValue({
      data: { user: { id: "e0000000-0000-4000-8000-0000000000a1" } },
      error: null,
    });
    const resp = await POST(requisicaoLogin({ email: EMAILS[0], password: SENHA_VALIDA_SINTETICA }));
    expect(resp.status).toBe(200);
    expect(resp.headers.get("cache-control")).toContain("no-store");
    const doc = (await resp.json()) as { data: { user_id: string } };
    expect(doc.data.user_id).toBe("e0000000-0000-4000-8000-0000000000a1");
  });
});
