/* eslint-disable @typescript-eslint/no-explicit-any -- sessão/serviço/zona mockados (teste) */
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * P4.2-08 — rotas do BFF de rastreio (`/api/v1/expedicao/rastreio/**`, 6
 * rotas de console) e as duas públicas (`GET /public/tracking/:numero`,
 * `POST .../verify`). Mede o que a rota garante: sessão de console
 * (`viewer` lê `expedicao:read`; `manager` escreve `expedicao:manage`;
 * viewer/agent → 403 `forbidden_role`), envelope FLAT `{error,codigo[,erros]}`
 * inclusive para o guard, headers `no-store, private` + `Pragma` + `nosniff` +
 * `Referrer-Policy` + `X-Request-Id`, query case-sensitive estrita, corpo
 * estrito, `Idempotency-Key`, 4xx da zona preservado (429 com `Retry-After`)
 * e 503 fixo; nas públicas: rate 429 com `Retry-After`, 503 fail-closed,
 * cookie `comprovante_pin` HttpOnly/Secure/SameSite=Lax/Path=/public/tracking
 * e 404 uniforme. Nenhuma rede/chamada real.
 */

const ORG = "0a000000-0000-4000-8000-000000000001";
const COMPANY = "a0000000-0000-4000-8000-000000000001";
const USER = "e0000000-0000-4000-8000-0000000000a1";
const PEDIDO = "PED-0001";
// Token sintético montado em runtime (evita literal `token=...` no fonte, secret-scan).
const TOKEN = ["tok", "12345678"].join("_");
const QS_TOKEN = `?token=${TOKEN}`;
const LINK_ID = "0a000000-0000-4000-8000-0000000000aa";

const ESCOPOS = {
  viewer: ["expedicao:read"],
  agent: ["expedicao:read", "expedicao:write", "expedicao:dispatch"],
  manager: ["expedicao:read", "expedicao:write", "expedicao:dispatch", "expedicao:manage"],
} as const;

const estado = vi.hoisted(() => ({
  naoAutenticado: false,
  csrfNegado: null as string | null,
  papel: "manager" as keyof typeof ESCOPOS,
  authCalls: [] as Array<{ method: string; escopo?: string; permitirQuery: string[] }>,
  chamadas: [] as Array<{ fn: string; args: any[] }>,
  resposta: { status: 200, data: {} as unknown, meta: undefined as Record<string, unknown> | undefined },
  erro: null as
    | null
    | { tipo: "zona"; status: number; corpo: Record<string, unknown>; retryAfterSec?: number }
    | { tipo: "indisponivel" }
    | { tipo: "muitas"; retryAfterSec: number },
  publico: {
    consultar: { modo: "ok" } as
      | { modo: "ok"; tracking: Record<string, unknown> }
      | { modo: "null" }
      | { modo: "erro"; erro: Error },
    verificar: { modo: "ok" } as
      | { modo: "ok"; resultado: { numero: string; comprovantePin?: string; expiraEm?: string } }
      | { modo: "null" }
      | { modo: "erro"; erro: Error },
    limite: { permitido: true, retryAfterSec: 0 },
    chamadas: [] as Array<{ fn: string; args: any }>,
  },
}));

vi.mock("@/lib/branding/saida", () => ({
  marcaDaSaida: async () => ({ nome: "Marca Fallback" }),
}));
vi.mock("@/lib/legal/controlador", () => ({
  controladorDaInstalacao: () => ({
    name: null,
    cnpj: null,
    privacy_url: "/legal/privacy",
    privacy_policy_url: "/legal/privacy",
    terms_url: "/legal/terms",
    dpo_email: null,
    contact_channel: null,
  }),
}));

vi.mock("@/lib/expedicao-bff/console-auth", async (importOriginal) => {
  const real = (await importOriginal()) as Record<string, unknown>;
  const { fail } = await import("@/lib/api/wrappers");
  const requestTentaTenant = real.requestTentaTenant as (
    req: NextRequest,
    permitir?: readonly string[],
  ) => string | null;
  const NO_STORE = real.NO_STORE as Record<string, string>;
  return {
    ...real,
    autenticarConsole: async (
      req: NextRequest,
      opts: { requestId: string; escopo?: string; permitirQuery?: readonly string[] },
    ) => {
      estado.authCalls.push({
        method: req.method,
        escopo: opts.escopo,
        permitirQuery: [...(opts.permitirQuery ?? [])],
      });
      if (estado.naoAutenticado) {
        return {
          ok: false,
          response: fail("unauthenticated", "Sessão inválida.", 401, {
            requestId: opts.requestId,
            headers: NO_STORE,
          }),
        };
      }
      if (estado.csrfNegado) {
        return {
          ok: false,
          response: fail(estado.csrfNegado, "Origem da requisição não permitida.", 403, {
            requestId: opts.requestId,
            headers: NO_STORE,
          }),
        };
      }
      const tentativa = requestTentaTenant(req, opts.permitirQuery ?? []);
      if (tentativa) {
        return {
          ok: false,
          response: fail("invalid_request", "Requisição inválida.", 400, {
            requestId: opts.requestId,
            headers: NO_STORE,
          }),
        };
      }
      const escopos = ESCOPOS[estado.papel];
      if (opts.escopo && !escopos.includes(opts.escopo as never)) {
        return {
          ok: false,
          response: fail("forbidden_role", "Permissão insuficiente.", 403, {
            requestId: opts.requestId,
            headers: NO_STORE,
          }),
        };
      }
      return {
        ok: true,
        sessao: {
          id: "sessao-1",
          organizationId: ORG,
          userId: USER,
          papel: estado.papel,
          companyUuid: COMPANY,
          scope: [...escopos],
          expiraEm: "2026-12-31T23:00:00.000Z",
          jti: "jti-1",
          efemera: true,
        },
        usuario: { id: USER },
        requestId: opts.requestId,
      };
    },
  };
});

vi.mock("@/lib/expedicao-bff/p4-2-08-rastreio", async (importOriginal) => {
  const real = (await importOriginal()) as Record<string, unknown>;
  const { P4208ErroZonaError, P4208IndisponivelError, P4208MuitasRequisicoesError } = await import(
    "@/lib/expedicao-bff/p4-2-08-erros"
  );
  const responder =
    (fn: string) =>
    async (...args: any[]) => {
      estado.chamadas.push({ fn, args });
      if (estado.erro?.tipo === "zona") {
        throw new P4208ErroZonaError(estado.erro.status, estado.erro.corpo, estado.erro.retryAfterSec ?? null);
      }
      if (estado.erro?.tipo === "muitas") throw new P4208MuitasRequisicoesError(estado.erro.retryAfterSec);
      if (estado.erro?.tipo === "indisponivel") throw new P4208IndisponivelError();
      return {
        status: estado.resposta.status,
        data: estado.resposta.data,
        ...(estado.resposta.meta ? { meta: estado.resposta.meta } : {}),
      };
    };
  return {
    ...real,
    listarLiveP4208: responder("listarLive"),
    listarPosicoesP4208: responder("listarPosicoes"),
    criarLinkRastreioP4208: responder("criarLink"),
    listarLinksRastreioP4208: responder("listarLinks"),
    revogarLinkRastreioP4208: responder("revogarLink"),
    listarAuditoriaRastreioP4208: responder("listarAuditoria"),
  };
});

vi.mock("@/lib/expedicao-bff/publico", async (importOriginal) => {
  const real = (await importOriginal()) as Record<string, unknown>;
  const { HEADERS_PUBLICOS } = real;
  return {
    ...real,
    HEADERS_PUBLICOS,
    consumirLimitePublico: async (...args: any[]) => {
      estado.publico.chamadas.push({ fn: "consumirLimite", args });
      return estado.publico.limite;
    },
    consultarTrackingPublico: async (args: any) => {
      estado.publico.chamadas.push({ fn: "consultar", args });
      const c = estado.publico.consultar;
      if (c.modo === "erro") throw c.erro;
      if (c.modo === "null") return null;
      return c.tracking;
    },
    verificarPinTrackingPublico: async (args: any) => {
      estado.publico.chamadas.push({ fn: "verificar", args });
      const v = estado.publico.verificar;
      if (v.modo === "erro") throw v.erro;
      if (v.modo === "null") return null;
      return v.resultado;
    },
  };
});

import { GET as getLive } from "@/app/api/v1/expedicao/rastreio/live/route";
import { GET as getPosicoes } from "@/app/api/v1/expedicao/rastreio/live/[pedido]/posicoes/route";
import { POST as postLink } from "@/app/api/v1/expedicao/rastreio/pedidos/[pedido]/links/route";
import { GET as getLinks } from "@/app/api/v1/expedicao/rastreio/links/route";
import { DELETE as deleteLink } from "@/app/api/v1/expedicao/rastreio/links/[id]/route";
import { GET as getAuditoria } from "@/app/api/v1/expedicao/rastreio/auditoria/route";
import { GET as getPublico, POST as postFormPublico } from "@/app/public/tracking/[numero]/route";
import { POST as postVerify } from "@/app/public/tracking/[numero]/verify/route";
import { P4208IndisponivelError, P4208MuitasRequisicoesError } from "@/lib/expedicao-bff/p4-2-08-erros";

const HEADERS_BUSINESS = {
  "cache-control": "no-store, private",
  pragma: "no-cache",
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
};

function conferirHeadersBusiness(res: Response): void {
  for (const [k, v] of Object.entries(HEADERS_BUSINESS)) {
    expect(res.headers.get(k), k).toBe(v);
  }
  expect(res.headers.get("x-request-id")).toBeTruthy();
}

function req(
  path: string,
  init: { method?: string; body?: unknown; rawBody?: string; headers?: Record<string, string> } = {},
): NextRequest {
  const headers = new Headers(init.headers);
  if ((init.body !== undefined || init.rawBody !== undefined) && !headers.has("content-type")) {
    headers.set("content-type", "application/json");
  }
  const body =
    init.rawBody !== undefined
      ? init.rawBody
      : init.body !== undefined
        ? JSON.stringify(init.body)
        : undefined;
  return new NextRequest(`https://console.exemplo.invalid${path}`, {
    method: init.method ?? "GET",
    headers,
    body,
  });
}

const CTX_PEDIDO = { params: Promise.resolve({ pedido: PEDIDO }) };
const CTX_LINK = { params: Promise.resolve({ id: LINK_ID }) };
const CTX_NUMERO = { params: Promise.resolve({ numero: PEDIDO }) };

beforeEach(() => {
  estado.naoAutenticado = false;
  estado.csrfNegado = null;
  estado.papel = "manager";
  estado.authCalls = [];
  estado.chamadas = [];
  estado.resposta = { status: 200, data: { ok: true }, meta: undefined };
  estado.erro = null;
  estado.publico.consultar = { modo: "ok", tracking: { numero: PEDIDO, status: "em_rota", atualizado_em: null, eventos: [] } };
  estado.publico.verificar = { modo: "ok", resultado: { numero: PEDIDO } };
  estado.publico.limite = { permitido: true, retryAfterSec: 0 };
  estado.publico.chamadas = [];
});

describe("console P4.2-08 — sessão/papel e envelope flat", () => {
  it("GET /live: viewer lê com expedicao:read; resposta {data,meta} com headers do contrato", async () => {
    estado.papel = "viewer";
    estado.resposta = { status: 200, data: [{ pedido: { numero: PEDIDO } }], meta: { limite: 50 } };
    const res = await getLive(req("/api/v1/expedicao/rastreio/live?status=dispatched&limite=50"));
    expect(res.status).toBe(200);
    conferirHeadersBusiness(res);
    expect(await res.json()).toEqual({ data: [{ pedido: { numero: PEDIDO } }], meta: { limite: 50 } });
    expect(estado.authCalls[0]).toMatchObject({ escopo: "expedicao:read", method: "GET" });
    expect(estado.chamadas[0]).toMatchObject({
      fn: "listarLive",
      args: [{ organizationId: ORG, companyUuid: COMPANY }, { status: "dispatched", limite: "50" }],
    });
  });

  it("sem sessão → 401 flat {error,codigo:'unauthenticated'} com headers completos (inclusive nosniff)", async () => {
    estado.naoAutenticado = true;
    const res = await getLive(req("/api/v1/expedicao/rastreio/live"));
    expect(res.status).toBe(401);
    conferirHeadersBusiness(res);
    expect(await res.json()).toEqual({ error: "Sessão inválida.", codigo: "unauthenticated" });
    expect(estado.chamadas).toEqual([]);
  });

  it("CSRF/Origin negado pelo guard → 403 flat com o código do guard", async () => {
    estado.csrfNegado = "csrf_origin_invalido";
    const res = await postLink(req(`/api/v1/expedicao/rastreio/pedidos/${PEDIDO}/links`, { method: "POST", body: {} }), CTX_PEDIDO);
    expect(res.status).toBe(403);
    conferirHeadersBusiness(res);
    expect(await res.json()).toEqual({
      error: "Origem da requisição não permitida.",
      codigo: "csrf_origin_invalido",
    });
  });

  it("viewer e agent NÃO escrevem: POST links e DELETE link → 403 forbidden_role no servidor, sem chamar o serviço", async () => {
    for (const papel of ["viewer", "agent"] as const) {
      estado.papel = papel;
      const r1 = await postLink(
        req(`/api/v1/expedicao/rastreio/pedidos/${PEDIDO}/links`, { method: "POST", body: {} }),
        CTX_PEDIDO,
      );
      expect(r1.status).toBe(403);
      conferirHeadersBusiness(r1);
      expect(await r1.json()).toEqual({ error: "Permissão insuficiente.", codigo: "forbidden_role" });
      const r2 = await deleteLink(req(`/api/v1/expedicao/rastreio/links/${LINK_ID}`, { method: "DELETE" }), CTX_LINK);
      expect(r2.status).toBe(403);
      expect(await r2.json()).toEqual({ error: "Permissão insuficiente.", codigo: "forbidden_role" });
    }
    expect(estado.chamadas).toEqual([]);
    expect(estado.authCalls.map((c) => c.escopo)).toEqual([
      "expedicao:manage",
      "expedicao:manage",
      "expedicao:manage",
      "expedicao:manage",
    ]);
  });

  it("tenant em header ou query → 400 flat antes de qualquer chamada", async () => {
    const r1 = await getLive(req("/api/v1/expedicao/rastreio/live", { headers: { "x-company-uuid": COMPANY } }));
    expect(r1.status).toBe(400);
    expect(await r1.json()).toEqual({ error: "Requisição inválida.", codigo: "invalid_request" });
    const r2 = await getLive(req(`/api/v1/expedicao/rastreio/live?company_uuid=${COMPANY}`));
    expect(r2.status).toBe(400);
    const r3 = await getLinks(req("/api/v1/expedicao/rastreio/links?organization_id=x"));
    expect(r3.status).toBe(400);
    expect(estado.chamadas).toEqual([]);
  });

  it("query case-sensitive: ?LIMITE=50 / ?Limite=50 / chave desconhecida → 400 invalid_request sem chamar a zona", async () => {
    for (const q of ["?LIMITE=50", "?Limite=50", "?foo=1"]) {
      const res = await getLive(req(`/api/v1/expedicao/rastreio/live${q}`));
      expect(res.status, q).toBe(400);
      conferirHeadersBusiness(res);
      expect(await res.json()).toEqual({ error: "Requisição inválida.", codigo: "invalid_request" });
    }
    expect(estado.chamadas).toEqual([]);
  });

  it("query repetida ou com valor fora do charset → 400/422 sem chamar a zona", async () => {
    const dup = await getAuditoria(req("/api/v1/expedicao/rastreio/auditoria?limite=1&limite=2"));
    expect(dup.status).toBe(400);
    const ruim = await getLive(req("/api/v1/expedicao/rastreio/live?cursor=a%20b"));
    expect(ruim.status).toBe(422);
    expect(await ruim.json()).toEqual({ error: "Parâmetros inválidos.", codigo: "filtro_invalido" });
    expect(estado.chamadas).toEqual([]);
  });

  it("posicoes: pedido fora do formato [A-Za-z0-9._-]+ → 404 uniforme sem chamar a zona; válido repassa query", async () => {
    const invalido = await getPosicoes(
      req("/api/v1/expedicao/rastreio/live/a%2Fb/posicoes"),
      { params: Promise.resolve({ pedido: "a/b" }) },
    );
    expect(invalido.status).toBe(404);
    conferirHeadersBusiness(invalido);
    expect(await invalido.json()).toEqual({ error: "Pedido não encontrado.", codigo: "nao_encontrado" });
    expect(estado.chamadas).toEqual([]);

    estado.resposta = { status: 200, data: { pedido: { numero: PEDIDO }, posicoes: [] }, meta: undefined };
    const ok = await getPosicoes(
      req(`/api/v1/expedicao/rastreio/live/${PEDIDO}/posicoes?desde=2026-12-31T12:00:00%2B00:00&limite=10`),
      CTX_PEDIDO,
    );
    expect(ok.status).toBe(200);
    expect(estado.chamadas[0]).toMatchObject({
      fn: "listarPosicoes",
      args: [expect.anything(), PEDIDO, { desde: "2026-12-31T12:00:00+00:00", limite: "10" }],
    });
  });
});

describe("console P4.2-08 — corpo estrito, Idempotency-Key, 201/204 e erros da zona", () => {
  it("POST links: 201 {data,meta} (única vez com token), corpo só com chaves do contrato e Idempotency-Key opcional válida", async () => {
    estado.resposta = {
      status: 201,
      data: { id: LINK_ID, numero: PEDIDO, url: "https://x/public/tracking/PED-0001?token=t", token: "t".repeat(43) },
      meta: { versao: "p4208-v1" },
    };
    const res = await postLink(
      req(`/api/v1/expedicao/rastreio/pedidos/${PEDIDO}/links`, {
        method: "POST",
        headers: { "idempotency-key": "p4208-idem-00000001" },
        body: { validade_minutos: 60, exigir_pin: true, pin: "123456" },
      }),
      CTX_PEDIDO,
    );
    expect(res.status).toBe(201);
    conferirHeadersBusiness(res);
    expect(res.headers.get("location")).toBeNull();
    expect(await res.json()).toEqual({
      data: { id: LINK_ID, numero: PEDIDO, url: "https://x/public/tracking/PED-0001?token=t", token: "t".repeat(43) },
      meta: { versao: "p4208-v1" },
    });
    expect(estado.chamadas[0]).toMatchObject({
      fn: "criarLink",
      args: [expect.anything(), PEDIDO, { validade_minutos: 60, exigir_pin: true, pin: "123456" }],
    });
  });

  it("POST links: sem Idempotency-Key passa; formato inválido → 422; chaves extra/tenant no corpo → 422 payload_invalido com erros sem chamar a zona", async () => {
    estado.resposta = { status: 201, data: { id: LINK_ID }, meta: { versao: "p4208-v1" } };
    const semIdem = await postLink(
      req(`/api/v1/expedicao/rastreio/pedidos/${PEDIDO}/links`, { method: "POST", body: {} }),
      CTX_PEDIDO,
    );
    expect(semIdem.status).toBe(201);

    const idemRuim = await postLink(
      req(`/api/v1/expedicao/rastreio/pedidos/${PEDIDO}/links`, {
        method: "POST",
        headers: { "idempotency-key": "curto" },
        body: {},
      }),
      CTX_PEDIDO,
    );
    expect(idemRuim.status).toBe(422);

    estado.chamadas = [];
    for (const rawBody of [
      JSON.stringify({ validade_minutos: 60, company_uuid: COMPANY }),
      JSON.stringify({ validade_minutos: 60, extra: 1 }),
      '{"__proto__":{"x":1},"validade_minutos":60}',
    ]) {
      const res = await postLink(
        req(`/api/v1/expedicao/rastreio/pedidos/${PEDIDO}/links`, {
          method: "POST",
          rawBody,
        }),
        CTX_PEDIDO,
      );
      expect(res.status).toBe(422);
      conferirHeadersBusiness(res);
      const body = (await res.json()) as any;
      expect(body.codigo).toBe("payload_invalido");
      expect(body.erros).toBeTruthy();
    }
    expect(estado.chamadas).toEqual([]);
  });

  it("POST links: contrato JSON estrito (415/413/400/422) com envelope flat", async () => {
    const semCt = await postLink(
      req(`/api/v1/expedicao/rastreio/pedidos/${PEDIDO}/links`, {
        method: "POST",
        headers: { "content-type": "text/plain" },
        rawBody: "{}",
      }),
      CTX_PEDIDO,
    );
    expect(semCt.status).toBe(415);
    expect(await semCt.json()).toEqual({ error: "Unsupported Media Type.", codigo: "content_type_invalido" });

    const grande = await postLink(
      req(`/api/v1/expedicao/rastreio/pedidos/${PEDIDO}/links`, {
        method: "POST",
        body: { validade_minutos: 60, pin: "1".repeat(17 * 1024) },
      }),
      CTX_PEDIDO,
    );
    expect(grande.status).toBe(413);
    expect(await grande.json()).toEqual({ error: "Payload Too Large.", codigo: "payload_muito_grande" });

    const invalido = await postLink(
      req(`/api/v1/expedicao/rastreio/pedidos/${PEDIDO}/links`, {
        method: "POST",
        rawBody: "{",
      }),
      CTX_PEDIDO,
    );
    expect(invalido.status).toBe(400);
    expect(await invalido.json()).toEqual({ error: "Bad Request.", codigo: "json_invalido" });

    const lista = await postLink(
      req(`/api/v1/expedicao/rastreio/pedidos/${PEDIDO}/links`, { method: "POST", body: [1, 2] }),
      CTX_PEDIDO,
    );
    expect(lista.status).toBe(422);
    expect(await lista.json()).toEqual({ error: "Envie um objeto JSON.", codigo: "payload_invalido" });
    expect(estado.chamadas).toEqual([]);
  });

  it("DELETE link: manager+ → 204 sem corpo; id fora do formato → 404 sem zona", async () => {
    estado.resposta = { status: 204, data: undefined, meta: undefined };
    const res = await deleteLink(req(`/api/v1/expedicao/rastreio/links/${LINK_ID}`, { method: "DELETE" }), CTX_LINK);
    expect(res.status).toBe(204);
    conferirHeadersBusiness(res);
    expect(await res.text()).toBe("");
    expect(estado.chamadas[0]).toMatchObject({ fn: "revogarLink", args: [expect.anything(), LINK_ID] });

    estado.chamadas = [];
    const ruim = await deleteLink(
      req("/api/v1/expedicao/rastreio/links/nao-e-uuid", { method: "DELETE" }),
      { params: Promise.resolve({ id: "nao-e-uuid" }) },
    );
    expect(ruim.status).toBe(404);
    expect(await ruim.json()).toEqual({ error: "Link não encontrado.", codigo: "nao_encontrado" });
    expect(estado.chamadas).toEqual([]);
  });

  it("404 modulo_desativado, 409 pedido_fora_de_rota e 422 com erros da zona são preservados (flat, com headers)", async () => {
    estado.erro = {
      tipo: "zona",
      status: 404,
      corpo: { error: "Módulo de rastreio desativado.", codigo: "modulo_desativado" },
    };
    const r404 = await getLive(req("/api/v1/expedicao/rastreio/live"));
    expect(r404.status).toBe(404);
    conferirHeadersBusiness(r404);
    expect(await r404.json()).toEqual({
      error: "Módulo de rastreio desativado.",
      codigo: "modulo_desativado",
    });

    estado.erro = { tipo: "zona", status: 409, corpo: { error: "Pedido fora de rota.", codigo: "pedido_fora_de_rota" } };
    const r409 = await postLink(
      req(`/api/v1/expedicao/rastreio/pedidos/${PEDIDO}/links`, { method: "POST", body: {} }),
      CTX_PEDIDO,
    );
    expect(r409.status).toBe(409);
    expect(await r409.json()).toEqual({ error: "Pedido fora de rota.", codigo: "pedido_fora_de_rota" });

    estado.erro = {
      tipo: "zona",
      status: 422,
      corpo: { error: "Payload inválido.", codigo: "payload_invalido", erros: { pin: "PIN inválido." } },
    };
    const r422 = await postLink(
      req(`/api/v1/expedicao/rastreio/pedidos/${PEDIDO}/links`, { method: "POST", body: { exigir_pin: true } }),
      CTX_PEDIDO,
    );
    expect(r422.status).toBe(422);
    expect(await r422.json()).toEqual({
      error: "Payload inválido.",
      codigo: "payload_invalido",
      erros: { pin: "PIN inválido." },
    });
  });

  it("429 da zona → Retry-After repassado; indisponível → 503 fixo {error:'Rastreamento indisponível.', codigo:'indisponivel'}", async () => {
    estado.erro = {
      tipo: "zona",
      status: 429,
      corpo: { error: "Muitas requisições.", codigo: "muitas_requisicoes" },
      retryAfterSec: 37,
    };
    const r429 = await getLive(req("/api/v1/expedicao/rastreio/live"));
    expect(r429.status).toBe(429);
    conferirHeadersBusiness(r429);
    expect(r429.headers.get("retry-after")).toBe("37");
    expect(await r429.json()).toEqual({ error: "Muitas requisições.", codigo: "muitas_requisicoes" });

    estado.erro = { tipo: "indisponivel" };
    const r503 = await getLive(req("/api/v1/expedicao/rastreio/live"));
    expect(r503.status).toBe(503);
    conferirHeadersBusiness(r503);
    expect(await r503.json()).toEqual({ error: "Rastreamento indisponível.", codigo: "indisponivel" });
  });
});

describe("público P4.2-08 — GET /public/tracking/:numero", () => {
  function pedirTracking(qs: string, headers: Record<string, string> = {}): Request {
    return new Request(`https://console.exemplo.invalid/public/tracking/${PEDIDO}${qs}`, { headers });
  }

  it("200 renderiza o tracking (marca white-label da zona), sem token/PII, com no-store/no-referrer/nosniff", async () => {
    estado.publico.consultar = {
      modo: "ok",
      tracking: {
        numero: PEDIDO,
        status: "em_rota",
        atualizado_em: "2026-12-31T12:00:00+00:00",
        eventos: [{ descricao: "Saiu para entrega", criado_em: "2026-12-31T11:00:00+00:00" }],
        marca: { nome: "Transportadora White Label", logo_url: null, cor_primaria: null, rodape_legal: "x" },
      },
    };
    const token = "tok_".padEnd(43, "b");
    const res = await getPublico(pedirTracking(`?token=${token}`), CTX_NUMERO);
    const body = await res.text();
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toContain("no-store");
    expect(res.headers.get("referrer-policy")).toBe("no-referrer");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(body).toContain("Transportadora White Label");
    expect(body).not.toContain("Marca Fallback");
    expect(body).not.toContain(token);
    expect(body).toContain("Saiu para entrega");
    expect(estado.publico.chamadas[0]).toMatchObject({ fn: "consumirLimite" });
    expect(estado.publico.chamadas[1]).toMatchObject({
      fn: "consultar",
      args: { numero: PEDIDO, token, comprovantePin: null },
    });
  });

  it("cookie comprovante_pin do request é repassado à consulta", async () => {
    const res = await getPublico(
      pedirTracking(QS_TOKEN, { cookie: "outro=1; comprovante_pin=comp_1234567890" }),
      CTX_NUMERO,
    );
    expect(res.status).toBe(200);
    expect(estado.publico.chamadas[1]!.args.comprovantePin).toBe("comp_1234567890");
  });

  it("404 uniforme (null do helper, token ausente, erro genérico) com headers públicos", async () => {
    estado.publico.consultar = { modo: "null" };
    const a = await getPublico(pedirTracking(QS_TOKEN), CTX_NUMERO);
    expect(a.status).toBe(404);
    expect(a.headers.get("cache-control")).toContain("no-store");
    expect(a.headers.get("referrer-policy")).toBe("no-referrer");
    expect(a.headers.get("x-content-type-options")).toBe("nosniff");
    const corpoA = await a.text();

    estado.publico.consultar = { modo: "erro", erro: new Error("banco fora") };
    const b = await getPublico(pedirTracking(QS_TOKEN), CTX_NUMERO);
    expect(b.status).toBe(404);
    expect(await b.text()).toBe(corpoA);
  });

  it("429 do helper (zona ou rate) propaga com Retry-After; 503 do helper propaga sem detalhe", async () => {
    estado.publico.consultar = { modo: "erro", erro: new P4208MuitasRequisicoesError(42) };
    const r429 = await getPublico(pedirTracking(QS_TOKEN), CTX_NUMERO);
    expect(r429.status).toBe(429);
    expect(r429.headers.get("retry-after")).toBe("42");
    expect(r429.headers.get("cache-control")).toContain("no-store");
    expect(r429.headers.get("referrer-policy")).toBe("no-referrer");
    expect(r429.headers.get("x-content-type-options")).toBe("nosniff");
    expect(await r429.text()).not.toContain(TOKEN);

    estado.publico.consultar = { modo: "erro", erro: new P4208IndisponivelError() };
    const r503 = await getPublico(pedirTracking(QS_TOKEN), CTX_NUMERO);
    expect(r503.status).toBe(503);
    expect(r503.headers.get("cache-control")).toContain("no-store");
    expect(r503.headers.get("referrer-policy")).toBe("no-referrer");
    expect(r503.headers.get("x-content-type-options")).toBe("nosniff");
    const body = await r503.text();
    expect(body).toContain("Não foi possível consultar o rastreio agora");
    expect(body).not.toContain(TOKEN);
  });

  it("rate limit da rota: deny → 429 + Retry-After sem consultar; header forjado x-expedicao-rate-get NÃO pula o rate (B-01)", async () => {
    estado.publico.limite = { permitido: false, retryAfterSec: 17 };
    const r429 = await getPublico(pedirTracking(QS_TOKEN), CTX_NUMERO);
    expect(r429.status).toBe(429);
    expect(r429.headers.get("retry-after")).toBe("17");
    expect(r429.headers.get("cache-control")).toContain("no-store");
    expect(r429.headers.get("referrer-policy")).toBe("no-referrer");
    expect(estado.publico.chamadas.map((c) => c.fn)).toEqual(["consumirLimite"]);

    estado.publico.chamadas = [];
    estado.publico.limite = { permitido: true, retryAfterSec: 0 };
    const ok = await getPublico(
      pedirTracking(QS_TOKEN, { "x-expedicao-rate-get": "1" }),
      CTX_NUMERO,
    );
    expect(ok.status).toBe(200);
    expect(estado.publico.chamadas.map((c) => c.fn)).toEqual(["consumirLimite", "consultar"]);
  });

  it("B-01: /public/tracking/x1.{js,mjs,css} com header forjado NÃO escapa do rate (429 + Retry-After, sem consultar)", async () => {
    for (const numero of ["x1.js", "x1.mjs", "x1.css"]) {
      estado.publico.limite = { permitido: false, retryAfterSec: 33 };
      estado.publico.chamadas = [];
      const res = await getPublico(
        new Request(`https://console.exemplo.invalid/public/tracking/${numero}${QS_TOKEN}`, {
          headers: { "x-expedicao-rate-get": "1" },
        }),
        { params: Promise.resolve({ numero }) },
      );
      expect(res.status, numero).toBe(429);
      expect(res.headers.get("retry-after"), numero).toBe("33");
      expect(estado.publico.chamadas.map((c) => c.fn), numero).toEqual(["consumirLimite"]);
      expect(estado.publico.chamadas[0]!.args.slice(1)).toEqual(["tracking_get", 120, 60, numero]);
    }
  });
});

describe("público P4.2-08 — POST /public/tracking/:numero/verify", () => {
  function pedirVerify(
    qs = "",
    body: unknown = { pin: "123456", token: TOKEN },
    headers: Record<string, string> = {},
  ): NextRequest {
    return req(`/public/tracking/${PEDIDO}/verify${qs}`, { method: "POST", body, headers });
  }

  it("PIN correto com token → 200 {data:{numero}}, grava comprovante_pin em cookie HttpOnly/Secure/SameSite=Lax/Path=/public/tracking (nunca no JSON)", async () => {
    estado.publico.verificar = {
      modo: "ok",
      resultado: { numero: PEDIDO, comprovantePin: "comp_".padEnd(43, "z"), expiraEm: new Date(Date.now() + 120_000).toISOString() },
    };
    const res = await postVerify(pedirVerify(), CTX_NUMERO);
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toContain("no-store");
    expect(res.headers.get("referrer-policy")).toBe("no-referrer");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    const setCookie = res.headers.get("set-cookie") ?? "";
    expect(setCookie).toContain("comprovante_pin=comp_");
    expect(setCookie).toContain("HttpOnly");
    expect(setCookie).toContain("Secure");
    expect(setCookie).toContain("SameSite=Lax");
    expect(setCookie).toContain("Path=/public/tracking");
    const maxAge = Number(/Max-Age=(\d+)/.exec(setCookie)?.[1] ?? "0");
    expect(maxAge).toBeGreaterThan(0);
    expect(maxAge).toBeLessThanOrEqual(600);
    const texto = await res.text();
    expect(JSON.parse(texto)).toEqual({ data: { numero: PEDIDO } });
    expect(texto).not.toContain("comp_");
    expect(estado.publico.chamadas[0]).toMatchObject({
      fn: "consumirLimite",
      args: [expect.any(Headers), "tracking_verify", 10, 60, PEDIDO],
    });
    expect(estado.publico.chamadas[1]).toMatchObject({
      fn: "verificar",
      args: { numero: PEDIDO, pin: "123456", token: TOKEN },
    });
  });

  it("token também é aceito pela query string (?token=) quando ausente do corpo", async () => {
    estado.publico.verificar = { modo: "ok", resultado: { numero: PEDIDO } };
    const res = await postVerify(
      pedirVerify("?token=tok_query_123", { pin: "123456" }),
      CTX_NUMERO,
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("set-cookie")).toBeNull();
    expect(estado.publico.chamadas[1]!.args).toMatchObject({ pin: "123456", token: "tok_query_123" });
  });

  it("404 uniforme (PIN errado/ausente/inexistente) e 429/503 propagados com Retry-After", async () => {
    estado.publico.verificar = { modo: "null" };
    const r404 = await postVerify(pedirVerify(), CTX_NUMERO);
    expect(r404.status).toBe(404);
    expect(r404.headers.get("cache-control")).toContain("no-store");
    expect(r404.headers.get("referrer-policy")).toBe("no-referrer");

    estado.publico.verificar = { modo: "erro", erro: new P4208MuitasRequisicoesError(900) };
    const r429 = await postVerify(pedirVerify(), CTX_NUMERO);
    expect(r429.status).toBe(429);
    expect(r429.headers.get("retry-after")).toBe("900");

    estado.publico.verificar = { modo: "erro", erro: new P4208IndisponivelError() };
    const r503 = await postVerify(pedirVerify(), CTX_NUMERO);
    expect(r503.status).toBe(503);
    expect(r503.headers.get("cache-control")).toContain("no-store");
    expect(await r503.text()).not.toContain(TOKEN);
  });

  it("corpo estrito: chave extra → 422; corpo enorme → 413; Content-Type errado → 415 (antes de chamar o helper)", async () => {
    const extra = await postVerify(pedirVerify("", { pin: "123456", extra: 1 }), CTX_NUMERO);
    expect(extra.status).toBe(422);
    const grande = await postVerify(pedirVerify("", { pin: "1".repeat(3000) }), CTX_NUMERO);
    expect(grande.status).toBe(413);
    const ct = await postVerify(
      req(`/public/tracking/${PEDIDO}/verify`, {
        method: "POST",
        headers: { "content-type": "text/plain" },
        rawBody: "{}",
      }),
      CTX_NUMERO,
    );
    expect(ct.status).toBe(415);
    expect(estado.publico.chamadas.filter((c) => c.fn === "verificar")).toEqual([]);
  });
});

describe("público P4.2-08 — POST /public/tracking/:numero (form HTML sem JS, D-9)", () => {
  function pedirForm(
    body = "pin=123456",
    opts: { qs?: string; contentType?: string; headers?: Record<string, string> } = {},
  ): Request {
    return new Request(`https://console.exemplo.invalid/public/tracking/${PEDIDO}${opts.qs ?? QS_TOKEN}`, {
      method: "POST",
      headers: {
        "content-type": opts.contentType ?? "application/x-www-form-urlencoded",
        ...(opts.headers ?? {}),
      },
      body,
    });
  }

  it("PIN correto + token na query → 303 de volta ao GET do mesmo link e cookie comprovante_pin HttpOnly/Secure/SameSite=Lax/Path=/public/tracking", async () => {
    estado.publico.verificar = {
      modo: "ok",
      resultado: {
        numero: PEDIDO,
        comprovantePin: "comp_".padEnd(43, "z"),
        expiraEm: new Date(Date.now() + 120_000).toISOString(),
      },
    };
    const res = await postFormPublico(pedirForm(), CTX_NUMERO);
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe(`/public/tracking/${PEDIDO}${QS_TOKEN}`);
    expect(res.headers.get("cache-control")).toContain("no-store");
    expect(res.headers.get("referrer-policy")).toBe("no-referrer");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    const cookie = res.headers.get("set-cookie") ?? "";
    expect(cookie).toContain("comprovante_pin=comp_");
    expect(cookie).toContain("HttpOnly");
    expect(cookie).toContain("Secure");
    expect(cookie).toContain("SameSite=Lax");
    expect(cookie).toContain("Path=/public/tracking");
    const maxAge = Number(/Max-Age=(\d+)/.exec(cookie)?.[1] ?? "0");
    expect(maxAge).toBeGreaterThan(0);
    expect(maxAge).toBeLessThanOrEqual(600);
    expect(await res.text()).toBe("");
    expect(estado.publico.chamadas[0]).toMatchObject({
      fn: "consumirLimite",
      args: [expect.any(Headers), "tracking_verify", 10, 60, PEDIDO],
    });
    expect(estado.publico.chamadas[1]).toMatchObject({
      fn: "verificar",
      args: { numero: PEDIDO, pin: "123456", token: TOKEN },
    });
  });

  it("PIN errado/ausente (null) → 404 uniforme HTML sem cookie e sem ecoar token; 429/503 propagam", async () => {
    estado.publico.verificar = { modo: "null" };
    const r404 = await postFormPublico(pedirForm("pin=000000"), CTX_NUMERO);
    expect(r404.status).toBe(404);
    expect(r404.headers.get("set-cookie")).toBeNull();
    expect(r404.headers.get("cache-control")).toContain("no-store");
    expect(r404.headers.get("referrer-policy")).toBe("no-referrer");
    expect(r404.headers.get("x-content-type-options")).toBe("nosniff");
    const corpo = await r404.text();
    expect(corpo).toContain("Não encontrado");
    expect(corpo).not.toContain(TOKEN);

    estado.publico.verificar = { modo: "erro", erro: new P4208MuitasRequisicoesError(55) };
    const r429 = await postFormPublico(pedirForm(), CTX_NUMERO);
    expect(r429.status).toBe(429);
    expect(r429.headers.get("retry-after")).toBe("55");

    estado.publico.verificar = { modo: "erro", erro: new P4208IndisponivelError() };
    const r503 = await postFormPublico(pedirForm(), CTX_NUMERO);
    expect(r503.status).toBe(503);
    expect(r503.headers.get("cache-control")).toContain("no-store");
  });

  it("content-type não-form → 415; corpo >2 KiB → 413; PIN vazio/malformado vai ao helper e vira 404 uniforme (nunca 422 no form); rate deny → 429 sem chamar o helper", async () => {
    estado.publico.verificar = { modo: "ok", resultado: { numero: PEDIDO } };
    const r415 = await postFormPublico(pedirForm("{}", { contentType: "application/json" }), CTX_NUMERO);
    expect(r415.status).toBe(415);
    const r413 = await postFormPublico(pedirForm("pin=" + "1".repeat(3000)), CTX_NUMERO);
    expect(r413.status).toBe(413);
    expect(estado.publico.chamadas.filter((c) => c.fn === "verificar")).toEqual([]);

    estado.publico.verificar = { modo: "null" };
    for (const body of ["pin=", "pin=12ab", "pin=123", "outro=1"]) {
      const r = await postFormPublico(pedirForm(body), CTX_NUMERO);
      expect(r.status, body).toBe(404);
      expect(r.headers.get("set-cookie")).toBeNull();
    }
    const chamadasComPin = estado.publico.chamadas.filter((c) => c.fn === "verificar");
    expect(chamadasComPin.map((c) => c.args.pin)).toEqual(["", "12ab", "123", ""]);

    estado.publico.verificar = { modo: "ok", resultado: { numero: PEDIDO } };
    estado.publico.chamadas = [];

    estado.publico.limite = { permitido: false, retryAfterSec: 21 };
    estado.publico.chamadas = [];
    const r429 = await postFormPublico(pedirForm(), CTX_NUMERO);
    expect(r429.status).toBe(429);
    expect(r429.headers.get("retry-after")).toBe("21");
    expect(estado.publico.chamadas.map((c) => c.fn)).toEqual(["consumirLimite"]);
  });
});
