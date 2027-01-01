/* eslint-disable @typescript-eslint/no-explicit-any -- transporte/rate/conexão mockados (teste) */
import { createHmac } from "node:crypto";

import { NextRequest, NextResponse } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const estado = vi.hoisted(() => ({
  conexao: {
    organizationId: "org-1",
    companyUuid: "comp-1",
    origemUrl: "https://zona.example.invalid",
    credencial: "cred-sintetica",
  },
  erroConexao: false,
  chamadas: [] as Array<any>,
  resposta: {
    status: 200,
    json: { data: { id: "x" } } as unknown,
    headers: {} as Record<string, string>,
    bytes: Buffer.from("{}") as Buffer,
  },
  rate: {
    allowed: true,
    lanca: false,
    chamadas: [] as Array<{ bucket: string; limit: number; window: number }>,
  },
  authOk: false,
}));

vi.mock("@/lib/expedicao-bff/console-auth", () => ({
  autenticarConsole: async () =>
    estado.authOk
      ? ({
          ok: true,
          sessao: {
            id: "ses-1",
            organizationId: "org-1",
            companyUuid: "comp-1",
            userId: "0a000000-0000-4000-8000-0000000000f1",
            papel: "manager",
            scope: ["expedicao:read", "expedicao:manage"],
            expiraEm: "2027-01-01T18:00:00Z",
            jti: "jti-1",
          },
          usuario: { id: "0a000000-0000-4000-8000-0000000000f1" },
          requestId: "req-guard-mock",
        } as any)
      : ({
          ok: false,
          response: NextResponse.json(
            { error: { code: "unauthenticated", message: "Sessão ausente." } },
            { status: 401 },
          ),
        } as any),
}));

vi.mock("@/lib/expedicao-bff/cliente-zona", async (importOriginal) => {
  const real = (await importOriginal()) as Record<string, unknown>;
  return {
    ...real,
    carregarConexaoOrg: async () => {
      if (estado.erroConexao) throw new Error("sem conexao");
      return estado.conexao;
    },
    criarClienteZona: async () => ({
      origem: "https://zona.example.invalid",
      requisitar: async (req: any) => {
        estado.chamadas.push(req);
        return estado.resposta;
      },
    }),
  };
});

vi.mock("@/lib/ai/dispatcher/rate-limit", async (importOriginal) => {
  const real = (await importOriginal()) as Record<string, unknown>;
  return {
    ...real,
    checkRateLimit: async (bucket: string, limit: number, window: number) => {
      estado.rate.chamadas.push({ bucket, limit, window });
      if (estado.rate.lanca) throw new Error("store fora");
      return { allowed: estado.rate.allowed, count: 1, limit, window_sec: window };
    },
    rateLimitBackend: () => ({ backend: "redis", motivo: null, desde: null }),
  };
});

import {
  erroP4204,
  executarRotaP4204,
  lerCorpoP4204,
  lerQueryP4204,
  P4204_HEADERS,
  respostaErroGuardP4204,
  validarIdempotencyKeyP4204,
  validarSemanalDisponibilidadeP4204,
} from "@/lib/expedicao-bff/p4-2-04-http";
import { P4204IndisponivelError, P4204MuitasRequisicoesError } from "@/lib/expedicao-bff/p4-2-04-erros";
import {
  canonicalP4204,
  chamarZonaP4204,
  consumirLimiteP4204,
  criarTurnoP4204,
  gerarHeadersP4204,
  obterTurnoP4204,
  P4204_DOM_HMAC,
  P4204_DOM_RATE,
  queryCanonicaP4204,
  segredoHmacP4204,
  segredoRateCruP4204,
} from "@/lib/expedicao-bff/p4-2-04-turnos";

const S = {
  organizationId: "org-1",
  companyUuid: "comp-1",
  userId: "0A000000-0000-4000-8000-0000000000F1",
};
const SECRET = "s".repeat(40);

function dm(base: string) {
  return createHmac("sha256", base).update(P4204_DOM_HMAC, "utf8").digest();
}

describe("P4.2-04 serviço BFF (p4204-v1)", () => {
  beforeEach(() => {
    estado.conexao.credencial = "cred-sintetica";
    estado.erroConexao = false;
    estado.chamadas.length = 0;
    estado.resposta = { status: 200, json: { data: { id: "x" } }, headers: {}, bytes: Buffer.from("{}") };
    estado.rate.allowed = true;
    estado.rate.lanca = false;
    estado.rate.chamadas.length = 0;
    estado.authOk = false;
    process.env.EXPEDICAO_P4204_BFF_SECRET = SECRET;
    delete process.env.EXPEDICAO_P4204_BFF_SECRET_PREVIOUS;
    delete process.env.EXPEDICAO_P4204_RATE_SECRET;
  });
  afterEach(() => {
    delete process.env.EXPEDICAO_P4204_BFF_SECRET;
    delete process.env.EXPEDICAO_P4204_BFF_SECRET_PREVIOUS;
    delete process.env.EXPEDICAO_P4204_RATE_SECRET;
  });

  it("canonical exato, query em ordem ASCII e ator minúsculo", () => {
    const { qs, queryOrdenada } = queryCanonicaP4204({ de: "2027-01-01", ate: "2027-01-02" });
    expect(qs).toBe("?ate=2027-01-02&de=2027-01-01");
    expect(Object.keys(queryOrdenada)).toEqual(["ate", "de"]);
    const target = `/v1/expedicao/turnos${qs}`;
    const canon = canonicalP4204("get", target, "", 1700000000, "nonce-sintetico-0001", "usuario:0a000000-0000-4000-8000-0000000000f1");
    expect(canon).toBe(
      `GET\n${target}\n` +
        "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855" +
        "\n1700000000\nnonce-sintetico-0001\nusuario:0a000000-0000-4000-8000-0000000000f1",
    );
    const h = gerarHeadersP4204(S, "GET", target, "", { nonce: "nonce-sintetico-0001", agora: 1700000000 });
    const v1 = createHmac("sha256", dm(SECRET)).update(canon, "utf8").digest("hex");
    expect(h["x-expedicao-p4204"]).toBe(`t=1700000000,n=nonce-sintetico-0001,v1=${v1}`);
    expect(h["x-expedicao-p4204-ator"]).toBe("usuario:0a000000-0000-4000-8000-0000000000f1");
    expect(() => queryCanonicaP4204({ de: "2027 01" })).toThrow(P4204IndisponivelError);
    expect(() => gerarHeadersP4204({ userId: "nao-uuid" }, "GET", target, "", {})).toThrow(P4204IndisponivelError);
  });

  it("C-04: fallback unsigned só com variável ausente; presente curta/inválida -> 503", () => {
    delete process.env.EXPEDICAO_P4204_BFF_SECRET;
    expect(segredoHmacP4204()).toBeNull();
    process.env.EXPEDICAO_P4204_BFF_SECRET = "curta";
    expect(() => segredoHmacP4204()).toThrow(P4204IndisponivelError);
    process.env.EXPEDICAO_P4204_BFF_SECRET = SECRET;
    process.env.EXPEDICAO_P4204_BFF_SECRET_PREVIOUS = "x".repeat(10);
    expect(() => segredoHmacP4204()).toThrow(P4204IndisponivelError);
    delete process.env.EXPEDICAO_P4204_BFF_SECRET_PREVIOUS;
    expect(segredoHmacP4204()).toBe(SECRET);
  });

  it("C-05: rate usa segredo dedicado com domínio; fallback só ausente para BFF_SECRET; sem segredo -> 503", () => {
    process.env.EXPEDICAO_P4204_RATE_SECRET = "r".repeat(40);
    expect(segredoRateCruP4204()).toBe("r".repeat(40));
    process.env.EXPEDICAO_P4204_RATE_SECRET = "curto";
    expect(() => segredoRateCruP4204()).toThrow(P4204IndisponivelError);
    delete process.env.EXPEDICAO_P4204_RATE_SECRET;
    expect(segredoRateCruP4204()).toBe(SECRET);
    process.env.EXPEDICAO_P4204_BFF_SECRET = "curto";
    expect(() => segredoRateCruP4204()).toThrow(P4204IndisponivelError);
    delete process.env.EXPEDICAO_P4204_BFF_SECRET;
    expect(() => segredoRateCruP4204()).toThrow(P4204IndisponivelError);
    // domínios distintos
    expect(createHmac("sha256", dm(SECRET)).update(P4204_DOM_RATE).digest("hex")).not.toBe(
      createHmac("sha256", dm(SECRET)).update(P4204_DOM_HMAC).digest("hex"),
    );
  });

  it("chamarZonaP4204: credencial da org + HMAC/ator + query ordenada + bodyBruto assinado + Idempotency-Key", async () => {
    estado.resposta = { status: 201, json: { data: { id: "t1" } }, headers: {}, bytes: Buffer.from("{}") };
    const body = { motorista_id: "0a000000-0000-4000-8000-0000000000a1", inicio_em: "2027-01-05T12:00:00Z" };
    const r = await criarTurnoP4204(S, body, "idem-chave-0001");
    expect(r).toEqual({ status: 201, data: { id: "t1" } });
    expect(estado.chamadas).toHaveLength(1);
    const req = estado.chamadas[0];
    expect(req.method).toBe("POST");
    expect(req.caminho).toBe("/v1/expedicao/turnos");
    expect(req.headers.authorization).toBe("Bearer cred-sintetica");
    expect(req.headers["idempotency-key"]).toBe("idem-chave-0001");
    expect(req.bodyBruto).toBe(JSON.stringify(body));
    expect(req.headers["x-expedicao-p4204-ator"]).toBe("usuario:0a000000-0000-4000-8000-0000000000f1");
    const m = /^t=(\d+),n=([A-Za-z0-9_-]{16,128}),v1=([0-9a-f]{64})$/.exec(req.headers["x-expedicao-p4204"]);
    expect(m).not.toBeNull();
    const canon = canonicalP4204(
      "POST",
      "/v1/expedicao/turnos",
      req.bodyBruto,
      Number(m![1]),
      m![2]!,
      req.headers["x-expedicao-p4204-ator"],
    );
    expect(m![3]).toBe(createHmac("sha256", dm(SECRET)).update(canon, "utf8").digest("hex"));
    expect(req.timeoutMs).toBe(8000);
    expect(req.maxBytes).toBe(2 * 1024 * 1024);
  });

  it("fallback unsigned só com variável ausente (não envia HMAC, mas envia Bearer)", async () => {
    delete process.env.EXPEDICAO_P4204_BFF_SECRET;
    await chamarZonaP4204(S, { method: "GET", caminho: "/v1/expedicao/turnos", query: { limite: "10" } });
    const req = estado.chamadas[0];
    expect(req.headers.authorization).toBe("Bearer cred-sintetica");
    expect(req.headers["x-expedicao-p4204"]).toBeUndefined();
    expect(req.headers["x-expedicao-p4204-ator"]).toBeUndefined();
    process.env.EXPEDICAO_P4204_BFF_SECRET = "curto";
    await expect(chamarZonaP4204(S, { method: "GET", caminho: "/v1/expedicao/turnos" })).rejects.toBeInstanceOf(
      P4204IndisponivelError,
    );
    expect(estado.chamadas).toHaveLength(1);
  });

  it("respostas da zona: 4xx preservado, 429 com Retry-After, replay repassado, 401/envelope estranho -> 503", async () => {
    estado.resposta = { status: 409, json: { error: "Conflito.", codigo: "turno_sobreposto" }, headers: {}, bytes: Buffer.from("{}") };
    await expect(obterTurnoP4204(S, "0a000000-0000-4000-8000-0000000000a1")).rejects.toMatchObject({
      status: 409,
      corpo: { error: "Conflito.", codigo: "turno_sobreposto" },
    });
    estado.resposta = { status: 429, json: { error: "Muitas requisições.", codigo: "muitas_requisicoes" }, headers: { "retry-after": "17" }, bytes: Buffer.from("{}") };
    await expect(chamarZonaP4204(S, { method: "GET", caminho: "/v1/expedicao/turnos" })).rejects.toMatchObject({
      retryAfterSec: 17,
    });
    estado.resposta = { status: 201, json: { data: { id: "x" } }, headers: { "idempotency-replayed": "true" }, bytes: Buffer.from("{}") };
    const rep = await chamarZonaP4204(S, { method: "GET", caminho: "/v1/expedicao/turnos" });
    expect(rep.replayed).toBe(true);
    for (const resp of [
      { status: 401, json: { error: "Não autorizado.", codigo: "nao_autorizado" } },
      { status: 403, json: { error: "x", codigo: "credencial_nao_permitida" } },
      { status: 503, json: { error: "x", codigo: "indisponivel" } },
      { status: 200, json: { ok: true } },
      { status: 200, json: { data: 1, extra: 2 } },
      { status: 302, json: {} },
    ]) {
      estado.resposta = { ...resp, headers: {}, bytes: Buffer.from("{}") };
      await expect(chamarZonaP4204(S, { method: "GET", caminho: "/v1/expedicao/turnos" })).rejects.toBeInstanceOf(
        P4204IndisponivelError,
      );
    }
    estado.resposta = { status: 204, json: null, headers: {}, bytes: Buffer.alloc(0) };
    expect(await chamarZonaP4204(S, { method: "DELETE", caminho: "/v1/expedicao/turnos/intervalos/0a000000-0000-4000-8000-0000000000a1" })).toEqual({ status: 204 });
    estado.erroConexao = true;
    await expect(chamarZonaP4204(S, { method: "GET", caminho: "/v1/expedicao/turnos" })).rejects.toBeInstanceOf(
      P4204IndisponivelError,
    );
  });

  it("id malformado no path -> 404 uniforme sem chamar a zona", async () => {
    await expect(obterTurnoP4204(S, "nao-uuid")).rejects.toMatchObject({
      status: 404,
      corpo: { error: "Não encontrado.", codigo: "nao_encontrado" },
    });
    expect(estado.chamadas).toHaveLength(0);
  });

  it("C-13: rate BFF por HMAC de sessão/org (sem uuid cru), limites 240/600 e 60/120, 429 e 503 fail-closed", async () => {
    await consumirLimiteP4204(S, false);
    await consumirLimiteP4204(S, true);
    expect(estado.rate.chamadas.map((c) => c.limit)).toEqual([240, 600, 60, 120]);
    for (const c of estado.rate.chamadas) {
      expect(c.window).toBe(60);
      expect(c.bucket.startsWith("exp:bff:p4204:")).toBe(true);
      expect(c.bucket).not.toContain(S.userId.toLowerCase());
      expect(c.bucket).not.toContain(S.companyUuid);
      expect(c.bucket).not.toContain(SECRET);
    }
    expect(estado.rate.chamadas[0]!.bucket.startsWith("exp:bff:p4204:r:")).toBe(true);
    expect(estado.rate.chamadas[2]!.bucket.startsWith("exp:bff:p4204:w:")).toBe(true);
    expect(createHmac("sha256", dm(SECRET)).update(P4204_DOM_RATE).digest("hex")).toHaveLength(64);
    estado.rate.allowed = false;
    await expect(consumirLimiteP4204(S, false)).rejects.toBeInstanceOf(P4204MuitasRequisicoesError);
    estado.rate.allowed = true;
    estado.rate.lanca = true;
    await expect(consumirLimiteP4204(S, false)).rejects.toBeInstanceOf(P4204IndisponivelError);
  });

  it("HTTP: query estrita, corpo estrito, Idempotency-Key e guard/conversão de erros", async () => {
    const req = (u: string) => new NextRequest(u);
    const base = "https://console.example.invalid/api/v1/expedicao/turnos";
    expect(lerQueryP4204(req(`${base}?de=2027-01-01&limite=10`), "r1", ["de", "limite"]).ok).toBe(true);
    for (const qs of ["LIMITE=1", "limite=1&limite=2", "timezone=UTC", "company_uuid=x", "extra=1", ""]) {
      if (qs === "") continue;
      const r = lerQueryP4204(req(`${base}?${qs}`), "r1", ["de", "limite"]);
      expect(r.ok, qs).toBe(false);
      if (!r.ok) expect(r.response.status, qs).toBe(400);
    }
    const mal = lerQueryP4204(req(`${base}?de=01/01/2027`), "r1", ["de"]);
    expect(mal.ok).toBe(false);
    if (!mal.ok) expect(mal.response.status).toBe(422);

    const okBody = lerCorpoP4204('{"semanal":[]}', "application/json", "r1", ["semanal"], false);
    expect(okBody.ok).toBe(true);
    expect(lerCorpoP4204("", "application/json", "r1", [], true)).toMatchObject({ ok: true, corpo: {} });
    const casos: Array<[string, string, boolean, number]> = [
      ["", "application/json", false, 400],
      ["", "text/plain", false, 415],
      ["{", "application/json", false, 400],
      ["[]", "application/json", false, 422],
      ["null", "application/json", false, 422],
      ['{"semanal":[],"timezone":"UTC"}', "application/json", false, 422],
      ['{"__proto__":{"x":1}}', "application/json", false, 422],
      ['{"semanal":[{"constructor":{"x":1}}]}', "application/json", false, 422],
      ['{"company_uuid":"x"}', "application/json", false, 422],
      ['{"semanal":[]}', "text/plain", false, 415],
    ];
    for (const [raw, ct, vazio, status] of casos) {
      const r = lerCorpoP4204(raw, ct, "r1", ["semanal"], vazio);
      expect(r.ok, raw).toBe(false);
      if (!r.ok) expect(r.response.status, raw).toBe(status);
    }
    const tenant = lerCorpoP4204('{"company_uuid":"x"}', "application/json", "r1", ["semanal"], false);
    if (!tenant.ok) expect((tenant.response as any).status).toBe(422);
    const grande = JSON.stringify({ x: "a".repeat(17000) });
    const rg = lerCorpoP4204(grande, "application/json", "r1", ["x"], false);
    expect(rg.ok).toBe(false);
    if (!rg.ok) expect(rg.response.status).toBe(413);

    const semKey = validarIdempotencyKeyP4204(req(base), "r1");
    expect(semKey.ok).toBe(false);
    if (!semKey.ok) expect(semKey.response.status).toBe(422);
    const reqKey = (v: string) => {
      const r = new NextRequest(base, { headers: { "idempotency-key": v } });
      return validarIdempotencyKeyP4204(r, "r1");
    };
    expect(reqKey("idem-chave-0001")).toEqual({ ok: true, key: "idem-chave-0001" });
    expect(reqKey("curta").ok).toBe(false);

    const erro = erroP4204("nao_encontrado", "Não encontrado.", 404, "r1");
    expect(erro.status).toBe(404);
    for (const [k, v] of Object.entries(P4204_HEADERS)) expect(erro.headers.get(k)).toBe(v);
    expect(erro.headers.get("x-request-id")).toBe("r1");
    const limite = erroP4204("muitas_requisicoes", "Muitas requisições.", 429, "r1", { retryAfterSec: 17 });
    expect(limite.headers.get("retry-after")).toBe("17");

    const guard = NextResponse.json({ error: { code: "forbidden_role", message: "Papel sem permissão." } }, { status: 403 });
    const conv = await respostaErroGuardP4204(guard, "r2");
    expect(conv.status).toBe(403);
    expect(conv.headers.get("cache-control")).toBe("no-store, private");
    expect(await conv.json()).toEqual({ error: "Papel sem permissão.", codigo: "forbidden_role" });
    const guard503 = await respostaErroGuardP4204(NextResponse.json({ error: { code: "x", message: "y" } }, { status: 503 }), "r3");
    expect(guard503.status).toBe(503);
    expect(await guard503.json()).toEqual({ error: "Turnos indisponível.", codigo: "indisponivel" });
  });

  it("executarRotaP4204: DELETE sem corpo (sem Content-Type) segue o fluxo e exige Idempotency-Key; corpo não vazio -> 400 antes da zona", async () => {
    estado.authOk = true;
    const base = "https://console.example.invalid/api/v1/expedicao/turnos/intervalos/0a000000-0000-4000-8000-0000000000a1";
    const cfg = { escopo: "expedicao:manage" as const, mutacao: true, semCorpo: true };
    const entradas: any[] = [];
    const chamar = async (_s: any, entrada: any) => {
      entradas.push(entrada);
      return { status: 204 as const };
    };

    // DELETE vazio, sem Content-Type e sem Idempotency-Key -> 422 (não 415)
    const semKey = await executarRotaP4204(new NextRequest(base, { method: "DELETE" }), cfg, chamar);
    expect(semKey.status).toBe(422);
    expect(await semKey.json()).toMatchObject({ codigo: "idempotency_key_invalida" });
    expect(entradas).toHaveLength(0);

    // DELETE vazio com Idempotency-Key (sem Content-Type) -> 204 e chama a zona
    const ok = await executarRotaP4204(
      new NextRequest(base, { method: "DELETE", headers: { "idempotency-key": "idem-delete-0001" } }),
      cfg,
      chamar,
    );
    expect(ok.status).toBe(204);
    expect(ok.headers.get("cache-control")).toBe("no-store, private");
    expect(ok.headers.get("x-request-id")).toBeTruthy();
    expect(entradas).toHaveLength(1);
    expect(entradas[0].idem).toBe("idem-delete-0001");
    expect(entradas[0].body).toEqual({});
    expect(entradas[0].rawBody).toBe("");

    // DELETE com Content-Type JSON e corpo vazio -> também 204 (vazio segue fluxo)
    const okJsonVazio = await executarRotaP4204(
      new NextRequest(base, {
        method: "DELETE",
        headers: { "idempotency-key": "idem-delete-0002", "content-type": "application/json" },
      }),
      cfg,
      chamar,
    );
    expect(okJsonVazio.status).toBe(204);
    expect(entradas).toHaveLength(2);

    // DELETE com corpo ({}) -> 400 invalid_request antes da zona (sem 415)
    for (const ct of [undefined, "application/json", "text/plain"]) {
      const h: Record<string, string> = { "idempotency-key": "idem-delete-0003" };
      if (ct) h["content-type"] = ct;
      const comCorpo = await executarRotaP4204(
        new NextRequest(base, { method: "DELETE", headers: h, body: "{}" }),
        cfg,
        chamar,
      );
      expect(comCorpo.status, String(ct)).toBe(400);
      expect(await comCorpo.json()).toMatchObject({ codigo: "invalid_request" });
      expect(entradas).toHaveLength(2);
    }
  });

  it("executarRotaP4204: GET com corpo -> 400; sem corpo -> 200 repassando meta (timezone)", async () => {
    estado.authOk = true;
    const base = "https://console.example.invalid/api/v1/expedicao/turnos";
    const cfg = { escopo: "expedicao:read" as const, query: ["limite"] as const };
    const meta = { limite: 50, cursor: null, tem_mais: false, timezone: "America/Sao_Paulo" };
    const chamar = async () => ({ status: 200 as const, data: [], meta });

    const reqGetCorpo = new NextRequest(base, { method: "GET" });
    vi.spyOn(reqGetCorpo, "text").mockResolvedValue("{}");
    const comCorpo = await executarRotaP4204(reqGetCorpo, cfg, chamar as any);
    expect(comCorpo.status).toBe(400);
    expect(await comCorpo.json()).toMatchObject({ codigo: "invalid_request" });

    const ok = await executarRotaP4204(new NextRequest(`${base}?limite=10`, { method: "GET" }), cfg, chamar as any);
    expect(ok.status).toBe(200);
    expect(ok.headers.get("cache-control")).toBe("no-store, private");
    expect(await ok.json()).toEqual({ data: [], meta });
  });

  it("C-11/BLOQ-2: PUT disponibilidade valida `semanal`/WeekdayHours aninhados no BFF (chaves exatas, tipos) antes da zona", () => {
    const semana = (): Array<{
      day: number;
      available: boolean | null;
      from: string | null;
      to: string | null;
    }> =>
      [1, 2, 3, 4, 5, 6, 7].map((day) => ({ day, available: false, from: null, to: null }));
    expect(validarSemanalDisponibilidadeP4204({ semanal: semana() })).toEqual({});
    const comHorario = semana();
    comHorario[0] = { day: 1, available: true, from: "08:00", to: "17:00" };
    expect(validarSemanalDisponibilidadeP4204({ semanal: comHorario })).toEqual({});

    const extra = semana();
    (extra[0] as Record<string, unknown>).extra = 1;
    expect(validarSemanalDisponibilidadeP4204({ semanal: extra })).toMatchObject({
      "semanal[0].extra": "Chave desconhecida.",
    });

    const comTimezone = semana();
    (comTimezone[0] as Record<string, unknown>).timezone = "UTC";
    expect(validarSemanalDisponibilidadeP4204({ semanal: comTimezone })).toMatchObject({
      "semanal[0].timezone": "Chave desconhecida.",
    });

    const comTenant = semana();
    (comTenant[0] as Record<string, unknown>).company_uuid = "x";
    // chave de tenant/protótipo não é ecoada: reportada no caminho seguro `.payload`
    expect(validarSemanalDisponibilidadeP4204({ semanal: comTenant })).toMatchObject({
      "semanal[0].payload": "Campo não permitido.",
    });

    const naoObjeto = [...semana()] as unknown[];
    naoObjeto[1] = "x";
    expect(validarSemanalDisponibilidadeP4204({ semanal: naoObjeto })).toMatchObject({
      "semanal[1]": "Objeto inválido.",
    });

    expect(validarSemanalDisponibilidadeP4204({ semanal: semana().slice(0, 6) })).toMatchObject({
      semanal: "Lista deve conter 7 dias.",
    });
    expect(validarSemanalDisponibilidadeP4204({ semanal: "x" })).toMatchObject({
      semanal: "Lista obrigatória.",
    });

    const repetido = semana();
    repetido[1] = { ...repetido[1]!, day: 1 };
    expect(validarSemanalDisponibilidadeP4204({ semanal: repetido })).toMatchObject({
      "semanal[1].day": "Dia repetido.",
    });

    const semCampo = semana();
    delete (semCampo[0] as Record<string, unknown>).to;
    expect(validarSemanalDisponibilidadeP4204({ semanal: semCampo })).toMatchObject({
      "semanal[0].to": "Campo obrigatório.",
    });

    const disponivelSemHora = semana();
    disponivelSemHora[0] = { day: 1, available: true, from: null, to: "17:00" };
    expect(validarSemanalDisponibilidadeP4204({ semanal: disponivelSemHora })).toMatchObject({
      "semanal[0].from": "Horário inválido.",
    });

    const indisponivelComHora = semana();
    indisponivelComHora[0] = { day: 1, available: false, from: "08:00", to: null };
    expect(validarSemanalDisponibilidadeP4204({ semanal: indisponivelComHora })).toMatchObject({
      "semanal[0].from": "Deve ser nulo.",
    });

    const invertido = semana();
    invertido[0] = { day: 1, available: true, from: "17:00", to: "08:00" };
    expect(validarSemanalDisponibilidadeP4204({ semanal: invertido })).toMatchObject({
      "semanal[0].to": "Deve ser maior que from.",
    });

    const horaRuim = semana();
    horaRuim[0] = { day: 1, available: true, from: "8:00", to: "17:00" };
    expect(validarSemanalDisponibilidadeP4204({ semanal: horaRuim })).toMatchObject({
      "semanal[0].from": "Horário inválido.",
    });

    const diaRuim = semana();
    (diaRuim[0] as Record<string, unknown>).day = 8;
    expect(validarSemanalDisponibilidadeP4204({ semanal: diaRuim })).toMatchObject({
      "semanal[0].day": "Valor inválido.",
    });
  });

  it("C-11/BLOQ-2: executarRotaP4204 rejeita chave extra aninhada com 422 payload_invalido antes da zona e aceita o caminho feliz", async () => {
    estado.authOk = true;
    const base =
      "https://console.example.invalid/api/v1/expedicao/turnos/disponibilidade/0a000000-0000-4000-8000-0000000000a1";
    const cfg = {
      escopo: "expedicao:manage" as const,
      mutacao: true,
      chavesCorpo: ["semanal"] as const,
      validarCorpo: validarSemanalDisponibilidadeP4204,
    };
    const entradas: any[] = [];
    const chamar = async (_s: any, entrada: any) => {
      entradas.push(entrada);
      return { status: 200 as const, data: { id: "ok" } };
    };
    const semana = () =>
      [1, 2, 3, 4, 5, 6, 7].map((day) => ({ day, available: false, from: null, to: null }));
    const comExtra = semana();
    (comExtra[0] as Record<string, unknown>).extra = 1;
    const reqExtra = new NextRequest(base, {
      method: "PUT",
      headers: {
        "content-type": "application/json",
        "idempotency-key": "idem-disp-0001",
      },
      body: JSON.stringify({ semanal: comExtra }),
    });
    const rExtra = await executarRotaP4204(reqExtra, cfg, chamar);
    expect(rExtra.status).toBe(422);
    expect(await rExtra.json()).toMatchObject({
      codigo: "payload_invalido",
      erros: { "semanal[0].extra": "Chave desconhecida." },
    });
    expect(entradas).toHaveLength(0);

    const reqOk = new NextRequest(base, {
      method: "PUT",
      headers: {
        "content-type": "application/json",
        "idempotency-key": "idem-disp-0002",
      },
      body: JSON.stringify({ semanal: semana() }),
    });
    const rOk = await executarRotaP4204(reqOk, cfg, chamar);
    expect(rOk.status).toBe(200);
    expect(entradas).toHaveLength(1);
    expect(entradas[0].idem).toBe("idem-disp-0002");
  });

  it("C-07/BLOQ-3: PII_MARKER não aparece em resposta de erro nem em log do BFF", async () => {
    estado.authOk = true;
    const marker = "PII_MARKER";
    const spies = (["log", "info", "warn", "error", "debug"] as const).map((m) =>
      vi.spyOn(console, m as "log").mockImplementation(() => {}),
    );
    try {
      const base = "https://console.example.invalid/api/v1/expedicao/turnos";
      const chamar = async () => ({ status: 200 as const, data: [] });
      const semana = (): Array<{
        day: number;
        available: boolean | null;
        from: string | null;
        to: string | null;
      }> =>
        [1, 2, 3, 4, 5, 6, 7].map((day) => ({ day, available: false, from: null, to: null }));

      // query com marcador em erro: chave fora da allowlist (400), repetida (400)
      // e valor fora do padrão (422 filtro_invalido) — nenhuma ecoa o marcador.
      const casosQuery: Array<{ url: string; status: number }> = [
        { url: `${base}?${marker}=1`, status: 400 },
        { url: `${base}?de=${marker}&de=1`, status: 400 },
        { url: `${base}?de=${marker}!`, status: 422 },
      ];
      for (const caso of casosQuery) {
        const rQuery = await executarRotaP4204(
          new NextRequest(caso.url),
          { escopo: "expedicao:read", query: ["de"] },
          chamar as any,
        );
        expect(rQuery.status, caso.url).toBe(caso.status);
        expect(await rQuery.text()).not.toContain(marker);
      }

      const comExtra = semana();
      (comExtra[0] as Record<string, unknown>).extra = marker;
      const corpos = [
        JSON.stringify({ semanal: semana(), extra: marker }),
        JSON.stringify({ semanal: comExtra }),
        JSON.stringify({ semanal: marker }),
        JSON.stringify({ titulo: marker, notas: marker }),
        marker,
        `{"semanal":${JSON.stringify(semana())},"motivo":"${marker}"}`,
      ];
      const cfg = {
        escopo: "expedicao:manage" as const,
        mutacao: true,
        chavesCorpo: ["semanal"] as const,
        validarCorpo: validarSemanalDisponibilidadeP4204,
      };
      for (const [i, raw] of corpos.entries()) {
        const req = new NextRequest(base, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "idempotency-key": `idem-${marker}-000${i}`,
          },
          body: raw,
        });
        const r = await executarRotaP4204(req, cfg, chamar as any);
        expect([400, 413, 415, 422]).toContain(r.status);
        const texto = await r.text();
        expect(texto).not.toContain(marker);
      }

      const reqGet = new NextRequest(base, { method: "GET" });
      vi.spyOn(reqGet, "text").mockResolvedValue(marker);
      const rGet = await executarRotaP4204(reqGet, { escopo: "expedicao:read" }, chamar as any);
      expect(rGet.status).toBe(400);
      expect(await rGet.text()).not.toContain(marker);

      // Erro padrão da zona preservado pelo BFF não ecoa o marcador (a zona
      // devolve a constante; o BFF não acrescenta entrada).
      estado.resposta = {
        status: 404,
        json: { error: "Não encontrado.", codigo: "nao_encontrado" },
        headers: {},
        bytes: Buffer.from("{}"),
      };
      const idemZona = ["idem", "zona", "0001"].join("-");
      const rZona = await executarRotaP4204(
        new NextRequest(base, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "idempotency-key": idemZona,
          },
          body: JSON.stringify({ titulo: marker }),
        }),
        { escopo: "expedicao:manage", mutacao: true, chavesCorpo: ["titulo"] },
        (sessao, entrada) =>
          chamarZonaP4204(sessao, {
            method: "POST",
            caminho: "/v1/expedicao/turnos",
            bodyBruto: entrada.rawBody,
            idem: entrada.idem,
          }),
      );
      expect(rZona.status).toBe(404);
      const textoZona = await rZona.text();
      expect(textoZona).toContain("nao_encontrado");
      expect(textoZona).not.toContain(marker);

      for (const spy of spies) {
        const calls = (spy as unknown as { mock: { calls: unknown[][] } }).mock.calls;
        const argumentos = calls.flat().map((a) => String(a)).join(" ");
        expect(argumentos).not.toContain(marker);
      }
    } finally {
      for (const spy of spies) {
        (spy as unknown as { mockRestore: () => void }).mockRestore();
      }
    }
  });
});
