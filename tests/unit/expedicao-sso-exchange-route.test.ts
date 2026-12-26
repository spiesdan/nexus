import { generateKeyPairSync } from "node:crypto";

import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * POST /api/internal/expedicao/sso/exchange — troca interna do SSO (P1, A-03).
 *
 * Cobre: segredo de serviço dedicado (ausente/errado → 401; não configurado/
 * curto → 503, sem cair para INTERNAL_SECRET); corpo só `{assertion}` (campo
 * extra de org/company no body → 422); asserção alg none/expirada/adulterada/
 * kid desconhecido → 401 uniforme auditado sem token; claims conferidos contra
 * o banco (company divergente/inativa, membro ausente/revogado/papel divergente
 * → 401); anti-replay jti (2º uso → 401, sem token nem sessão nova); sucesso
 * grava só o hash do token na sessão, devolve token curto ao chamador de
 * serviço com no-store, audita ator/org/request id sem token/asserção/jti e
 * nunca loga segredo; 429 com rate limit; erro de banco → 500 sem token.
 */
const ORG_A = "0e0399dd-0000-4000-8000-0000000000a1";
const ORG_B = "0e0399dd-0000-4000-8000-0000000000b1";
const USER_A = "0e0399dd-1111-4000-8000-0000000000a1";
const COMPANY_A = "0e0399dd-2222-4000-8000-0000000000a1";
const COMPANY_B = "0e0399dd-2222-4000-8000-0000000000b1";
const SEGREDO = "segredo-servico-sso-sintetico-de-teste-0001-abcdef";
const { privateKey: CHAVE_PRIVADA } = generateKeyPairSync("ed25519");
const PEM = CHAVE_PRIVADA.export({ type: "pkcs8", format: "pem" }).toString();

const mocks = vi.hoisted(() => ({
  conexao: null as { company_uuid: string; ativa: boolean } | null,
  conexaoErro: null as { code?: string } | null,
  membro: null as { role: string; accepted_at: string | null; revoked_at: string | null } | null,
  membroErro: null as { code?: string } | null,
  replays: [] as Array<Record<string, unknown>>,
  sessoes: [] as Array<Record<string, unknown>>,
  replayErro: null as { code?: string } | null,
  sessaoErro: null as { code?: string } | null,
  audits: [] as Array<Record<string, unknown>>,
  bloqueado: false,
  rateCalls: [] as Array<{
    action: string;
    identifier: string | null;
    limits: Record<string, unknown>;
  }>,
  rateLimitHandler: null as null | ((call: {
    action: string;
    identifier: string | null;
    limits: Record<string, unknown>;
  }) => boolean),
}));

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (table: string) => {
      const q: {
        table: string;
        filtros: Record<string, unknown>;
        insertRow: Record<string, unknown> | null;
      } = { table, filtros: {}, insertRow: null };
      const builder = {
        select: () => builder,
        eq: (col: string, valor: unknown) => {
          q.filtros[col] = valor;
          return builder;
        },
        insert: (row: Record<string, unknown>) => {
          q.insertRow = row;
          return builder;
        },
        maybeSingle: async () => {
          if (q.insertRow) {
            if (table === "expedicao_sso_replay") {
              if (mocks.replayErro) return { data: null, error: mocks.replayErro };
              if (mocks.replays.some((r) => r.jti === q.insertRow!.jti)) {
                return { data: null, error: { code: "23505", message: "duplicate key" } };
              }
              const linha = { id: `replay-${mocks.replays.length + 1}`, ...q.insertRow };
              mocks.replays.push(linha);
              return { data: { id: linha.id }, error: null };
            }
            if (table === "expedicao_sso_sessoes") {
              if (mocks.sessaoErro) return { data: null, error: mocks.sessaoErro };
              const linha = { id: `sessao-${mocks.sessoes.length + 1}`, ...q.insertRow };
              mocks.sessoes.push(linha);
              return { data: { id: linha.id }, error: null };
            }
            return { data: null, error: null };
          }
          if (table === "expedicao_conexoes") {
            if (mocks.conexaoErro) return { data: null, error: mocks.conexaoErro };
            return { data: mocks.conexao, error: null };
          }
          if (table === "user_organizations") {
            if (mocks.membroErro) return { data: null, error: mocks.membroErro };
            return { data: mocks.membro, error: null };
          }
          return { data: null, error: null };
        },
      };
      return builder;
    },
  }),
}));

vi.mock("@/lib/audit", () => ({
  audit: vi.fn(async (entrada: Record<string, unknown>) => {
    mocks.audits.push(entrada);
  }),
}));

vi.mock("@/lib/auth/rate-limit", () => ({
  authRateLimited: vi.fn(
    async (action: string, identifier: string | null, limits: Record<string, unknown>) => {
      const call = { action, identifier, limits };
      mocks.rateCalls.push(call);
      return mocks.rateLimitHandler ? mocks.rateLimitHandler(call) : mocks.bloqueado;
    },
  ),
}));

function request(
  corpo: unknown,
  opts: {
    segredo?: string | null;
    contentType?: string;
    raw?: string;
    omitIp?: boolean;
  } = {},
) {
  const headers = new Headers({
    "content-type": opts.contentType ?? "application/json",
  });
  if (!opts.omitIp) headers.set("x-forwarded-for", "203.0.113.30");
  if (opts.segredo !== null) headers.set("x-internal-secret", opts.segredo ?? SEGREDO);
  return new NextRequest("https://app.invalid/api/internal/expedicao/sso/exchange", {
    method: "POST",
    headers,
    body: opts.raw ?? JSON.stringify(corpo),
  });
}

async function chamar(req: NextRequest) {
  const { POST } = await import("@/app/api/internal/expedicao/sso/exchange/route");
  return POST(req);
}

async function emitir(opts: {
  organizationId?: string;
  userId?: string;
  papelNexus?: string;
  companyUuid?: string;
  agora?: number;
} = {}) {
  const mod = await import("@/lib/expedicao-bff/sso");
  const emitida = mod.emitirAssercaoSso({
    organizationId: opts.organizationId ?? ORG_A,
    userId: opts.userId ?? USER_A,
    papelNexus: opts.papelNexus ?? "agent",
    companyUuid: opts.companyUuid ?? COMPANY_A,
    agora: opts.agora ?? Math.floor(Date.now() / 1000),
  });
  return { ...emitida, mod };
}

function contarAudit(action: string): number {
  return mocks.audits.filter((a) => a.action === action).length;
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.resetModules();
  vi.stubEnv("EXPEDICAO_SSO_JWT_KEYS", JSON.stringify({ v1: { alg: "EdDSA", private_key_pem: PEM } }));
  vi.stubEnv("EXPEDICAO_SSO_JWT_KID", "v1");
  vi.stubEnv("EXPEDICAO_SSO_SERVICE_SECRET", SEGREDO);
  mocks.conexao = { company_uuid: COMPANY_A, ativa: true };
  mocks.conexaoErro = null;
  mocks.membro = { role: "agent", accepted_at: "2026-01-01T00:00:00Z", revoked_at: null };
  mocks.membroErro = null;
  mocks.replays = [];
  mocks.sessoes = [];
  mocks.replayErro = null;
  mocks.sessaoErro = null;
  mocks.audits = [];
  mocks.bloqueado = false;
  mocks.rateCalls = [];
  mocks.rateLimitHandler = null;
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("auth de serviço e borda", () => {
  it("segredo ausente ou errado → 401 uniforme, sem sessão nem token", async () => {
    const { token } = await emitir();
    for (const segredo of [null, "segredo-errado-qualquer"]) {
      const res = await chamar(request({ assertion: token }, { segredo }));
      expect(res.status).toBe(401);
      expect(res.headers.get("cache-control")).toBe("no-store");
      expect(JSON.stringify(await res.json())).not.toContain("exs_");
    }
    expect(mocks.replays).toHaveLength(0);
    expect(mocks.sessoes).toHaveLength(0);
    expect(contarAudit("expedicao.sso_assertion_invalid")).toBe(2);
  });

  it("segredo de serviço não configurado ou curto → 503 fail-closed (não usa INTERNAL_SECRET)", async () => {
    vi.stubEnv("INTERNAL_SECRET", SEGREDO);
    vi.stubEnv("EXPEDICAO_SSO_SERVICE_SECRET", "curto");
    vi.resetModules();
    const { token } = await emitir();
    const res = await chamar(request({ assertion: token }, { segredo: SEGREDO }));
    expect(res.status).toBe(503);
    expect(mocks.sessoes).toHaveLength(0);
  });

  it("content-type inválido → 415; corpo grande → 413; JSON inválido → 400; campo extra de org → 422", async () => {
    const { token } = await emitir();
    expect((await chamar(request({ assertion: token }, { contentType: "text/plain" }))).status).toBe(415);
    expect(
      (await chamar(request(null, { raw: JSON.stringify({ assertion: token, x: "y".repeat(20000) }) })))
        .status,
    ).toBe(413);
    expect((await chamar(request(null, { raw: "{nao-json" }))).status).toBe(400);
    for (const extra of [
      { organization_id: ORG_B },
      { company_uuid: COMPANY_B },
      { role: "manager" },
      { scope: ["expedicao:manage"] },
    ]) {
      const res = await chamar(request({ assertion: token, ...extra }));
      expect(res.status).toBe(422);
    }
    expect(mocks.sessoes).toHaveLength(0);
  });

  it("rate limit → 429 com Retry-After", async () => {
    mocks.bloqueado = true;
    const res = await chamar(request({ assertion: "x".repeat(30) }));
    expect(res.status).toBe(429);
    expect(res.headers.get("retry-after")).toBe("60");
  });
});

describe("validação da asserção (negativos G2)", () => {
  it("alg none → 401 auditado sem token; audit não carrega a asserção", async () => {
    const { token, mod } = await emitir();
    const [, payload] = token.split(".");
    const claims = JSON.parse(Buffer.from(payload!, "base64url").toString("utf8"));
    const tokenNone = `${Buffer.from(JSON.stringify({ alg: "none", kid: "v1", typ: "JWT" })).toString("base64url")}.${payload}.AAAA`;
    expect(claims.iss).toBe("nexus");
    const res = await chamar(request({ assertion: tokenNone }));
    expect(res.status).toBe(401);
    const corpo = JSON.stringify(await res.json());
    expect(corpo).toContain("Asserção inválida.");
    expect(corpo).not.toContain("exs_");
    expect(contarAudit("expedicao.sso_assertion_invalid")).toBe(1);
    const auditado = JSON.stringify(mocks.audits);
    expect(auditado).not.toContain(token);
    expect(auditado).not.toContain(tokenNone);
    expect(auditado).not.toContain(claims.jti);
    expect(mod.SSO_TTL_MAX_SEGUNDOS).toBe(60);
  });

  it("asserção expirada (exp vencido) → 401 sem token", async () => {
    const { token } = await emitir({ agora: Math.floor(Date.now() / 1000) - 120 });
    const res = await chamar(request({ assertion: token }));
    expect(res.status).toBe(401);
    expect(mocks.replays).toHaveLength(0);
    expect(mocks.sessoes).toHaveLength(0);
  });

  it("claim trocado no payload sem reassinar → 401 assinatura inválida, zero efeito", async () => {
    const { token } = await emitir();
    const [h, p, s] = token.split(".") as [string, string, string];
    const claims = JSON.parse(Buffer.from(p, "base64url").toString("utf8"));
    const forjado = { ...claims, org_id: ORG_B, company_uuid: COMPANY_B, role: "manager" };
    const pNovo = Buffer.from(JSON.stringify(forjado)).toString("base64url");
    const res = await chamar(request({ assertion: `${h}.${pNovo}.${s}` }));
    expect(res.status).toBe(401);
    expect(mocks.replays).toHaveLength(0);
    expect(mocks.sessoes).toHaveLength(0);
    expect(mocks.audits.find((a) => a.action === "expedicao.sso_assertion_invalid")?.metadata).toMatchObject({
      motivo: "assinatura_invalida",
    });
  });

  it("kid desconhecido/antigo → 401 sem token", async () => {
    const { token } = await emitir();
    const [h, p, s] = token.split(".") as [string, string, string];
    const hNovo = Buffer.from(JSON.stringify({ alg: "EdDSA", kid: "kid-antigo", typ: "JWT" })).toString("base64url");
    const res = await chamar(request({ assertion: `${hNovo}.${p}.${s}` }));
    expect(res.status).toBe(401);
    expect(mocks.audits.find((a) => a.action === "expedicao.sso_assertion_invalid")?.metadata).toMatchObject({
      motivo: "kid_desconhecido",
    });
    expect(h.length).toBeGreaterThan(0);
  });
});

describe("claims conferidos contra o banco (nunca o body)", () => {
  it("company do claim divergente da conexão ou conexão inativa/ausente → 401 auditado", async () => {
    const { token } = await emitir({ companyUuid: COMPANY_B });
    const res = await chamar(request({ assertion: token }));
    expect(res.status).toBe(401);
    expect(contarAudit("expedicao.sso_claim_mismatch")).toBe(1);
    expect(mocks.replays).toHaveLength(0);

    mocks.audits = [];
    mocks.conexao = { company_uuid: COMPANY_A, ativa: false };
    const { token: token2 } = await emitir();
    expect((await chamar(request({ assertion: token2 }))).status).toBe(401);
    mocks.audits = [];
    mocks.conexao = null;
    const { token: token3 } = await emitir();
    expect((await chamar(request({ assertion: token3 }))).status).toBe(401);
  });

  it("membro ausente, não aceito, revogado ou com papel divergente → 401", async () => {
    for (const membro of [
      null,
      { role: "agent", accepted_at: null, revoked_at: null },
      { role: "agent", accepted_at: "2026-01-01T00:00:00Z", revoked_at: "2026-02-01T00:00:00Z" },
      { role: "viewer", accepted_at: "2026-01-01T00:00:00Z", revoked_at: null },
      { role: "manager", accepted_at: "2026-01-01T00:00:00Z", revoked_at: null },
    ]) {
      mocks.audits = [];
      mocks.membro = membro;
      const { token } = await emitir({ papelNexus: "agent" });
      const res = await chamar(request({ assertion: token }));
      expect(res.status).toBe(401);
      expect(contarAudit("expedicao.sso_claim_mismatch")).toBe(1);
    }
    expect(mocks.replays).toHaveLength(0);
    expect(mocks.sessoes).toHaveLength(0);
  });
});

describe("troca, anti-replay e auditoria", () => {
  it("asserção válida → 200 com token curto só do servidor, sessão gravada como hash e audit sem token", async () => {
    const { token, claims, mod } = await emitir();
    const res = await chamar(request({ assertion: token }));
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const body = await res.json();
    const sessaoToken = body.data.token as string;
    expect(sessaoToken).toMatch(/^exs_/);
    expect(body.data.token_type).toBe("expedicao_sessao");
    expect(body.data.expires_in).toBe(1200);

    expect(mocks.replays).toHaveLength(1);
    expect(mocks.replays[0]).toMatchObject({
      organization_id: ORG_A,
      jti: claims.jti,
      kid: "v1",
      subject: USER_A,
    });
    expect(mocks.sessoes).toHaveLength(1);
    expect(mocks.sessoes[0]).toMatchObject({
      organization_id: ORG_A,
      user_id: USER_A,
      papel: "agent",
      company_uuid: COMPANY_A,
      jti: claims.jti,
      kid: "v1",
    });
    expect(mocks.sessoes[0]!.token_hash).toBe(mod.hashTokenSessao(sessaoToken));
    expect(JSON.stringify(mocks.sessoes)).not.toContain(sessaoToken);

    const emitido = mocks.audits.find((a) => a.action === "expedicao.sso_token_emitido");
    expect(emitido).toMatchObject({
      organizationId: ORG_A,
      actorUserId: USER_A,
      resourceType: "expedicao_sso_sessoes",
    });
    expect(typeof emitido?.requestId).toBe("string");
    const auditado = JSON.stringify(mocks.audits);
    expect(auditado).not.toContain(sessaoToken);
    expect(auditado).not.toContain(token);
    expect(auditado).not.toContain(claims.jti);
  });

  it("replay da mesma asserção/jti → 401 sem token, sem sessão nova e auditado", async () => {
    const { token, claims } = await emitir();
    const primeira = await chamar(request({ assertion: token }));
    expect(primeira.status).toBe(200);
    const segunda = await chamar(request({ assertion: token }));
    expect(segunda.status).toBe(401);
    expect(JSON.stringify(await segunda.json())).not.toContain("exs_");
    expect(mocks.replays).toHaveLength(1);
    expect(mocks.sessoes).toHaveLength(1);
    expect(contarAudit("expedicao.sso_replay")).toBe(1);
    const auditReplay = mocks.audits.find((a) => a.action === "expedicao.sso_replay");
    expect(auditReplay?.organizationId).toBe(ORG_A);
    expect(JSON.stringify(auditReplay)).not.toContain(claims.jti);
    expect(JSON.stringify(auditReplay)).not.toContain(token);
  });

  it("erro de banco (conexão/replay/sessão) → 500 sem token", async () => {
    mocks.conexaoErro = { code: "XX000" };
    const a = await emitir();
    expect((await chamar(request({ assertion: a.token }))).status).toBe(500);

    mocks.conexaoErro = null;
    mocks.replayErro = { code: "XX000" };
    const b = await emitir();
    expect((await chamar(request({ assertion: b.token }))).status).toBe(500);

    mocks.replayErro = null;
    mocks.sessaoErro = { code: "XX000" };
    const c = await emitir();
    const res = await chamar(request({ assertion: c.token }));
    expect(res.status).toBe(500);
    expect(JSON.stringify(await res.json())).not.toContain("exs_");
  });
});

describe("F-1/F-6 do exchange (anti-flood e rotação de segredo)", () => {
  it("F-1: segredo inválido em excesso para ANTES de audit/DB/body (429, sem ler o JSON grande)", async () => {
    mocks.rateLimitHandler = (call) => call.action === "expedicao_sso_exchange_invalid";
    const res = await chamar(
      request(null, {
        segredo: "errado",
        raw: JSON.stringify({ assertion: "x".repeat(20000) }),
      }),
    );
    expect(res.status).toBe(429);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(mocks.rateCalls[0]?.action).toBe("expedicao_sso_exchange_invalid");
    expect(mocks.rateCalls[0]?.identifier).toMatch(/^hdr:[0-9a-f]{24}$/);
    expect(mocks.rateCalls[0]?.limits).toMatchObject({ ip: 120, id: 30, windowSec: 60 });
    expect(mocks.audits).toHaveLength(0);
    expect(mocks.sessoes).toHaveLength(0);
    expect(mocks.replays).toHaveLength(0);
  });

  it("F-1: rajada de segredo VÁLIDO é limitada pelo identificador real (org/sub), não pelo hash do segredo", async () => {
    const { token } = await emitir();
    mocks.rateLimitHandler = (call) =>
      call.action === "expedicao_sso_exchange" && String(call.identifier).startsWith("org:");
    const res = await chamar(request({ assertion: token }));
    expect(res.status).toBe(429);
    expect(mocks.audits).toHaveLength(0);
    expect(mocks.sessoes).toHaveLength(0);
    expect(mocks.replays).toHaveLength(0);
    const pre = mocks.rateCalls.find((c) => c.action === "expedicao_sso_exchange_pre");
    expect(pre?.identifier).toBeNull();
    const porChamador = mocks.rateCalls.find((c) => c.action === "expedicao_sso_exchange");
    expect(porChamador?.identifier).toBe(`org:${ORG_A}:sub:${USER_A}`);
    expect(porChamador?.limits).toMatchObject({ ip: 300, id: 120, windowSec: 60 });
    expect(mocks.rateCalls.some((c) => String(c.identifier).startsWith("hdr:"))).toBe(false);
  });

  it("F-1: rajada de segredo inválido SEM X-Forwarded-For para no balde agregado e limita a auditoria", async () => {
    const contagem = new Map<string, number>();
    mocks.rateLimitHandler = (call) => {
      const n = (contagem.get(call.action) ?? 0) + 1;
      contagem.set(call.action, n);
      // 1º e 2º inválidos passam; do 3º em diante o fallback agregado bloqueia.
      return call.action === "expedicao_sso_exchange_invalid_global" && n > 2;
    };
    const status: number[] = [];
    for (let i = 0; i < 4; i += 1) {
      const res = await chamar(request(null, { segredo: `segredo-errado-${i}`, omitIp: true }));
      status.push(res.status);
    }
    expect(status).toEqual([401, 401, 429, 429]);
    expect(mocks.audits).toHaveLength(2);
    expect(mocks.sessoes).toHaveLength(0);
    expect(mocks.replays).toHaveLength(0);
    const invalidos = mocks.rateCalls.filter((c) => c.action === "expedicao_sso_exchange_invalid");
    expect(invalidos[0]?.limits).toMatchObject({ ip: 120, id: 30, windowSec: 60 });
    expect(invalidos[0]?.identifier).toMatch(/^hdr:[0-9a-f]{24}$/);
    const globais = mocks.rateCalls.filter(
      (c) => c.action === "expedicao_sso_exchange_invalid_global",
    );
    expect(globais.length).toBeGreaterThan(0);
    expect(globais[0]?.limits).toMatchObject({ ip: 300, id: 120, windowSec: 60 });
  });

  it("F-1: balde de auditoria bloqueado → 401 sem linha de audit (não 1 audit por request)", async () => {
    mocks.rateLimitHandler = (call) => call.action === "expedicao_sso_exchange_invalid_audit";
    const res = await chamar(request({ assertion: "x" }, { segredo: "errado" }));
    expect(res.status).toBe(401);
    expect(mocks.audits).toHaveLength(0);
    const auditCall = mocks.rateCalls.find(
      (c) => c.action === "expedicao_sso_exchange_invalid_audit",
    );
    expect(auditCall?.limits).toMatchObject({ id: 10, windowSec: 60 });
  });

  it("F-6: par de segredos — atual+previous aceitos com asserções/jti distintos; previous/outro/INTERNAL_SECRET → 401; previous curto ou atual ausente → 503", async () => {
    const PREVIO = "segredo-anterior-sso-sintetico-de-teste-0002-xyz";
    const a = await emitir();
    const b = await emitir();
    expect(a.claims.jti).not.toBe(b.claims.jti);
    vi.stubEnv("EXPEDICAO_SSO_SERVICE_SECRET_PREVIOUS", PREVIO);
    vi.stubEnv("INTERNAL_SECRET", "segredo-interno-que-nao-vale-no-exchange-0001");
    vi.resetModules();
    const resAtual = await chamar(request({ assertion: a.token }));
    expect(resAtual.status).toBe(200);
    vi.resetModules();
    const resPrev = await chamar(request({ assertion: b.token }, { segredo: PREVIO }));
    expect(resPrev.status).toBe(200);
    vi.resetModules();
    const resErrado = await chamar(
      request({ assertion: (await emitir()).token }, { segredo: "outro-segredo-que-nao-e-o-atual-nem-previous" }),
    );
    expect(resErrado.status).toBe(401);
    vi.resetModules();
    const resInternal = await chamar(
      request({ assertion: (await emitir()).token }, { segredo: "segredo-interno-que-nao-vale-no-exchange-0001" }),
    );
    expect(resInternal.status).toBe(401);

    // previous curto = configuração inválida (fail-closed), mesmo com atual válido.
    vi.stubEnv("EXPEDICAO_SSO_SERVICE_SECRET_PREVIOUS", "curto");
    vi.resetModules();
    expect((await chamar(request({ assertion: (await emitir()).token }))).status).toBe(503);

    // atual ausente/<32 = 503 mesmo com previous válido (previous nunca substitui o atual).
    vi.stubEnv("EXPEDICAO_SSO_SERVICE_SECRET", "");
    vi.stubEnv("EXPEDICAO_SSO_SERVICE_SECRET_PREVIOUS", PREVIO);
    vi.resetModules();
    expect(
      (await chamar(request({ assertion: (await emitir()).token }, { segredo: PREVIO }))).status,
    ).toBe(503);

    // previous ausente: só o atual vale (valor estilo previous é 401).
    vi.stubEnv("EXPEDICAO_SSO_SERVICE_SECRET", SEGREDO);
    vi.stubEnv("EXPEDICAO_SSO_SERVICE_SECRET_PREVIOUS", "");
    vi.resetModules();
    expect((await chamar(request({ assertion: (await emitir()).token }))).status).toBe(200);
    vi.resetModules();
    expect(
      (await chamar(request({ assertion: (await emitir()).token }, { segredo: PREVIO }))).status,
    ).toBe(401);
  });
});
