/* eslint-disable @typescript-eslint/no-explicit-any -- sessão/serviço/idempotência mockados (teste) */
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const ORG = "0a000000-0000-4000-8000-000000000001";
const USER = "e0000000-0000-4000-8000-0000000000a1";
const CARGA = "c1000000-0000-4000-8000-000000000001";
const ORDER = "d1000000-0000-4000-8000-000000000001";
const ORDER_2 = "d2000000-0000-4000-8000-000000000002";
const IDEM = "chave-idem-123";

const ESCOPOS = {
  viewer: ["expedicao:read"],
  agent: ["expedicao:read", "expedicao:write", "expedicao:dispatch"],
  manager: ["expedicao:read", "expedicao:write", "expedicao:dispatch", "expedicao:manage"],
} as const;

const estado = vi.hoisted(() => ({
  naoAutenticado: false,
  escopoNegado: false,
  papel: "agent" as "viewer" | "agent" | "manager",
  authCalls: [] as Array<{ method: string; escopo?: string; permitirQuery: string[] }>,
  reservaModo: "livre" as "livre" | "replay" | "conflito" | "em_andamento" | "erro",
  reservas: [] as Array<Record<string, unknown>>,
  finalizar: null as null | ((r: { status: number; body: unknown }) => Promise<void>),
  abortar: null as null | (() => Promise<void>),
  finalizadas: [] as Array<{ status: number; body: unknown }>,
  abortadas: 0,
  servicoErro: null as null | Error,
  chamadas: [] as Array<{ fn: string; input: any }>,
}));

vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({}) }));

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
      if (opts.escopo && (!escopos.includes(opts.escopo as never) || estado.escopoNegado)) {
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
          companyUuid: "a0000000-0000-4000-8000-000000000001",
          scope: [...escopos],
          expiraEm: "2099-01-01T00:00:00.000Z",
          jti: "jti-1",
          efemera: true,
        },
        usuario: { id: USER },
        requestId: opts.requestId,
      };
    },
  };
});

vi.mock("@/lib/api/idempotencia", async (importOriginal) => {
  const real = (await importOriginal()) as Record<string, unknown>;
  return {
    ...real,
    reservarIdempotencia: vi.fn(async (_admin: unknown, args: Record<string, unknown>) => {
      estado.reservas.push(args);
      if (estado.reservaModo === "conflito") return { estado: "conflito" };
      if (estado.reservaModo === "em_andamento") return { estado: "em_andamento" };
      if (estado.reservaModo === "erro") return { estado: "erro", erro: "boom" };
      if (estado.reservaModo === "replay") {
        return {
          estado: "replay",
          resposta: { status: 201, body: { data: { id: "carga-replay" } } },
        };
      }
      return {
        estado: "livre",
        finalizar: async (r: { status: number; body: unknown }) => {
          estado.finalizadas.push(r);
          await estado.finalizar?.(r);
        },
        abortar: async () => {
          estado.abortadas += 1;
          await estado.abortar?.();
        },
      };
    }),
  };
});

vi.mock("@/lib/expedicao-bff/cargas-escrita", async (importOriginal) => {
  const real = (await importOriginal()) as Record<string, unknown>;
  const chamar = async (fn: string, input: unknown) => {
    estado.chamadas.push({ fn, input });
    if (estado.servicoErro) throw estado.servicoErro;
    return { ok: fn, id: CARGA };
  };
  return {
    ...real,
    criarCargaEscrita: (input: unknown) => chamar("criarCargaEscrita", input),
    atualizarCargaEscrita: (input: unknown) => chamar("atualizarCargaEscrita", input),
    listarPedidosElegiveisCargaEscrita: (input: unknown) =>
      chamar("listarPedidosElegiveisCargaEscrita", input),
    adicionarPedidosCargaEscrita: (input: unknown) => chamar("adicionarPedidosCargaEscrita", input),
    removerPedidoCargaEscrita: (input: unknown) => chamar("removerPedidoCargaEscrita", input),
  };
});

import { POST as postCarga } from "@/app/api/v1/expedicao-bff/cargas/route";
import { PATCH as patchCarga } from "@/app/api/v1/expedicao-bff/cargas/[id]/route";
import {
  GET as getOrders,
  POST as postOrders,
} from "@/app/api/v1/expedicao-bff/cargas/[id]/orders/route";
import { DELETE as deleteOrder } from "@/app/api/v1/expedicao-bff/cargas/[id]/orders/[orderId]/route";
import { CargaEscritaError } from "@/lib/expedicao-bff/cargas-escrita";
import { CARGAS_CONSOLE_HEADERS } from "@/lib/expedicao-bff/cargas-console";

function req(
  path: string,
  init: { method?: string; body?: unknown; headers?: Record<string, string>; rawBody?: string } = {},
): NextRequest {
  const headers = new Headers(init.headers);
  if ((init.body !== undefined || init.rawBody !== undefined) && !headers.has("content-type")) {
    headers.set("content-type", "application/json");
  }
  if (!headers.has("idempotency-key")) headers.set("idempotency-key", IDEM);
  return new NextRequest(`http://localhost${path}`, {
    method: init.method ?? "POST",
    headers,
    ...(init.rawBody !== undefined
      ? { body: init.rawBody }
      : init.body !== undefined
        ? { body: JSON.stringify(init.body) }
        : {}),
  });
}

function ctx<T extends Record<string, string>>(params: T) {
  return { params: Promise.resolve(params) };
}

function esperaHeaders(res: Response) {
  expect(res.headers.get("cache-control")).toBe("no-store, private");
  expect(res.headers.get("pragma")).toBe("no-cache");
  expect(res.headers.get("x-content-type-options")).toBe("nosniff");
  expect(res.headers.get("x-request-id")).toBeTruthy();
  for (const [k, v] of Object.entries(CARGAS_CONSOLE_HEADERS)) {
    expect(res.headers.get(k.toLowerCase())).toBe(v);
  }
}

beforeEach(() => {
  vi.clearAllMocks();
  estado.naoAutenticado = false;
  estado.escopoNegado = false;
  estado.papel = "agent";
  estado.authCalls.length = 0;
  estado.reservaModo = "livre";
  estado.reservas.length = 0;
  estado.finalizadas.length = 0;
  estado.abortadas = 0;
  estado.servicoErro = null;
  estado.chamadas.length = 0;
});

describe("POST /api/v1/expedicao-bff/cargas", () => {
  it("agent cria com 201, Idempotency-Key/endpoint/hash e headers do contrato", async () => {
    const res = await postCarga(req("/api/v1/expedicao-bff/cargas", { body: { order_ids: [ORDER] } }));
    expect(res.status).toBe(201);
    esperaHeaders(res);
    expect(await res.json()).toEqual({ data: { ok: "criarCargaEscrita", id: CARGA } });
    expect(estado.chamadas[0]?.input).toMatchObject({
      organizationId: ORG,
      usuarioId: USER,
      entrada: { order_ids: [ORDER] },
    });
    expect(estado.reservas[0]).toMatchObject({
      orgId: ORG,
      endpoint: "POST /api/v1/expedicao-bff/cargas",
      chave: IDEM,
    });
    expect(estado.finalizadas[0]).toMatchObject({ status: 201 });
    expect(estado.authCalls[0]).toMatchObject({ escopo: "expedicao:write" });
  });

  it("viewer/sem sessão/tenant header/escopo negado → 403/401/400/403 com headers do contrato", async () => {
    estado.papel = "viewer";
    const r1 = await postCarga(req("/api/v1/expedicao-bff/cargas", { body: { order_ids: [] } }));
    expect(r1.status).toBe(403);
    esperaHeaders(r1);
    expect((await r1.json()).error.code).toBe("forbidden_role");

    estado.naoAutenticado = true;
    const r2 = await postCarga(req("/api/v1/expedicao-bff/cargas", { body: { order_ids: [] } }));
    expect(r2.status).toBe(401);
    esperaHeaders(r2);

    estado.naoAutenticado = false;
    estado.papel = "agent";
    const r3 = await postCarga(
      req("/api/v1/expedicao-bff/cargas", {
        body: { order_ids: [] },
        headers: { "x-organization-id": "0b000000-0000-4000-8000-000000000002" },
      }),
    );
    expect(r3.status).toBe(400);
    esperaHeaders(r3);

    estado.escopoNegado = true;
    const r4 = await postCarga(req("/api/v1/expedicao-bff/cargas", { body: { order_ids: [] } }));
    expect(r4.status).toBe(403);
    esperaHeaders(r4);
  });

  it("corpo estrito: chave extra/tenant → 422, query → 422, sem chamar serviço nem reservar idempotência", async () => {
    const r1 = await postCarga(
      req("/api/v1/expedicao-bff/cargas", {
        body: { order_ids: [], organization_id: "0b000000-0000-4000-8000-000000000002" },
      }),
    );
    expect(r1.status).toBe(422);
    esperaHeaders(r1);
    expect(estado.chamadas).toHaveLength(0);
    expect(estado.reservas).toHaveLength(0);

    const r2 = await postCarga(req("/api/v1/expedicao-bff/cargas?foo=1", { body: { order_ids: [] } }));
    expect(r2.status).toBe(422);
    expect((await r2.json()).error.code).toBe("validacao");

    const r3 = await postCarga(
      req("/api/v1/expedicao-bff/cargas", { body: { order_ids: ["nao-uuid"] } }),
    );
    expect(r3.status).toBe(422);
    expect((await r3.json()).error.code).toBe("validation_failed");
  });

  it("Idempotency-Key ausente/inválida → 422; content-type errado → 415; payload grande → 413", async () => {
    const semIdem = new NextRequest("http://localhost/api/v1/expedicao-bff/cargas", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ order_ids: [] }),
    });
    const r1 = await postCarga(semIdem);
    expect(r1.status).toBe(422);
    esperaHeaders(r1);
    expect((await r1.json()).error.code).toBe("validation_failed");

    const r2 = await postCarga(
      req("/api/v1/expedicao-bff/cargas", {
        body: { order_ids: [] },
        headers: { "content-type": "text/plain" },
      }),
    );
    expect(r2.status).toBe(415);
    esperaHeaders(r2);

    const r3 = await postCarga(
      req("/api/v1/expedicao-bff/cargas", {
        body: { order_ids: [], veiculo_tipo: "x".repeat(40 * 1024) },
      }),
    );
    expect(r3.status).toBe(413);
    esperaHeaders(r3);
  });

  it("idempotência: replay devolve resposta gravada com Idempotency-Replayed sem executar; conflito/em_andamento → 409; erro reserva → 503", async () => {
    estado.reservaModo = "replay";
    const r1 = await postCarga(req("/api/v1/expedicao-bff/cargas", { body: { order_ids: [] } }));
    expect(r1.status).toBe(201);
    expect(r1.headers.get("idempotency-replayed")).toBe("true");
    expect(await r1.json()).toEqual({ data: { id: "carga-replay" } });
    expect(estado.chamadas).toHaveLength(0);
    esperaHeaders(r1);

    estado.reservaModo = "conflito";
    const r2 = await postCarga(req("/api/v1/expedicao-bff/cargas", { body: { order_ids: [] } }));
    expect(r2.status).toBe(409);
    expect((await r2.json()).error.code).toBe("idempotency_conflict");
    esperaHeaders(r2);

    estado.reservaModo = "em_andamento";
    const r3 = await postCarga(req("/api/v1/expedicao-bff/cargas", { body: { order_ids: [] } }));
    expect(r3.status).toBe(409);
    expect((await r3.json()).error.code).toBe("idempotency_in_progress");

    estado.reservaModo = "erro";
    const r4 = await postCarga(req("/api/v1/expedicao-bff/cargas", { body: { order_ids: [] } }));
    expect(r4.status).toBe(503);
    expect((await r4.json()).error.code).toBe("unavailable");
  });

  it("erro de negócio do serviço → status/código preservados e reserva abortada; erro genérico → 500 sem vazar detalhe", async () => {
    estado.servicoErro = new CargaEscritaError(
      "validation_failed",
      422,
      "Um dos pedidos já está em outra carga.",
    );
    const r1 = await postCarga(req("/api/v1/expedicao-bff/cargas", { body: { order_ids: [] } }));
    expect(r1.status).toBe(422);
    expect((await r1.json()).error).toMatchObject({
      code: "validation_failed",
      message: "Um dos pedidos já está em outra carga.",
    });
    expect(estado.abortadas).toBe(1);
    expect(estado.finalizadas).toHaveLength(0);

    estado.servicoErro = new Error("senha=segredo stack trace");
    const r2 = await postCarga(req("/api/v1/expedicao-bff/cargas", { body: { order_ids: [] } }));
    expect(r2.status).toBe(500);
    const corpo = await r2.json();
    expect(corpo.error.code).toBe("internal_error");
    expect(JSON.stringify(corpo)).not.toContain("segredo");
    esperaHeaders(r2);
  });
});

describe("PATCH /api/v1/expedicao-bff/cargas/:id", () => {
  it("agent e manager passam papel gerente conforme sessão", async () => {
    const r1 = await patchCarga(
      req(`/api/v1/expedicao-bff/cargas/${CARGA}`, {
        method: "PATCH",
        body: { status: "em_rota" },
      }),
      ctx({ id: CARGA }),
    );
    expect(r1.status).toBe(200);
    esperaHeaders(r1);
    expect(estado.chamadas[0]?.input).toMatchObject({
      organizationId: ORG,
      cargaId: CARGA,
      gerente: false,
      dados: { status: "em_rota" },
    });

    estado.papel = "manager";
    await patchCarga(
      req(`/api/v1/expedicao-bff/cargas/${CARGA}`, {
        method: "PATCH",
        body: { placa: "XYZ9K88" },
      }),
      ctx({ id: CARGA }),
    );
    expect(estado.chamadas[1]?.input).toMatchObject({ gerente: true, dados: { placa: "XYZ9K88" } });
  });

  it("corpo estrito/query/idempotência inválidos → 422 validacao/validation_failed sem chamar serviço", async () => {
    const r1 = await patchCarga(
      req(`/api/v1/expedicao-bff/cargas/${CARGA}`, {
        method: "PATCH",
        body: { tenant: "x" },
      }),
      ctx({ id: CARGA }),
    );
    expect(r1.status).toBe(422);
    expect((await r1.json()).error.code).toBe("validation_failed");

    const r2 = await patchCarga(
      req(`/api/v1/expedicao-bff/cargas/${CARGA}?x=1`, {
        method: "PATCH",
        body: { placa: "XYZ9K88" },
      }),
      ctx({ id: CARGA }),
    );
    expect(r2.status).toBe(422);
    expect((await r2.json()).error.code).toBe("validacao");
    expect(estado.chamadas).toHaveLength(0);
  });
});

describe("GET/POST /api/v1/expedicao-bff/cargas/:id/orders", () => {
  it("GET valida query estrita case-sensitive/sem repetição/limites e chama o serviço", async () => {
    const r1 = await getOrders(
      req(`/api/v1/expedicao-bff/cargas/${CARGA}/orders?foo=1`, { method: "GET" }),
      ctx({ id: CARGA }),
    );
    expect(r1.status).toBe(422);
    expect((await r1.json()).error.code).toBe("validacao");
    esperaHeaders(r1);

    const r2 = await getOrders(
      req(`/api/v1/expedicao-bff/cargas/${CARGA}/orders?Status=aprovado`, { method: "GET" }),
      ctx({ id: CARGA }),
    );
    expect(r2.status).toBe(422);

    const r3 = await getOrders(
      req(`/api/v1/expedicao-bff/cargas/${CARGA}/orders?pagina=1&pagina=2`, { method: "GET" }),
      ctx({ id: CARGA }),
    );
    expect(r3.status).toBe(422);

    const r4 = await getOrders(
      req(`/api/v1/expedicao-bff/cargas/${CARGA}/orders?limite=201`, { method: "GET" }),
      ctx({ id: CARGA }),
    );
    expect(r4.status).toBe(422);

    estado.papel = "viewer";
    const r5 = await getOrders(
      req(
        `/api/v1/expedicao-bff/cargas/${CARGA}/orders?pagina=2&limite=10&status=aprovado&busca=cliente`,
        { method: "GET" },
      ),
      ctx({ id: CARGA }),
    );
    expect(r5.status).toBe(200);
    esperaHeaders(r5);
    expect(estado.chamadas[0]?.input).toMatchObject({
      organizationId: ORG,
      cargaId: CARGA,
      filtros: { pagina: 2, limite: 10, status: "aprovado", busca: "cliente" },
    });
  });

  it("POST adiciona pedidos (201) e valida corpo estrito/limite/query/idempotência", async () => {
    estado.papel = "agent";
    const ok = await postOrders(
      req(`/api/v1/expedicao-bff/cargas/${CARGA}/orders`, {
        body: { order_ids: [ORDER, ORDER_2] },
      }),
      ctx({ id: CARGA }),
    );
    expect(ok.status).toBe(201);
    esperaHeaders(ok);
    expect(estado.chamadas[0]?.input).toMatchObject({
      organizationId: ORG,
      cargaId: CARGA,
      orderIds: [ORDER, ORDER_2],
    });

    const vazio = await postOrders(
      req(`/api/v1/expedicao-bff/cargas/${CARGA}/orders`, { body: { order_ids: [] } }),
      ctx({ id: CARGA }),
    );
    expect(vazio.status).toBe(422);

    const muitos = await postOrders(
      req(`/api/v1/expedicao-bff/cargas/${CARGA}/orders`, {
        body: {
          order_ids: Array.from(
            { length: 201 },
            (_, i) => `d0000000-0000-4000-8000-${String(i).padStart(12, "0")}`,
          ),
        },
      }),
      ctx({ id: CARGA }),
    );
    expect(muitos.status).toBe(422);

    const extracampo = await postOrders(
      req(`/api/v1/expedicao-bff/cargas/${CARGA}/orders`, {
        body: { order_ids: [ORDER], organization_id: ORG },
      }),
      ctx({ id: CARGA }),
    );
    expect(extracampo.status).toBe(422);

    estado.papel = "viewer";
    const negado = await postOrders(
      req(`/api/v1/expedicao-bff/cargas/${CARGA}/orders`, { body: { order_ids: [ORDER] } }),
      ctx({ id: CARGA }),
    );
    expect(negado.status).toBe(403);
    esperaHeaders(negado);
  });
});

describe("DELETE /api/v1/expedicao-bff/cargas/:id/orders/:orderId", () => {
  it("agent remove pedido (200) sem corpo e com Idempotency-Key", async () => {
    estado.papel = "agent";
    const res = await deleteOrder(
      req(`/api/v1/expedicao-bff/cargas/${CARGA}/orders/${ORDER}`, { method: "DELETE" }),
      ctx({ id: CARGA, orderId: ORDER }),
    );
    expect(res.status).toBe(200);
    esperaHeaders(res);
    expect(estado.chamadas[0]?.input).toMatchObject({
      organizationId: ORG,
      cargaId: CARGA,
      orderId: ORDER,
    });
    expect(estado.reservas[0]?.endpoint).toBe(
      "DELETE /api/v1/expedicao-bff/cargas/:id/orders/:orderId",
    );
  });

  it("viewer negado 403, idempotência ausente 422 e query 422", async () => {
    estado.papel = "viewer";
    const r1 = await deleteOrder(
      req(`/api/v1/expedicao-bff/cargas/${CARGA}/orders/${ORDER}`, { method: "DELETE" }),
      ctx({ id: CARGA, orderId: ORDER }),
    );
    expect(r1.status).toBe(403);
    esperaHeaders(r1);

    estado.papel = "agent";
    const semIdem = new NextRequest(
      `http://localhost/api/v1/expedicao-bff/cargas/${CARGA}/orders/${ORDER}`,
      { method: "DELETE" },
    );
    const r2 = await deleteOrder(semIdem, ctx({ id: CARGA, orderId: ORDER }));
    expect(r2.status).toBe(422);

    const r3 = await deleteOrder(
      req(`/api/v1/expedicao-bff/cargas/${CARGA}/orders/${ORDER}?foo=1`, { method: "DELETE" }),
      ctx({ id: CARGA, orderId: ORDER }),
    );
    expect(r3.status).toBe(422);
    expect((await r3.json()).error.code).toBe("validacao");
  });
});
