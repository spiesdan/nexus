import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * BFF de domínio /api/v1/expedicao-bff/** (P1, A-03a/A-03b/C-04/C-08):
 * sessão `exs_` revalidada (401 após logout/revogação), tenant nunca vindo do
 * request, 404 uniforme cross-org, papel/escopo fechados, gate fail-closed,
 * arquivo privado com headers seguros e token nunca exposto na resposta/log.
 */
const ORG_A = "0e0402aa-0000-4000-8000-0000000000a1";
const ORG_B = "0e0402aa-0000-4000-8000-0000000000b1";
const USER_A = "0e0402aa-1111-4000-8000-0000000000a1";
const COMPANY_A = "0e0402aa-2222-4000-8000-0000000000a1";
const SESSION_ID = "0e0402aa-3333-4000-8000-0000000000a1";
const JTI = "0e0402aa-4444-4000-8000-0000000000a1";
const ALVO = "0e0402aa-5555-4000-8000-0000000000a1";
const ARQUIVO_ID = "0e0402aa-6666-4000-8000-0000000000a1";
const TOKEN = `exs_${"A".repeat(48)}`;
const UUID_RE = /^[0-9a-f-]{36}$/i;

function pngSintetico(): Buffer {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const chunk = (tipo: string, dados: Buffer) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(dados.length, 0);
    return Buffer.concat([len, Buffer.from(tipo, "ascii"), dados, Buffer.alloc(4)]);
  };
  return Buffer.concat([
    sig,
    chunk("IHDR", Buffer.alloc(13, 0)),
    chunk("IDAT", Buffer.from([0x00, 0x01])),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

interface SessaoFake {
  id: string;
  organizationId: string;
  userId: string;
  papel: "viewer" | "agent" | "manager";
  companyUuid: string;
  scope: string[];
  expiraEm: string;
  jti: string;
}

const state = vi.hoisted(() => ({
  sessao: {
    id: "0e0402aa-3333-4000-8000-0000000000a1",
    organizationId: "0e0402aa-0000-4000-8000-0000000000a1",
    userId: "0e0402aa-1111-4000-8000-0000000000a1",
    papel: "manager",
    companyUuid: "0e0402aa-2222-4000-8000-0000000000a1",
    scope: ["expedicao:read", "expedicao:write", "expedicao:dispatch", "expedicao:manage"],
    expiraEm: "2099-01-01T00:00:00.000Z",
    jti: "0e0402aa-4444-4000-8000-0000000000a1",
  } as SessaoFake,
  sessaoValida: true,
  audits: [] as Array<Record<string, unknown>>,
  membros: new Map<string, { id: string; organization_id: string; user_id: string; role: string; revoked_at: string | null }>(),
  adminCount: 2,
  targetRoleUpdates: [] as Array<Record<string, unknown>>,
  arquivos: new Map<string, Record<string, unknown>>(),
  arquivoBytes: new Map<string, Buffer>(),
  uploaded: [] as Array<{ path: string; bytes: Buffer }>,
  orderResult: null as unknown,
  publishResult: null as unknown,
  buscarErro: null as Error | null,
}));

vi.mock("@/lib/expedicao-bff/sessao", () => ({
  validarSessaoSso: async (token: string) =>
    token === `exs_${"A".repeat(48)}` && state.sessaoValida ? state.sessao : null,
  revogarSessaoSso: async (token: string) => {
    if (token === `exs_${"A".repeat(48)}` && state.sessaoValida) {
      state.sessaoValida = false;
      return true;
    }
    return false;
  },
}));

vi.mock("@/lib/auth/rate-limit", () => ({
  authRateLimited: vi.fn(async () => false),
}));

vi.mock("@/lib/billing/gate-servidor", () => ({
  bloqueioPorCobranca: vi.fn(async () => false),
}));

vi.mock("@/lib/audit", () => ({
  audit: vi.fn(async (entrada: Record<string, unknown>) => {
    state.audits.push(entrada);
  }),
}));

vi.mock("@/lib/expedicao-bff/pedidos", async (importOriginal) => {
  const actual = await importOriginal<{
    PedidoIndisponivelError: unknown;
    corpoPublicacaoSchema: unknown;
  }>();
  return {
    ...actual,
    buscarPedidoBff: vi.fn(async () => {
      if (state.buscarErro) throw state.buscarErro;
      return state.orderResult as never;
    }),
    publicarPedidoBff: vi.fn(async () => state.publishResult as never),
  };
});

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (table: string) => {
      const q: { filtros: Record<string, unknown>; updateRow: Record<string, unknown> | null } = {
        filtros: {},
        updateRow: null,
      };
      const builder = {
        select: (_cols?: unknown, _opts?: unknown) => builder,
        eq: (col: string, val: unknown) => {
          q.filtros[col] = val;
          return builder;
        },
        in: (col: string, vals: unknown[]) => {
          q.filtros[col] = vals;
          return builder;
        },
        is: (col: string, val: unknown) => {
          q.filtros[`is:${col}`] = val;
          return builder;
        },
        insert: (row: Record<string, unknown>) => {
          q.updateRow = row;
          return builder;
        },
        upsert: (row: Record<string, unknown>) => {
          q.updateRow = row;
          return builder;
        },
        update: (row: Record<string, unknown>) => {
          q.updateRow = row;
          return builder;
        },
        maybeSingle: async () => {
          if (table === "user_organizations") {
            if (q.updateRow) {
              state.targetRoleUpdates.push(q.updateRow);
              return { data: { id: "m1" }, error: null };
            }
            const chave = `${String(q.filtros.organization_id)}:${String(q.filtros.user_id)}`;
            const m = state.membros.get(chave) ?? null;
            return { data: m, error: null };
          }
          if (table === "expedicao_bff_tokens_fleetbase") {
            return { data: { id: "token-1" }, error: null };
          }
          if (table === "expedicao_bff_arquivos") {
            if (q.updateRow) {
              const id = ARQUIVO_ID;
              const row = { id, ...q.updateRow };
              state.arquivos.set(id, row);
              return { data: { id }, error: null };
            }
            if (q.filtros.id) {
              const row = state.arquivos.get(String(q.filtros.id)) ?? null;
              if (!row || row.organization_id !== q.filtros.organization_id) {
                return { data: null, error: null };
              }
              return { data: row, error: null };
            }
            return { data: null, error: null };
          }
          return { data: null, error: null };
        },
        then: (resolve: (v: unknown) => unknown) => {
          if (table === "user_organizations" && q.updateRow === null) {
            if (q.filtros.role) {
              return Promise.resolve({ data: null, error: null, count: state.adminCount }).then(
                resolve,
              );
            }
            if (q.updateRow) {
              state.targetRoleUpdates.push(q.updateRow);
              return Promise.resolve({ data: null, error: null }).then(resolve);
            }
          }
          if (table === "expedicao_bff_tokens_fleetbase" || table === "user_organizations") {
            if (q.updateRow) {
              if (table === "user_organizations") state.targetRoleUpdates.push(q.updateRow);
              return Promise.resolve({ data: null, error: null }).then(resolve);
            }
          }
          return Promise.resolve({ data: null, error: null }).then(resolve);
        },
      };
      return builder;
    },
    storage: {
      from: () => ({
        upload: async (path: string, bytes: Buffer) => {
          state.uploaded.push({ path, bytes });
          return { error: null };
        },
        remove: async () => ({ error: null }),
        download: async (path: string) => {
          const row = [...state.arquivos.values()].find((r) => r.storage_path === path);
          if (!row) return { data: null, error: { message: "not found" } };
          const bytes = state.arquivoBytes.get(path) ?? Buffer.alloc(0);
          return { data: new Blob([new Uint8Array(bytes)]), error: null };
        },
      }),
    },
  }),
}));

function req(
  path: string,
  opts: {
    method?: string;
    body?: string | Buffer;
    headers?: Record<string, string>;
    token?: string | null;
  } = {},
) {
  const headers = new Headers(opts.headers ?? {});
  if (opts.token !== null) headers.set("authorization", `Bearer ${opts.token ?? TOKEN}`);
  return new NextRequest(`https://app.invalid${path}`, {
    method: opts.method ?? "GET",
    headers,
    body: opts.body as BodyInit | undefined,
  });
}

beforeEach(() => {
  state.sessao = {
    id: SESSION_ID,
    organizationId: ORG_A,
    userId: USER_A,
    papel: "manager",
    companyUuid: COMPANY_A,
    scope: ["expedicao:read", "expedicao:write", "expedicao:dispatch", "expedicao:manage"],
    expiraEm: "2099-01-01T00:00:00.000Z",
    jti: JTI,
  };
  state.sessaoValida = true;
  state.audits = [];
  state.membros = new Map([
    [`${ORG_A}:${USER_A}`, { id: "caller-a", organization_id: ORG_A, user_id: USER_A, role: "admin", revoked_at: null }],
    [`${ORG_A}:${ALVO}`, { id: "m1", organization_id: ORG_A, user_id: ALVO, role: "agent", revoked_at: null }],
    [`${ORG_B}:${ALVO}`, { id: "m2", organization_id: ORG_B, user_id: ALVO, role: "agent", revoked_at: null }],
  ]);
  state.adminCount = 2;
  state.targetRoleUpdates = [];
  state.arquivos = new Map();
  state.arquivoBytes = new Map();
  state.uploaded = [];
  state.orderResult = null;
  state.publishResult = null;
  state.buscarErro = null;
});

afterEach(() => {
  vi.clearAllMocks();
});

describe("GET /api/v1/expedicao-bff/session", () => {
  it("sessão válida → 200 com identidade/scope, no-store e sem token no corpo", async () => {
    const { GET } = await import("@/app/api/v1/expedicao-bff/session/route");
    const res = await GET(req("/api/v1/expedicao-bff/session"));
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const texto = await res.text();
    expect(texto).not.toContain(TOKEN);
    expect(JSON.parse(texto)).toMatchObject({
      data: {
        session_id: SESSION_ID,
        user_id: USER_A,
        organization_id: ORG_A,
        company_uuid: COMPANY_A,
        papel: "manager",
      },
    });
  });

  it("token ausente/inválido/revogado → 401 uniforme; tenant por header ou query → 400", async () => {
    const { GET } = await import("@/app/api/v1/expedicao-bff/session/route");
    expect((await GET(req("/api/v1/expedicao-bff/session", { token: null }))).status).toBe(401);
    // Cookie de sessão do Nexus não abre o BFF: a auth é só Bearer exs_.
    expect(
      (
        await GET(
          req("/api/v1/expedicao-bff/session", {
            token: null,
            headers: { cookie: "sb-nexus-auth=token-de-sessao-qualquer" },
          }),
        )
      ).status,
    ).toBe(401);
    expect(
      (await GET(req("/api/v1/expedicao-bff/session", { token: "exs_curto" }))).status,
    ).toBe(401);
    expect(
      (await GET(req("/api/v1/expedicao-bff/session?organization_id=" + ORG_B))).status,
    ).toBe(400);
    expect(
      (await GET(req("/api/v1/expedicao-bff/session", { headers: { "x-org": ORG_B } }))).status,
    ).toBe(400);
    expect(
      (await GET(req("/api/v1/expedicao-bff/session?with=orders"))).status,
    ).toBe(400);
    state.sessaoValida = false;
    expect((await GET(req("/api/v1/expedicao-bff/session"))).status).toBe(401);
  });
});

describe("POST /api/v1/expedicao-bff/session/logout", () => {
  it("revoga a sessão e o token Fleetbase; reuso do token antigo → 401", async () => {
    const { POST } = await import("@/app/api/v1/expedicao-bff/session/logout/route");
    const { GET } = await import("@/app/api/v1/expedicao-bff/session/route");
    const res = await POST(req("/api/v1/expedicao-bff/session/logout", { method: "POST" }));
    expect(res.status).toBe(200);
    const textoLogout = await res.text();
    expect(textoLogout).not.toContain(TOKEN);
    expect(JSON.parse(textoLogout)).toEqual({ data: { revoked: true } });
    expect(state.audits.some((a) => a.action === "expedicao.bff_logout")).toBe(true);

    const depois = await GET(req("/api/v1/expedicao-bff/session"));
    expect(depois.status).toBe(401);
  });
});

describe("PATCH /api/v1/expedicao-bff/members/:id", () => {
  it("admin da org altera papel na própria org; viewer é 403; alvo de outra org é 404 uniforme; corpo extra é 422", async () => {
    const { PATCH } = await import("@/app/api/v1/expedicao-bff/members/[id]/route");
    const body = JSON.stringify({ role: "viewer" });
    const ok = await PATCH(
      req(`/api/v1/expedicao-bff/members/${ALVO}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body,
      }),
      { params: Promise.resolve({ id: ALVO }) },
    );
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({ data: { user_id: ALVO, papel: "viewer" } });
    expect(state.targetRoleUpdates).toHaveLength(1);
    expect(state.audits.some((a) => a.action === "expedicao.bff_membro_papel_alterado")).toBe(true);

    const semAlvo = await PATCH(
      req(`/api/v1/expedicao-bff/members/${"0e0402aa-9999-4000-8000-0000000000a1"}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body,
      }),
      { params: Promise.resolve({ id: "0e0402aa-9999-4000-8000-0000000000a1" }) },
    );
    expect(semAlvo.status).toBe(404);

    const extra = await PATCH(
      req(`/api/v1/expedicao-bff/members/${ALVO}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ role: "viewer", organization_id: ORG_B }),
      }),
      { params: Promise.resolve({ id: ALVO }) },
    );
    expect(extra.status).toBe(422);

    state.sessao = { ...state.sessao, papel: "viewer", scope: ["expedicao:read"] };
    const negado = await PATCH(
      req(`/api/v1/expedicao-bff/members/${ALVO}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body,
      }),
      { params: Promise.resolve({ id: ALVO }) },
    );
    expect(negado.status).toBe(403);
    expect(state.targetRoleUpdates).toHaveLength(1);

    // Sessão antiga rebaixada/revogada: 401 e zero nova escrita.
    state.sessao = {
      id: SESSION_ID,
      organizationId: ORG_A,
      userId: USER_A,
      papel: "manager",
      companyUuid: COMPANY_A,
      scope: ["expedicao:read", "expedicao:write", "expedicao:dispatch", "expedicao:manage"],
      expiraEm: "2099-01-01T00:00:00.000Z",
      jti: JTI,
    };
    state.sessaoValida = false;
    const antigo = await PATCH(
      req(`/api/v1/expedicao-bff/members/${ALVO}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body,
      }),
      { params: Promise.resolve({ id: ALVO }) },
    );
    expect(antigo.status).toBe(401);
    expect(state.targetRoleUpdates).toHaveLength(1);
  });

  it("F-2: manager da org (ou papel SSO manager sem ser admin) não altera par nem admin → 403 auditado, zero escrita", async () => {
    const { PATCH } = await import("@/app/api/v1/expedicao-bff/members/[id]/route");
    const body = JSON.stringify({ role: "viewer" });
    // Caller com papel SSO manager, mas vínculo na org é manager (não admin).
    state.membros.set(`${ORG_A}:${USER_A}`, {
      id: "caller-a",
      organization_id: ORG_A,
      user_id: USER_A,
      role: "manager",
      revoked_at: null,
    });
    // Alvo é admin: manager não pode rebaixar admin.
    state.membros.set(`${ORG_A}:${ALVO}`, {
      id: "m1",
      organization_id: ORG_A,
      user_id: ALVO,
      role: "admin",
      revoked_at: null,
    });
    const res = await PATCH(
      req(`/api/v1/expedicao-bff/members/${ALVO}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body,
      }),
      { params: Promise.resolve({ id: ALVO }) },
    );
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({
      error: { code: "forbidden_role", message: "Permissão insuficiente." },
    });
    expect(state.targetRoleUpdates).toHaveLength(0);
    expect(
      state.audits.some(
        (a) =>
          a.action === "expedicao.bff_acesso_negado" &&
          (a.metadata as { motivo?: string } | undefined)?.motivo === "membro_requer_admin_org",
      ),
    ).toBe(true);

    // Manager também não altera par (agent).
    state.membros.set(`${ORG_A}:${ALVO}`, {
      id: "m1",
      organization_id: ORG_A,
      user_id: ALVO,
      role: "agent",
      revoked_at: null,
    });
    const par = await PATCH(
      req(`/api/v1/expedicao-bff/members/${ALVO}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body,
      }),
      { params: Promise.resolve({ id: ALVO }) },
    );
    expect(par.status).toBe(403);
    expect(state.targetRoleUpdates).toHaveLength(0);
  });

  it("F-2: admin não rebaixa o último admin (contagem só role='admin') → 409; com 2 admins, pode", async () => {
    const { PATCH } = await import("@/app/api/v1/expedicao-bff/members/[id]/route");
    const body = JSON.stringify({ role: "viewer" });
    state.membros.set(`${ORG_A}:${ALVO}`, {
      id: "m1",
      organization_id: ORG_A,
      user_id: ALVO,
      role: "admin",
      revoked_at: null,
    });
    state.adminCount = 1;
    const ultimo = await PATCH(
      req(`/api/v1/expedicao-bff/members/${ALVO}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body,
      }),
      { params: Promise.resolve({ id: ALVO }) },
    );
    expect(ultimo.status).toBe(409);
    expect(await ultimo.json()).toEqual({
      error: {
        code: "state_conflict",
        message: "Não é possível rebaixar o último admin do tenant.",
      },
    });
    expect(state.targetRoleUpdates).toHaveLength(0);

    // Dois admins ativos: um admin pode rebaixar o outro (regra canônica).
    state.adminCount = 2;
    const ok = await PATCH(
      req(`/api/v1/expedicao-bff/members/${ALVO}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body,
      }),
      { params: Promise.resolve({ id: ALVO }) },
    );
    expect(ok.status).toBe(200);
    expect(state.targetRoleUpdates).toHaveLength(1);
  });
});

describe("GET /api/v1/expedicao-bff/orders/:id e publish", () => {
  it("pedido próprio → 200 sem token; inexistente/de outra company → 404 uniforme", async () => {
    const { GET } = await import("@/app/api/v1/expedicao-bff/orders/[id]/route");
    state.orderResult = { id: "o-1", company_uuid: COMPANY_A, status: "aberto" };
    const ok = await GET(req("/api/v1/expedicao-bff/orders/o-1"), {
      params: Promise.resolve({ id: "o-1" }),
    });
    expect(ok.status).toBe(200);
    const texto = await ok.text();
    expect(texto).not.toContain(TOKEN);
    expect(JSON.parse(texto)).toEqual({
      data: { pedido: { id: "o-1", company_uuid: COMPANY_A, status: "aberto" } },
    });

    state.orderResult = null;
    const inexistente = await GET(req("/api/v1/expedicao-bff/orders/o-2"), {
      params: Promise.resolve({ id: "o-2" }),
    });
    expect(inexistente.status).toBe(404);
    expect(await inexistente.json()).toEqual({
      error: { code: "not_found", message: "Recurso não encontrado." },
    });
  });

  it("publish exige manager, Idempotency-Key e corpo estrito; gate 422/503 não publica", async () => {
    const { POST } = await import("@/app/api/v1/expedicao-bff/orders/[id]/publish/route");
    const baseHeaders = {
      "content-type": "application/json",
      "idempotency-key": "idem-sintetica-0001",
    };
    state.publishResult = { ok: true, status: 200, data: { publicado: true } };
    const ok = await POST(
      req("/api/v1/expedicao-bff/orders/o-1/publish", {
        method: "POST",
        headers: baseHeaders,
        body: JSON.stringify({ versao: 1 }),
      }),
      { params: Promise.resolve({ id: "o-1" }) },
    );
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({ data: { publicado: true } });

    const semIdem = await POST(
      req("/api/v1/expedicao-bff/orders/o-1/publish", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ versao: 1 }),
      }),
      { params: Promise.resolve({ id: "o-1" }) },
    );
    expect(semIdem.status).toBe(422);

    const extra = await POST(
      req("/api/v1/expedicao-bff/orders/o-1/publish", {
        method: "POST",
        headers: baseHeaders,
        body: JSON.stringify({ versao: 1, organization_id: ORG_B }),
      }),
      { params: Promise.resolve({ id: "o-1" }) },
    );
    expect(extra.status).toBe(422);

    state.publishResult = {
      ok: false,
      status: 422,
      codigo: "unprocessable_entity",
      pendencias: [{ regra: "google_check", recurso: "destino-1", motivo: "pendente", como_resolver: "check" }],
    };
    const bloqueada = await POST(
      req("/api/v1/expedicao-bff/orders/o-1/publish", {
        method: "POST",
        headers: baseHeaders,
        body: JSON.stringify({ versao: 1 }),
      }),
      { params: Promise.resolve({ id: "o-1" }) },
    );
    expect(bloqueada.status).toBe(422);
    expect((await bloqueada.json()).error.details.pendencias[0].regra).toBe("google_check");

    state.publishResult = { ok: false, status: 503, codigo: "unavailable" };
    const semComplemento = await POST(
      req("/api/v1/expedicao-bff/orders/o-1/publish", {
        method: "POST",
        headers: baseHeaders,
        body: JSON.stringify({ versao: 1 }),
      }),
      { params: Promise.resolve({ id: "o-1" }) },
    );
    expect(semComplemento.status).toBe(503);

    state.publishResult = { ok: true, status: 200, data: {} };
    state.sessao = {
      ...state.sessao,
      papel: "agent",
      scope: ["expedicao:read", "expedicao:write", "expedicao:dispatch"],
    };
    const negado = await POST(
      req("/api/v1/expedicao-bff/orders/o-1/publish", {
        method: "POST",
        headers: baseHeaders,
        body: JSON.stringify({ versao: 1 }),
      }),
      { params: Promise.resolve({ id: "o-1" }) },
    );
    expect(negado.status).toBe(403);
  });
});

describe("arquivos privados (C-04)", () => {
  it("upload valida MIME/magic e grava no bucket privado; GET próprio baixa com attachment+nosniff; outra org → 404", async () => {
    const { POST } = await import("@/app/api/v1/expedicao-bff/files/route");
    const { GET } = await import("@/app/api/v1/expedicao-bff/files/[id]/route");
    const bytes = pngSintetico();
    const up = await POST(
      req("/api/v1/expedicao-bff/files", {
        method: "POST",
        headers: {
          "content-type": "image/png",
          "x-expedicao-filename": "../../prova.png",
        },
        body: bytes,
      }),
    );
    expect(up.status).toBe(201);
    const body = await up.json();
    expect(body.data.arquivo.id).toBe(ARQUIVO_ID);
    expect(body.data.arquivo.nome_sanitizado).toBe("prova.png");
    expect(state.uploaded).toHaveLength(1);
    expect(state.uploaded[0]!.path.startsWith(`${ORG_A}/`)).toBe(true);
    expect(state.arquivos.get(ARQUIVO_ID)?.bucket).toBe("expedicao-provas");
    // L5: todo arquivo nasce com expira_em (ISO futuro) para o expurgo.
    const expira = state.arquivos.get(ARQUIVO_ID)?.expira_em;
    expect(typeof expira).toBe("string");
    expect(new Date(String(expira)).getTime()).toBeGreaterThan(Date.now());

    const row = state.arquivos.get(ARQUIVO_ID)!;
    state.arquivoBytes.set(String(row.storage_path), bytes);

    const down = await GET(req(`/api/v1/expedicao-bff/files/${ARQUIVO_ID}`), {
      params: Promise.resolve({ id: ARQUIVO_ID }),
    });
    expect(down.status).toBe(200);
    expect(down.headers.get("content-disposition")).toBe('attachment; filename="prova.png"');
    expect(down.headers.get("x-content-type-options")).toBe("nosniff");
    expect(down.headers.get("cache-control")).toBe("private, no-store");
    // G2 ADV-FILE-*: resposta não ecoa o caminho/ID no header.
    expect(down.headers.get("x-pathname")).toBeNull();
    expect(Buffer.from(await down.arrayBuffer()).equals(bytes)).toBe(true);

    // Outra org não enxerga o arquivo (404 uniforme, zero download).
    state.sessao = {
      id: SESSION_ID,
      organizationId: ORG_B,
      userId: USER_A,
      papel: "manager",
      companyUuid: "0e0402aa-2222-4000-8000-0000000000b1",
      scope: ["expedicao:read", "expedicao:manage"],
      expiraEm: "2099-01-01T00:00:00.000Z",
      jti: JTI,
    };
    const alheio = await GET(req(`/api/v1/expedicao-bff/files/${ARQUIVO_ID}`), {
      params: Promise.resolve({ id: ARQUIVO_ID }),
    });
    expect(alheio.status).toBe(404);
    expect(alheio.headers.get("x-pathname")).toBeNull();

    // SVG/polyglot recusado sem upload.
    state.sessao = { ...state.sessao, organizationId: ORG_A, companyUuid: COMPANY_A, scope: ["expedicao:read", "expedicao:write"] };
    const svg = await POST(
      req("/api/v1/expedicao-bff/files", {
        method: "POST",
        headers: { "content-type": "image/svg+xml", "x-expedicao-filename": "x.svg" },
        body: Buffer.from("<svg></svg>", "ascii"),
      }),
    );
    expect(svg.status).toBe(415);
    expect(state.uploaded).toHaveLength(1);
    expect(UUID_RE.test(ARQUIVO_ID)).toBe(true);
  });
});
