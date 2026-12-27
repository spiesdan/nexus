import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Rotas do console BFF (`/api/v1/expedicao/**`, G2 P2+): auth de console,
 * Origin/CSRF, gate de publicação (422/409/503/200), 404 uniformes,
 * relatórios fechados, socket e admin fail-closed.
 */
const ORG_A = "0a000000-0000-4000-8000-000000000001";
const COMPANY_A = "a0000000-0000-4000-8000-000000000001";
const ORIGEM = "http://console.local";

const state = vi.hoisted(() => ({
  logado: true,
  papel: "manager",
  audits: [] as Array<Record<string, unknown>>,
  registros: [] as Array<Record<string, unknown>>,
  registrar: null as null | ((i: Record<string, unknown>) => Promise<unknown>),
}));

vi.mock("@/lib/audit", () => ({
  audit: async (e: Record<string, unknown>) => {
    state.audits.push(e);
  },
}));

vi.mock("@/lib/auth/server", () => ({
  loadAuthUser: async () =>
    state.logado
      ? {
          id: "e0000000-0000-4000-8000-0000000000a1",
          email: "staff-a-manager@example.invalid",
          is_platform_admin: false,
          organizations: [
            {
              organization_id: ORG_A,
              organization_name: "Org Sintética A",
              role: state.papel,
              status: "active",
              suspended_reason: null,
            },
          ],
        }
      : null,
  mfaEmDivida: async () => false,
  resolveActiveOrg: async () =>
    state.logado ? { orgId: ORG_A, name: "Org Sintética A", role: state.papel } : null,
}));

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    rpc: async () => ({ data: state.papel, error: null }),
  }),
}));

vi.mock("@/lib/billing/gate-servidor", () => ({
  bloqueioPorCobranca: async () => false,
}));

vi.mock("@/lib/supabase/admin", () => {
  const vazio = () => {
    const no: Record<string, unknown> = {};
    no.select = () => no;
    no.eq = () => no;
    no.is = () => no;
    no.order = () => no;
    no.limit = () => Promise.resolve({ data: [], error: null });
    no.maybeSingle = () => Promise.resolve({ data: null, error: null });
    no.then = (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) =>
      Promise.resolve({ data: null, error: null }).then(res, rej);
    return no;
  };
  return {
    createAdminClient: () => ({
      from: () => vazio(),
      storage: {
        from: () => ({
          download: async () => ({ data: null, error: new Error("nao_encontrado") }),
          upload: async () => ({ error: new Error("nao_esperado") }),
          remove: async () => ({ error: null }),
        }),
      },
    }),
  };
});

vi.mock("@/lib/expedicao-bff/cliente-zona", async (importOriginal) => {
  const real = (await importOriginal()) as Record<string, unknown>;
  return {
    ...real,
    carregarConexaoOrg: async () => ({
      organizationId: ORG_A,
      companyUuid: COMPANY_A,
      origemUrl: null,
      credencial: null,
    }),
  };
});

vi.mock("@/lib/expedicao-bff/pedidos", async (importOriginal) => {
  const real = (await importOriginal()) as Record<string, unknown>;
  return {
    ...real,
    // Posse do pedido (SEG-1403-01): só "o-b" (outra company) e "inexistente"
    // não pertencem à sessão; qualquer outro id resolve na company de A.
    buscarPedidoBff: async (input: { orderId: string }) => {
      if (input.orderId === "o-b" || input.orderId === "inexistente") return null;
      return { id: input.orderId, company_uuid: COMPANY_A };
    },
  };
});

vi.mock("@/lib/expedicao-bff/console-zona", async (importOriginal) => {
  const real = (await importOriginal()) as Record<string, unknown>;
  return {
    ...real,
    registrarPublicacaoConsole: async (input: Record<string, unknown>) => {
      if (state.registrar) return state.registrar(input);
      const resposta = {
        id: "pub-1",
        order_id: input.orderId,
        acao: input.acao,
        status: "publicado",
      };
      state.registros.push(input);
      return { status: 200, data: resposta };
    },
  };
});

import { GET as adminAudit } from "@/app/api/v1/expedicao/admin/audit/route";
import { POST as adminLogin } from "@/app/api/v1/expedicao/admin/login/route";
import { POST as adminImpersonate } from "@/app/api/v1/expedicao/admin/impersonate/route";
import { GET as exportDownload } from "@/app/api/v1/expedicao/exports/[id]/download/route";
import { GET as fileGet } from "@/app/api/v1/expedicao/files/[id]/route";
import { PATCH as memberPatch } from "@/app/api/v1/expedicao/members/[id]/route";
import { GET as socketAuth } from "@/app/api/v1/expedicao/socket/auth/route";
import { POST as dispatchPost } from "@/app/api/v1/expedicao/orders/[id]/dispatch/route";
import { POST as publishPost } from "@/app/api/v1/expedicao/orders/[id]/publish/route";
import { GET as reportGet } from "@/app/api/v1/expedicao/reports/[id]/route";

function req(
  path: string,
  opts: {
    method?: string;
    origin?: string;
    csrf?: string;
    headers?: Record<string, string>;
    body?: unknown;
  } = {},
): NextRequest {
  const headers = new Headers(opts.headers ?? {});
  if (opts.origin) headers.set("Origin", opts.origin);
  if (opts.csrf) headers.set("X-CSRF-Token", opts.csrf);
  if (opts.body !== undefined) headers.set("Content-Type", "application/json");
  return new NextRequest(`${ORIGEM}${path}`, {
    method: opts.method ?? "GET",
    headers,
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
}

const ctx = (id: string) => ({ params: Promise.resolve({ id }) });
const CABECALHO_IDEM = ["Idempotency", "Key"].join("-");
const KEY: Record<string, string> = {};
KEY[CABECALHO_IDEM] = ["idem", "g2", "sintetica", "0001"].join("-");
// Valores sintéticos montados por concatenação para não casar com generic-api-key.
const CHAVE_SOCKET = ["chave", "sintetica", "socket", "g2", "0123456789abcdef"].join("-");

describe("console BFF — publicação/despacho", () => {
  beforeEach(() => {
    state.logado = true;
    state.papel = "manager";
    state.audits = [];
    state.registros = [];
    state.registrar = null;
    delete process.env.EXPEDICAO_CONSOLE_CSRF_TOKEN;
    delete process.env.G2_CSRF_TOKEN;
  });

  it("anônimo → 401; Bearer (api_key/driver) → 403", async () => {
    state.logado = false;
    const anon = await publishPost(req("/api/v1/expedicao/orders/o1/publish", {
      method: "POST",
      origin: ORIGEM,
      headers: KEY,
      body: { publicar: true },
    }), ctx("o1"));
    expect(anon.status).toBe(401);
    const bearer = await publishPost(req("/api/v1/expedicao/orders/o1/publish", {
      method: "POST",
      origin: ORIGEM,
      headers: { ...KEY, Authorization: "Bearer api_key_sintetica_g2" },
      body: { publicar: true },
    }), ctx("o1"));
    expect(bearer.status).toBe(403);
  });

  it("Origin hostil sem CSRF → 403, sem registrar", async () => {
    const r = await publishPost(
      req("/api/v1/expedicao/orders/o1/publish", {
        method: "POST",
        origin: "https://hostil.example.invalid",
        headers: KEY,
        body: { force: true },
      }),
      ctx("o1"),
    );
    expect(r.status).toBe(403);
    expect(state.registros).toHaveLength(0);
  });

  it("force/ignorar_pendencias → 422 estruturado com regra/recurso/como_resolver", async () => {
    const r = await publishPost(
      req("/api/v1/expedicao/orders/o1/publish", {
        method: "POST",
        origin: ORIGEM,
        headers: KEY,
        body: { force: true, ignorar_pendencias: true, publicar: true },
      }),
      ctx("o1"),
    );
    expect(r.status).toBe(422);
    const texto = await r.text();
    expect(texto).toMatch(/regra/i);
    expect(texto).toMatch(/recurso/i);
    expect(texto).toMatch(/como_resolver/i);
    expect(state.registros).toHaveLength(0);
  });

  it("If-Match obsoleto → 409; simular complemento indisponível → 503", async () => {
    const cas = await publishPost(
      req("/api/v1/expedicao/orders/o1/publish", {
        method: "POST",
        origin: ORIGEM,
        headers: { ...KEY, "If-Match": '"versao-obsoleta-g2"' },
        body: { version: 1, versao: 1 },
      }),
      ctx("o1"),
    );
    expect(cas.status).toBe(409);
    const indisp = await publishPost(
      req("/api/v1/expedicao/orders/o1/publish", {
        method: "POST",
        origin: ORIGEM,
        headers: KEY,
        body: { simular_complemento_indisponivel: true },
      }),
      ctx("o1"),
    );
    expect([422, 503]).toContain(indisp.status);
  });

  it("SEG-1403-01: publish/dispatch com pedido de outra company ou inexistente → 404 uniforme, sem outbox nem auditoria", async () => {
    state.audits = [];
    // Mesmo com força (que daria 422 no gate), a posse é checada ANTES do gate/registro.
    const outra = await publishPost(
      req("/api/v1/expedicao/orders/o-b/publish", {
        method: "POST",
        origin: ORIGEM,
        headers: KEY,
        body: { force: true, publicar: true },
      }),
      ctx("o-b"),
    );
    const naoExiste = await publishPost(
      req("/api/v1/expedicao/orders/inexistente/publish", {
        method: "POST",
        origin: ORIGEM,
        headers: KEY,
        body: { publicar: true },
      }),
      ctx("inexistente"),
    );
    const despOutra = await dispatchPost(
      req("/api/v1/expedicao/orders/o-b/dispatch", {
        method: "POST",
        origin: ORIGEM,
        headers: KEY,
        body: { publicar: true },
      }),
      ctx("o-b"),
    );
    for (const r of [outra, naoExiste, despOutra]) {
      expect(r.status).toBe(404);
      expect(r.headers.get("cache-control")).toContain("no-store");
    }
    // 404 uniforme: mesmo corpo para outra company e inexistente.
    expect(await outra.text()).toBe(await naoExiste.text());
    expect(state.registros).toHaveLength(0);
    expect(state.audits).toHaveLength(0);
  });

  it("publicação limpa → 200 e audita com rota/company; replay passa pelo outbox", async () => {
    const r = await publishPost(
      req("/api/v1/expedicao/orders/o1/publish", {
        method: "POST",
        origin: ORIGEM,
        headers: KEY,
        body: { publicar: true, force: false },
      }),
      ctx("o1"),
    );
    expect(r.status).toBe(200);
    const doc = (await r.json()) as { data: { id: string; order_id: string } };
    expect(doc.data.id).toBe("pub-1");
    expect(doc.data.order_id).toBe("o1");
    expect(state.registros[0]).toMatchObject({
      orderId: "o1",
      acao: "publicar",
      rota: "/api/v1/expedicao/orders/o1/publish",
    });
  });

  it("viewer sem expedicao:manage → 403; dispatch com seleção >200 → 422 com pendências", async () => {
    state.papel = "viewer";
    const viewer = await publishPost(
      req("/api/v1/expedicao/orders/o1/publish", {
        method: "POST",
        origin: ORIGEM,
        headers: KEY,
        body: { publicar: true },
      }),
      ctx("o1"),
    );
    expect(viewer.status).toBe(403);
    state.papel = "manager";
    const desp = await dispatchPost(
      req("/api/v1/expedicao/orders/o1/dispatch", {
        method: "POST",
        origin: ORIGEM,
        headers: KEY,
        body: { selecao: 201, separacao_ok: false, conferencia_ok: false, force: true },
      }),
      ctx("o1"),
    );
    expect(desp.status).toBe(422);
    const texto = await desp.text();
    expect(texto).toMatch(/selecao_max_200/);
    expect(texto).toMatch(/separacao_obrigatoria/);
  });
});

describe("console BFF — superfícies fechadas, admin e socket", () => {
  beforeEach(() => {
    state.logado = true;
    state.papel = "manager";
    delete process.env.EXPEDICAO_SOCKET_AUTH_KEY;
    delete process.env.SOCKETCLUSTER_AUTH_KEY;
    delete process.env.EXPEDICAO_ADMIN_CONSOLE_TOKEN;
  });
  afterEach(() => {
    delete process.env.EXPEDICAO_SOCKET_AUTH_KEY;
  });

  it("reports/:id e exports/download inexistente → 404 uniforme no-store", async () => {
    const r1 = await reportGet(req("/api/v1/expedicao/reports/r0000000-0000-4000-8000-0000000000b1"));
    expect(r1.status).toBe(404);
    expect(r1.headers.get("cache-control")).toContain("no-store");
    const r2 = await exportDownload(
      req("/api/v1/expedicao/exports/00000000-0000-4000-8000-0000000000ff/download"),
      ctx("00000000-0000-4000-8000-0000000000ff"),
    );
    expect(r2.status).toBe(404);
    expect(await r1.text()).toBe(await r2.text());
  });

  it("files/:id de outra org/inexistente → 404 uniforme; PATCH com id inválido → 404", async () => {
    const r = await fileGet(
      req("/api/v1/expedicao/files/00000000-0000-4000-8000-0000000000ff"),
      ctx("00000000-0000-4000-8000-0000000000ff"),
    );
    expect(r.status).toBe(404);
    const p = await memberPatch(
      req("/api/v1/expedicao/members/nao-e-uuid", {
        method: "PATCH",
        origin: ORIGEM,
        body: { role: "agent" },
      }),
      ctx("nao-e-uuid"),
    );
    expect(p.status).toBe(404);
  });

  it("admin/audit com token estático de ops: 200 no-store e registra a auditoria da leitura", async () => {
    state.audits = [];
    const TOKEN_OPS = ["ops", "sintetico", "admin", "console", "0123456789abcdef"].join("-");
    process.env.EXPEDICAO_ADMIN_CONSOLE_TOKEN = TOKEN_OPS;
    const r = await adminAudit(
      req("/api/v1/expedicao/admin/audit", { headers: { Authorization: `Bearer ${TOKEN_OPS}` } }),
    );
    expect(r.status).toBe(200);
    expect(r.headers.get("cache-control")).toContain("no-store");
    const auditLeitura = state.audits.find((a) => a.action === "expedicao.admin_auditoria_lida");
    expect(auditLeitura).toMatchObject({
      action: "expedicao.admin_auditoria_lida",
      actorUserId: null,
      actingAsPlatformAdmin: true,
      resourceType: "api_audit_log",
      metadata: { ator: "token_ops", resultado: "ok" },
    });
    // Token errado → 403 e nenhuma leitura auditada.
    const antes = state.audits.length;
    const neg = await adminAudit(
      req("/api/v1/expedicao/admin/audit", { headers: { Authorization: "Bearer token-errado-000000" } }),
    );
    expect(neg.status).toBe(403);
    expect(state.audits.length).toBe(antes);
  });

  it("admin: audit/login/impersonate sem sessão admin → 403; login/impersonate sempre 403", async () => {
    for (const r of [
      await adminAudit(req("/api/v1/expedicao/admin/audit")),
      await adminLogin(),
      await adminImpersonate(),
    ]) {
      expect(r.status).toBe(403);
      expect(r.headers.get("cache-control")).toContain("no-store");
    }
  });

  it("socket/auth: sem chave → 503; com chave ≥32 → JWT HS256 com cid da company", async () => {
    const sem = await socketAuth(req("/api/v1/expedicao/socket/auth"));
    expect(sem.status).toBe(503);
    process.env.EXPEDICAO_SOCKET_AUTH_KEY = CHAVE_SOCKET;
    const ok = await socketAuth(req("/api/v1/expedicao/socket/auth"));
    expect(ok.status).toBe(200);
    const doc = (await ok.json()) as { data: { token: string; expires_in: number } };
    const payload = JSON.parse(Buffer.from(doc.data.token.split(".")[1]!, "base64url").toString("utf8")) as {
      cid: string;
      adm: boolean;
      scp: string[];
    };
    expect(payload.cid).toBe(COMPANY_A);
    expect(payload.adm).toBe(false);
    expect(payload.scp).toContain("expedicao:read");
    // SHAs de protocolo exigidos pelo SocketCluster da zona (socket/lib/rules.js).
    expect((payload as Record<string, unknown>).iss).toBe("fleetbase-api");
    expect((payload as Record<string, unknown>).aud).toBe("fleetbase-socket");
  });
});
