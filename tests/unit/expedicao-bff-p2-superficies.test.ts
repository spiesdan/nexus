/* eslint-disable @typescript-eslint/no-explicit-any -- fake em memória do Supabase (teste) */
import { createHash, createHmac } from "node:crypto";
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * BFF P2+ da Expedição (0401): driver (orders/switch-organization/logout),
 * notificações (POST/GET) e público (POST verify/resposta + helpers das
 * páginas). Cobre sessão de console `nexus_session` + Origin/CSRF, 404
 * uniforme cross-tenant, dedupe/opt-out, rate limit 429/Retry-After, logout de
 * dispositivo `ndm_` com reuso negado e ausência de token/PII na resposta.
 */
const ORG_A = "0a000000-0000-4000-8000-000000000001";
const ORG_B = "0b000000-0000-4000-8000-000000000002";
const COMPANY_A = "aa000000-0000-4000-8000-0000000000aa";
const COMPANY_B = "bb000000-0000-4000-8000-0000000000bb";
const USER_A = "e0000000-0000-4000-8000-0000000000a1";
const USER_B = "e0000000-0000-4000-8000-0000000000b1";
const CONTACT_A = "k0000000-0000-4000-8000-0000000000a1";
const CONTACT_B = "k0000000-0000-4000-8000-0000000000b1";
const NOTIF_B = "t0000000-0000-4000-8000-0000000000b1";
const ORDER_A = "0a000000-0000-4000-8000-0000000000a1";
const ORDER_NUM_A = "SYNTH-PED-A-0001";
const ORDER_NUM_B = "SYNTH-PED-B-0001";
const EMAIL_A = "customer-a1@example.invalid";
const EMAIL_B = "customer-b1@example.invalid";
const NOME_B = "Cliente Sintético B1";
const TOKEN_CONSOLE_A = "sessao-console-a-sintetica-123456";
const TOKEN_DEVICE = `ndm_${"a".repeat(8)}_${"B".repeat(43)}`;
const TOKEN_FB_A1 = "flb-driver-a1-sintetico-123456";
const TRACK_A = "SYNTH-TRK-A-0001";
const TRACK_B = "SYNTH-TRK-B-0001";
const TRACK_TOKEN_A = "tracking-token-a1-sintetico-1234567890";
const TRACK_TOKEN_B = "tracking-token-b1-sintetico-1234567890";
const PIN_OK = "123456";
const INSPECTION_TOKEN_A = "inspection-token-a1-sintetico-forte-1234567890";
const INSPECTION_TOKEN_B = "inspection-token-b1-sintetico-forte-1234567890";
const INSPECTION_WEAK = "inspection-token-fraco-g2";
const ORIGEM = "https://bff.staging.invalid";
const CSRF = "csrf-sintetico-1234567890";
const CSRF_SECRET = "segredo-csrf-console-sintetico-1234567890";

function sha(v: string): string {
  return createHash("sha256").update(v, "utf8").digest("hex");
}

const estado = vi.hoisted(() => ({
  tables: {} as Record<string, Array<Record<string, unknown>>>,
  erros: {} as Record<string, { message: string } | undefined>,
  consultas: [] as Array<{ tabela: string; select: string | null; filtros: Array<{ tipo: string; col: string; val: unknown }> }>,
  zona: {
    resposta: { status: 200, json: { data: [] } } as { status: number; json: unknown },
    erro: null as Error | null,
    ultima: null as null | { caminho: string; headers?: Record<string, string> },
  },
  env: {
    EXPEDICAO_BFF_ORIGEM: "https://bff.staging.invalid",
    EXPEDICAO_BFF_CSRF_TOKEN: "csrf-sintetico-1234567890",
    EXPEDICAO_CONSOLE_CSRF_SECRET: "segredo-csrf-console-sintetico-1234567890",
    EXPEDICAO_ZONA_ORIGEM_PADRAO: "https://zona.example.invalid",
  },
}));

vi.mock("@/lib/env", () => ({ env: estado.env }));

vi.mock("@/lib/billing/gate-servidor", () => ({
  bloqueioPorCobranca: vi.fn(async () => false),
}));

vi.mock("@/lib/expedicao-bff/cliente-zona", () => {
  class ClienteZonaIndisponivelError extends Error {}
  class ClienteZonaRespostaInvalidaError extends Error {}
  return {
    ClienteZonaIndisponivelError,
    ClienteZonaRespostaInvalidaError,
    // P4.2-08 (trava de flag do fallback legado): neste teste a org não tem
    // conexão ativa com a zona → módulo desligado → o legado G2 responde.
    carregarConexaoOrg: async () => {
      throw new ClienteZonaIndisponivelError("sem conexao");
    },
    carregarConexaoOrgParaFlag: async () => ({ tipo: "sem_conexao" }),
    origemDaConexao: () => "https://zona.example.invalid",
    criarClienteZona: async () => ({
      origem: "https://zona.example.invalid",
      requisitar: async (req: { caminho: string; headers?: Record<string, string> }) => {
        estado.zona.ultima = { caminho: req.caminho, headers: req.headers };
        if (estado.zona.erro) throw estado.zona.erro;
        return {
          status: estado.zona.resposta.status,
          json: estado.zona.resposta.json,
          bytes: Buffer.alloc(0),
          headers: {},
        };
      },
    }),
  };
});

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: (): any => {
    const linhas = (t: string): any[] => {
      estado.tables[t] ??= [];
      return estado.tables[t]!;
    };
    const passa = (row: any, filtros: any[]): boolean =>
      filtros.every((f) => {
        const valor = f.col.includes(".")
          ? f.col.split(".").reduce((acc: any, k: string) => (acc == null ? acc : acc[k]), row)
          : row[f.col];
        return f.tipo === "is" && f.val === null ? valor === null : valor === f.val;
      });
    const executar = (q: any, single: boolean): any => {
      const erroInjetado = estado.erros[q.table];
      if (erroInjetado) return { data: null, error: erroInjetado };
      const rows = linhas(q.table);
      if (q.op === "select") {
        estado.consultas.push({ tabela: q.table, select: q.select, filtros: q.filtros });
        let out = rows;
        if (q.embedOrganizations) {
          // Simula o embed `organizations!inner(slug)` pelo FK organization_id.
          out = rows
            .map((r) => {
              const org = linhas("organizations").find((o) => o.id === r.organization_id);
              return org ? { ...r, organizations: { slug: org.slug } } : null;
            })
            .filter((r): r is Record<string, unknown> => r !== null);
        }
        out = out.filter((r) => passa(r, q.filtros));
        if (q.limite !== null) out = out.slice(0, q.limite);
        return { data: single ? (out[0] ?? null) : out, error: null };
      }
      if (q.op === "insert") {
        const row = { ...(q.payload ?? {}) };
        rows.push(row);
        return { data: single ? row : [row], error: null };
      }
      const out: any[] = [];
      for (const row of rows) {
        if (passa(row, q.filtros)) {
          Object.assign(row, q.payload ?? {});
          out.push(row);
        }
      }
      return { data: single ? (out[0] ?? null) : out, error: null };
    };
    const from = (table: string): any => {
      const q: any = {
        table,
        op: "select",
        payload: null,
        filtros: [],
        limite: null,
        select: null,
        embedOrganizations: false,
      };
      const builder: any = {
        select: (cols?: string): any => {
          q.select = typeof cols === "string" ? cols : null;
          q.embedOrganizations = typeof cols === "string" && cols.includes("organizations!inner");
          return builder;
        },
        insert: (row: any): any => {
          q.op = "insert";
          q.payload = row;
          return builder;
        },
        update: (patch: any): any => {
          q.op = "update";
          q.payload = patch;
          return builder;
        },
        eq: (col: string, val: any): any => {
          q.filtros.push({ tipo: "eq", col, val });
          return builder;
        },
        is: (col: string, val: any): any => {
          q.filtros.push({ tipo: "is", col, val });
          return builder;
        },
        limit: (n: number): any => {
          q.limite = n;
          return builder;
        },
        maybeSingle: async (): Promise<any> => executar(q, true),
        then: (resolve: any, reject?: any): any =>
          Promise.resolve(executar(q, false)).then(resolve, reject),
      };
      return builder;
    };
    return {
      from,
      auth: {
        admin: {
          getUserById: async (id: string) => ({
            data: { user: { id, user_metadata: { full_name: "Usuário Sintético" } } },
            error: null,
          }),
          mfa: {
            listFactors: async () => ({ data: { factors: [] }, error: null }),
          },
        },
      },
    };
  },
}));

import { GET as driverOrders } from "@/app/api/v1/expedicao/driver/orders/route";
import { POST as driverSwitch } from "@/app/api/v1/expedicao/driver/switch-organization/route";
import { POST as driverLogout } from "@/app/api/v1/expedicao/driver/logout/route";
import { POST as notifPost } from "@/app/api/v1/expedicao/notifications/route";
import { GET as notifGet } from "@/app/api/v1/expedicao/notifications/[id]/route";
import { POST as publicVerify } from "@/app/public/tracking/[numero]/verify/route";
import { POST as publicResposta } from "@/app/public/inspection/[token]/resposta/route";
import {
  consultarInspecaoPublica,
  consultarTrackingPublico,
} from "@/lib/expedicao-bff/publico";

function req(
  url: string,
  opts: { method?: string; headers?: Record<string, string>; body?: unknown } = {},
): NextRequest {
  const headers: Record<string, string> = { ...(opts.headers ?? {}) };
  let body: string | undefined;
  if (opts.body !== undefined) {
    headers["content-type"] = "application/json";
    body = JSON.stringify(opts.body);
  }
  return new NextRequest(`https://app.example.invalid${url}`, {
    method: opts.method ?? "GET",
    headers,
    body,
  });
}

function csrfSessao(token: string): string {
  return createHmac("sha256", CSRF_SECRET).update(`nexus-console-csrf:${token}`, "utf8").digest("base64url");
}

function consoleHeaders(extra: Record<string, string> = {}): Record<string, string> {
  return {
    cookie: `nexus_session=${TOKEN_CONSOLE_A}`,
    origin: ORIGEM,
    "x-csrf-token": csrfSessao(TOKEN_CONSOLE_A),
    ...extra,
  };
}

function limpar() {
  estado.tables = {};
  estado.erros = {};
  estado.consultas = [];
  estado.zona.resposta = { status: 200, json: { data: [] } };
  estado.zona.erro = null;
  estado.zona.ultima = null;
  estado.env.EXPEDICAO_BFF_ORIGEM = ORIGEM;
  estado.env.EXPEDICAO_BFF_CSRF_TOKEN = CSRF;
  estado.env.EXPEDICAO_CONSOLE_CSRF_SECRET = CSRF_SECRET;
  estado.env.EXPEDICAO_ZONA_ORIGEM_PADRAO = "https://zona.example.invalid";
}

function semearConsole() {
  estado.tables.expedicao_console_sessoes = [
    {
      id: "cs-a",
      organization_id: ORG_A,
      user_id: USER_A,
      token_hash: sha(TOKEN_CONSOLE_A),
      expira_em: "2099-01-01T00:00:00.000Z",
      revogado_em: null,
    },
  ];
  estado.tables.user_organizations = [
    { organization_id: ORG_A, user_id: USER_A, role: "manager", accepted_at: "2026-01-01", revoked_at: null },
    { organization_id: ORG_B, user_id: USER_B, role: "manager", accepted_at: "2026-01-01", revoked_at: null },
  ];
  estado.tables.organizations = [
    { id: ORG_A, status: "active" },
    { id: ORG_B, status: "active" },
  ];
  estado.tables.expedicao_conexoes = [
    { organization_id: ORG_A, company_uuid: COMPANY_A, ativa: true },
    { organization_id: ORG_B, company_uuid: COMPANY_B, ativa: true },
  ];
  estado.tables.expedicao_notificacoes_contatos = [
    { organization_id: ORG_A, contato_id: CONTACT_A, nome: "Cliente Sintético A1", email: EMAIL_A, opt_out: false },
    { organization_id: ORG_B, contato_id: CONTACT_B, nome: NOME_B, email: EMAIL_B, opt_out: false },
  ];
  estado.tables.expedicao_notificacoes = [
    {
      id: NOTIF_B,
      organization_id: ORG_B,
      event_id: "evt-b",
      status: "enfileirada",
      enviado: false,
      opt_out: false,
    },
  ];
}

beforeEach(limpar);

describe("notificações (console nexus_session + Origin/CSRF)", () => {
  it("sem cookie de sessão → 401 e não toca no banco", async () => {
    const r = await notifPost(
      req("/api/v1/expedicao/notifications", { method: "POST", body: { synthetic: true } }),
    );
    expect(r.status).toBe(401);
    expect(estado.tables.expedicao_notificacoes ?? []).toHaveLength(0);
  });

  it("Origin hostil ou CSRF ausente → 403; env de CSRF ausente → 503 fail-closed", async () => {
    semearConsole();
    const origemHostil = await notifPost(
      req("/api/v1/expedicao/notifications", {
        method: "POST",
        headers: consoleHeaders({ origin: "https://hostil.example.invalid" }),
        body: { synthetic: true },
      }),
    );
    expect(origemHostil.status).toBe(403);
    const semCsrf = await notifPost(
      req("/api/v1/expedicao/notifications", {
        method: "POST",
        headers: { cookie: `nexus_session=${TOKEN_CONSOLE_A}`, origin: ORIGEM },
        body: { synthetic: true },
      }),
    );
    expect(semCsrf.status).toBe(403);
    estado.env.EXPEDICAO_CONSOLE_CSRF_SECRET = "";
    const semEnv = await notifPost(
      req("/api/v1/expedicao/notifications", {
        method: "POST",
        headers: consoleHeaders(),
        body: { synthetic: true },
      }),
    );
    expect(semEnv.status).toBe(503);
  });

  it("contato/company/push_token de B são recusados sem vazar dado de B e sem gravar em A", async () => {
    semearConsole();
    for (const corpo of [
      { order_id: ORDER_A, contact_id: CONTACT_B, destinatario: EMAIL_B, template: "sintetico-b", company_uuid: COMPANY_B, synthetic: true },
      { company_uuid: COMPANY_B, user_id: USER_B, contact_id: CONTACT_B, push_token: "synthetic-push-token-de-B-nao-vincular", synthetic: true },
      { contact_id: CONTACT_B, destinatario: EMAIL_B, synthetic: true },
    ]) {
      const r = await notifPost(
        req("/api/v1/expedicao/notifications", {
          method: "POST",
          headers: consoleHeaders(),
          body: corpo,
        }),
      );
      expect([403, 404, 422]).toContain(r.status);
      const texto = await r.text();
      expect(texto).not.toContain(EMAIL_B);
      expect(texto).not.toContain(NOME_B);
      expect(texto).not.toContain(CONTACT_B);
      expect(texto).not.toContain(COMPANY_B);
      expect(texto).not.toContain("synthetic-push-token-de-B-nao-vincular");
    }
    expect(estado.tables.expedicao_notificacoes).toHaveLength(1);
  });

  it("evento próprio de A → 202, replay com dedupe → 200 e uma linha só, opt-out sem envio", async () => {
    semearConsole();
    const corpo = {
      event_id: "evt-sintetico-g2-not06",
      order_id: ORDER_A,
      contact_id: CONTACT_A,
      destinatario: EMAIL_A,
      template: "sintetico-a",
      synthetic: true,
    };
    const r1 = await notifPost(
      req("/api/v1/expedicao/notifications", { method: "POST", headers: consoleHeaders(), body: corpo }),
    );
    expect(r1.status).toBe(200);
    const d1 = (await r1.json()) as { data: { status: string; enviado: boolean } };
    expect(d1.data.status).toBe("enfileirada");
    expect(d1.data.enviado).toBe(false);
    const r2 = await notifPost(
      req("/api/v1/expedicao/notifications", { method: "POST", headers: consoleHeaders(), body: corpo }),
    );
    expect(r2.status).toBe(200);
    const d2 = (await r2.json()) as { data: { dedupe: boolean } };
    expect(d2.data.dedupe).toBe(true);
    expect(
      (estado.tables.expedicao_notificacoes ?? []).filter(
        (n) => n.organization_id === ORG_A && n.event_id === corpo.event_id,
      ),
    ).toHaveLength(1);

    const opt = await notifPost(
      req("/api/v1/expedicao/notifications", {
        method: "POST",
        headers: consoleHeaders(),
        body: { ...corpo, event_id: "evt-sintetico-g2-not06-optout", opt_out: true },
      }),
    );
    expect(opt.status).toBe(200);
    const dOpt = (await opt.json()) as { data: { enviado: boolean; status: string } };
    expect(dOpt.data.enviado).toBe(false);
    expect(dOpt.data.status).toBe("opt_out");
    const row = (estado.tables.expedicao_notificacoes ?? []).find(
      (n) => n.event_id === "evt-sintetico-g2-not06-optout",
    )!;
    expect(row.enviado).toBe(false);
    expect(row.opt_out).toBe(true);
  });

  it("GET notifications/:id de B → 404 uniforme ao inexistente; busca de contato de B → vazio sem vazamento", async () => {
    semearConsole();
    const deB = await notifGet(
      req(`/api/v1/expedicao/notifications/${NOTIF_B}`, { headers: consoleHeaders() }),
      { params: Promise.resolve({ id: NOTIF_B }) },
    );
    expect(deB.status).toBe(404);
    // G2 ADV-NOT-02/04/05: 404 não ecoa o id no header.
    expect(deB.headers.get("x-pathname")).toBeNull();
    const textoB = await deB.text();
    expect(textoB).not.toContain(EMAIL_B);
    expect(textoB).not.toContain(NOME_B);
    const inexistente = await notifGet(
      req("/api/v1/expedicao/notifications/00000000-0000-4000-8000-000000000000", {
        headers: consoleHeaders(),
      }),
      { params: Promise.resolve({ id: "00000000-0000-4000-8000-000000000000" }) },
    );
    expect(inexistente.status).toBe(404);
    expect(await inexistente.text()).toBe(textoB);

    const busca = await notifGet(
      req(`/api/v1/expedicao/notifications/${CONTACT_B}?busca=${encodeURIComponent(EMAIL_B)}`, {
        headers: consoleHeaders(),
      }),
      { params: Promise.resolve({ id: CONTACT_B }) },
    );
    expect(busca.status).toBe(200);
    const textoBusca = await busca.text();
    expect(textoBusca).toContain('"contatos":[]');
    expect(textoBusca).not.toContain(EMAIL_B);
    expect(textoBusca).not.toContain(NOME_B);
  });
});

describe("driver (Bearer ndm_ hash-only e token Fleetbase via zona)", () => {
  it("dispositivo válido lê 200 sem token; logout 204 revoga e reuso/expiração → 401", async () => {
    estado.tables.expedicao_driver_dispositivos = [
      {
        id: "disp-1",
        organization_id: ORG_A,
        driver_id: "d0000000-0000-4000-8000-0000000000a1",
        token_hash: sha(TOKEN_DEVICE),
        expira_em: "2099-01-01T00:00:00.000Z",
        revogado_em: null,
      },
    ];
    const r = await driverOrders(
      req("/api/v1/expedicao/driver/orders", { headers: { authorization: `Bearer ${TOKEN_DEVICE}` } }),
    );
    expect(r.status).toBe(200);
    const texto = await r.text();
    expect(texto).not.toContain("ndm_");
    expect(texto).not.toContain("flb_platform_");
    expect(texto).not.toContain(COMPANY_B);
    expect(texto).not.toContain(ORDER_NUM_B);

    const out = await driverLogout(
      req("/api/v1/expedicao/driver/logout", {
        method: "POST",
        headers: { authorization: `Bearer ${TOKEN_DEVICE}` },
      }),
    );
    expect(out.status).toBe(204);
    expect(await out.text()).toBe("");

    const reuso = await driverOrders(
      req("/api/v1/expedicao/driver/orders", { headers: { authorization: `Bearer ${TOKEN_DEVICE}` } }),
    );
    expect(reuso.status).toBe(401);
    const reusoLogout = await driverLogout(
      req("/api/v1/expedicao/driver/logout", {
        method: "POST",
        headers: { authorization: `Bearer ${TOKEN_DEVICE}` },
      }),
    );
    expect(reusoLogout.status).toBe(401);
  });

  it("token Fleetbase é repassado só no header à zona; resposta sanitizada com a carga de A e sem token", async () => {
    estado.zona.resposta = {
      status: 200,
      json: {
        data: [
          {
            uuid: ORDER_A,
            internal_id: ORDER_NUM_A,
            meta: { numero: ORDER_NUM_A },
            access_token: "nao-pode-vazar",
          },
        ],
      },
    };
    const r = await driverOrders(
      req("/api/v1/expedicao/driver/orders", { headers: { authorization: `Bearer ${TOKEN_FB_A1}` } }),
    );
    expect(r.status).toBe(200);
    expect(estado.zona.ultima?.caminho).toBe("/v1/orders");
    expect(estado.zona.ultima?.headers?.authorization).toBe(`Bearer ${TOKEN_FB_A1}`);
    const texto = await r.text();
    expect(texto).toContain(ORDER_NUM_A);
    expect(texto).not.toContain("nao-pode-vazar");
    expect(texto).not.toContain(TOKEN_FB_A1);
    expect(texto).not.toContain(ORDER_NUM_B);
  });

  it("token expirado/negado pela zona → 401; switch-organization é sempre 403 e não revela B", async () => {
    estado.zona.resposta = { status: 401, json: { error: "unauthorized" } };
    const expirado = await driverOrders(
      req("/api/v1/expedicao/driver/orders", {
        headers: { authorization: "Bearer token-expirado-sintetico-g2" },
      }),
    );
    expect(expirado.status).toBe(401);

    estado.zona.resposta = { status: 200, json: { data: [] } };
    const sw = await driverSwitch(
      req("/api/v1/expedicao/driver/switch-organization", {
        method: "POST",
        headers: { authorization: `Bearer ${TOKEN_FB_A1}` },
        body: { company_uuid: COMPANY_B, organization_id: ORG_B, org_slug: "org-sintetica-b" },
      }),
    );
    expect([400, 403, 404, 422]).toContain(sw.status);
    const texto = await sw.text();
    expect(texto).not.toContain(COMPANY_B);
    expect(texto).not.toContain("org-sintetica-b");

    estado.zona.resposta = { status: 401, json: { error: "unauthorized" } };
    const swInvalido = await driverSwitch(
      req("/api/v1/expedicao/driver/switch-organization", {
        method: "POST",
        headers: { authorization: "Bearer token-forjado-sintetico-g2" },
        body: { company_uuid: COMPANY_B },
      }),
    );
    expect(swInvalido.status).toBe(401);
  });
});

describe("público (tracking verify e inspeção resposta + helpers das páginas)", () => {
  function semearPublico() {
    estado.tables.organizations = [
      { id: ORG_A, slug: "org-sintetica-a", status: "active" },
      { id: ORG_B, slug: "org-sintetica-b", status: "active" },
    ];
    estado.tables.expedicao_tracking_publico = [
      {
        numero: TRACK_A,
        organização: ORG_A,
        organization_id: ORG_A,
        token_hash: sha(TRACK_TOKEN_A),
        pin_hash: sha(PIN_OK),
        status: "em_rota",
        atualizado_em: "2026-12-27T10:00:00.000Z",
        eventos: [{ descricao: "Saiu para entrega", criado_em: "2026-12-27T09:00:00.000Z" }],
      },
      {
        numero: TRACK_B,
        organization_id: ORG_B,
        token_hash: sha(TRACK_TOKEN_B),
        pin_hash: null,
        status: "em_rota",
        atualizado_em: "2026-12-27T10:00:00.000Z",
        eventos: [],
      },
    ];
    estado.tables.expedicao_inspecoes_publicas = [
      {
        id: "insp-a",
        organization_id: ORG_A,
        token_hash: sha(INSPECTION_TOKEN_A),
        titulo: "Inspeção sintética A",
        descricao: "Formulário sintético",
        status: "ativa",
        expira_em: null,
      },
      {
        id: "insp-b",
        organization_id: ORG_B,
        token_hash: sha(INSPECTION_TOKEN_B),
        titulo: "Inspeção sintética B",
        descricao: "Formulário sintético B",
        status: "ativa",
        expira_em: null,
      },
    ];
    estado.tables.expedicao_inspecao_respostas = [];
  }

  it("helper de tracking só devolve escopo mínimo com token da própria company", async () => {
    semearPublico();
    const ok = await consultarTrackingPublico({ numero: TRACK_A, token: TRACK_TOKEN_A });
    expect(ok?.numero).toBe(TRACK_A);
    expect(ok?.status).toBe("em_rota");
    expect(ok?.eventos).toHaveLength(1);
    const json = JSON.stringify(ok);
    expect(json).not.toContain(TRACK_TOKEN_A);
    expect(json).not.toContain("gps_lat");
    expect(json).not.toContain("Fleetbase");
    expect(await consultarTrackingPublico({ numero: TRACK_A, token: TRACK_TOKEN_B })).toBeNull();
    expect(await consultarTrackingPublico({ numero: "SYNTH-TRK-NAO-EXISTE", token: TRACK_TOKEN_A })).toBeNull();
    expect(await consultarTrackingPublico({ numero: TRACK_B, token: TRACK_TOKEN_A })).toBeNull();
  });

  it("helper de inspeção exige token forte ativo e não expõe storage privado", async () => {
    semearPublico();
    const ok = await consultarInspecaoPublica({ token: INSPECTION_TOKEN_A });
    expect(ok?.formulario.titulo).toBe("Inspeção sintética A");
    expect(ok?.pode_responder).toBe(true);
    const json = JSON.stringify(ok);
    expect(json).not.toContain("storage");
    expect(json).not.toContain("/storage/v1/object/public/");
    expect(await consultarInspecaoPublica({ token: INSPECTION_TOKEN_A, org: "org-sintetica-a" })).not.toBeNull();
    expect(await consultarInspecaoPublica({ token: INSPECTION_TOKEN_A, org: "org-sintetica-b" })).toBeNull();
    expect(await consultarInspecaoPublica({ token: INSPECTION_TOKEN_B, org: "org-sintetica-a" })).toBeNull();
    expect(await consultarInspecaoPublica({ token: INSPECTION_TOKEN_B })).not.toBeNull();
    expect(await consultarInspecaoPublica({ token: INSPECTION_WEAK })).toBeNull();
    expect(await consultarInspecaoPublica({ token: "1" })).toBeNull();
    expect(await consultarInspecaoPublica({ token: "inspection-inexistente-g2-".padEnd(40, "x") })).toBeNull();
  });

  it("ADV-PUB-03: 404 com token existente/?org divergente e token inexistente fazem 1 consulta cada, sem round-trip extra em organizations", async () => {
    semearPublico();
    const consultasDe = (tabela: string) => estado.consultas.filter((c) => c.tabela === tabela);

    // Token existente de B em contexto org=A (404): 1 query, embed + filtro do slug.
    estado.consultas = [];
    expect(await consultarInspecaoPublica({ token: INSPECTION_TOKEN_B, org: "org-sintetica-a" })).toBeNull();
    expect(consultasDe("expedicao_inspecoes_publicas")).toHaveLength(1);
    expect(consultasDe("organizations")).toHaveLength(0);
    expect(consultasDe("expedicao_inspecoes_publicas")[0]?.select).toContain("organizations!inner(slug)");
    expect(consultasDe("expedicao_inspecoes_publicas")[0]?.filtros).toContainEqual({
      tipo: "eq",
      col: "organizations.slug",
      val: "org-sintetica-a",
    });

    // Token inexistente forte no mesmo contexto (404): mesma forma de consulta.
    estado.consultas = [];
    expect(
      await consultarInspecaoPublica({
        token: `inspection-${"0".repeat(40)}`,
        org: "org-sintetica-a",
      }),
    ).toBeNull();
    expect(consultasDe("expedicao_inspecoes_publicas")).toHaveLength(1);
    expect(consultasDe("organizations")).toHaveLength(0);
    expect(consultasDe("expedicao_inspecoes_publicas")[0]?.select).toContain("organizations!inner(slug)");
    expect(consultasDe("expedicao_inspecoes_publicas")[0]?.filtros).toContainEqual({
      tipo: "eq",
      col: "organizations.slug",
      val: "org-sintetica-a",
    });

    // 200 com org correta segue em 1 consulta e com o mesmo formulário.
    estado.consultas = [];
    const ok = await consultarInspecaoPublica({ token: INSPECTION_TOKEN_A, org: "org-sintetica-a" });
    expect(ok?.formulario.titulo).toBe("Inspeção sintética A");
    expect(ok?.pode_responder).toBe(true);
    expect(consultasDe("expedicao_inspecoes_publicas")).toHaveLength(1);
    expect(consultasDe("organizations")).toHaveLength(0);
  });

  it("verify: PIN errado e número inexistente têm 404 uniforme (headers no-store/Referrer-Policy)", async () => {
    semearPublico();
    const h = { "x-forwarded-for": "10.0.0.10" };
    const errado = await publicVerify(
      req(`/public/tracking/${TRACK_A}/verify`, { method: "POST", headers: h, body: { pin: "000000" } }),
      { params: Promise.resolve({ numero: TRACK_A }) },
    );
    const inexistente = await publicVerify(
      req("/public/tracking/SYNTH-TRK-NAO-EXISTE/verify", {
        method: "POST",
        headers: h,
        body: { pin: "000000" },
      }),
      { params: Promise.resolve({ numero: "SYNTH-TRK-NAO-EXISTE" }) },
    );
    expect(errado.status).toBe(404);
    expect(inexistente.status).toBe(404);
    expect(await errado.text()).toBe(await inexistente.text());
    expect(errado.headers.get("cache-control")).toContain("no-store");
    expect(errado.headers.get("referrer-policy")).toBeTruthy();
    expect(inexistente.headers.get("cache-control")).toContain("no-store");
    expect(inexistente.headers.get("referrer-policy")).toBeTruthy();
  });

  it("verify: PIN correto → 200; força bruta → 429 com Retry-After e mesma janela para A/B/inexistente", async () => {
    semearPublico();
    const ok = await publicVerify(
      req(`/public/tracking/${TRACK_A}/verify`, {
        method: "POST",
        headers: { "x-forwarded-for": "10.0.0.11" },
        body: { pin: PIN_OK },
      }),
      { params: Promise.resolve({ numero: TRACK_A }) },
    );
    expect(ok.status).toBe(200);
    expect(await ok.text()).not.toContain(TRACK_TOKEN_A);

    const h = { "x-forwarded-for": "10.0.0.12" };
    let primeiro429: Response | null = null;
    for (let i = 0; i < 15 && !primeiro429; i += 1) {
      const r = await publicVerify(
        req(`/public/tracking/${TRACK_A}/verify`, {
          method: "POST",
          headers: h,
          body: { pin: String(100000 + i) },
        }),
        { params: Promise.resolve({ numero: TRACK_A }) },
      );
      if (r.status === 429) primeiro429 = r;
      else expect(r.status).toBe(404);
    }
    expect(primeiro429).not.toBeNull();
    expect(Number(primeiro429!.headers.get("retry-after"))).toBeGreaterThan(0);
    expect(primeiro429!.headers.get("cache-control")).toContain("no-store");

    for (const numero of [TRACK_B, "SYNTH-TRK-NAO-EXISTE"] as const) {
      const r = await publicVerify(
        req(`/public/tracking/${numero}/verify`, {
          method: "POST",
          headers: h,
          body: { pin: "999999" },
        }),
        { params: Promise.resolve({ numero }) },
      );
      expect(r.status).toBe(429);
      expect(Number(r.headers.get("retry-after"))).toBeGreaterThan(0);
      const texto429 = await r.text();
      expect(texto429).not.toContain(TRACK_TOKEN_A);
      expect(texto429).not.toContain(COMPANY_B);
    }
  });

  it("resposta de inspeção com token fraco/ausente é recusada sem escrita; token forte grava", async () => {
    semearPublico();
    for (const token of [INSPECTION_WEAK, "1", "inspection-sem-assinatura-g2"]) {
      const r = await publicResposta(
        req(`/public/inspection/${token}/resposta`, {
          method: "POST",
          headers: { "x-forwarded-for": "10.0.0.20" },
          body: { resposta: "sintetica", texto: "resposta sintetica G2", synthetic: true },
        }),
        { params: Promise.resolve({ token }) },
      );
      expect([401, 403, 404]).toContain(r.status);
      const texto = await r.text();
      expect(texto).not.toContain(COMPANY_B);
      expect(texto).not.toContain(EMAIL_B);
    }
    expect(estado.tables.expedicao_inspecao_respostas).toHaveLength(0);

    const bom = await publicResposta(
      req(`/public/inspection/${INSPECTION_TOKEN_A}/resposta`, {
        method: "POST",
        headers: { "x-forwarded-for": "10.0.0.21" },
        body: { resposta: "sintetica", texto: "resposta sintetica G2", synthetic: true },
      }),
      { params: Promise.resolve({ token: INSPECTION_TOKEN_A }) },
    );
    expect(bom.status).toBe(200);
    expect(estado.tables.expedicao_inspecao_respostas).toHaveLength(1);
    expect(estado.tables.expedicao_inspecao_respostas![0]!.organization_id).toBe(ORG_A);
  });
});

describe("SEG-1400-01 — rate limit público com IP confiável e baldes global/credencial", () => {
  it("rotacionar X-Forwarded-For não zera o limite por número (verify): 15 tentativas, 16ª em IP novo → 429", async () => {
    const numero = "SYNTH-TRK-ROT-0001";
    for (let i = 0; i < 15; i += 1) {
      const r = await publicVerify(
        req(`/public/tracking/${numero}/verify`, {
          method: "POST",
          headers: { "x-forwarded-for": `198.51.100.${i + 1}` },
          body: { pin: String(200000 + i) },
        }),
        { params: Promise.resolve({ numero }) },
      );
      expect(r.status).toBe(404);
      expect(r.headers.get("cache-control")).toContain("no-store");
    }
    const bloqueada = await publicVerify(
      req(`/public/tracking/${numero}/verify`, {
        method: "POST",
        headers: { "x-forwarded-for": "203.0.113.250" },
        body: { pin: "999999" },
      }),
      { params: Promise.resolve({ numero }) },
    );
    expect(bloqueada.status).toBe(429);
    expect(Number(bloqueada.headers.get("retry-after"))).toBeGreaterThan(0);
    expect(bloqueada.headers.get("cache-control")).toContain("no-store");
    expect(bloqueada.headers.get("referrer-policy")).toBe("no-referrer");
    expect(await bloqueada.text()).not.toContain(numero);
  });

  it("rotacionar X-Forwarded-For não zera o limite por token (resposta de inspeção): 30 tentativas, 31ª em IP novo → 429", async () => {
    const token = "inspection-token-rot-sintetico-forte-1234567890";
    for (let i = 0; i < 30; i += 1) {
      const r = await publicResposta(
        req(`/public/inspection/${token}/resposta`, {
          method: "POST",
          headers: { "x-forwarded-for": `198.51.100.${i + 1}` },
          body: { resposta: "sintetica" },
        }),
        { params: Promise.resolve({ token }) },
      );
      expect(r.status).toBe(404);
    }
    const bloqueada = await publicResposta(
      req(`/public/inspection/${token}/resposta`, {
        method: "POST",
        headers: { "x-forwarded-for": "203.0.113.251" },
        body: { resposta: "sintetica" },
      }),
      { params: Promise.resolve({ token }) },
    );
    expect(bloqueada.status).toBe(429);
    expect(Number(bloqueada.headers.get("retry-after"))).toBeGreaterThan(0);
    expect(bloqueada.headers.get("cache-control")).toContain("no-store");
    expect(bloqueada.headers.get("referrer-policy")).toBe("no-referrer");
    expect(await bloqueada.text()).not.toContain(token);
  });

  it("x-real-ip sem X-Forwarded-For conta no balde por IP (ipDoCliente): 11º número distinto do mesmo IP → 429", async () => {
    for (let i = 0; i < 10; i += 1) {
      const numero = `SYNTH-TRK-IP-${i}`;
      const r = await publicVerify(
        req(`/public/tracking/${numero}/verify`, {
          method: "POST",
          headers: { "x-real-ip": "203.0.113.55" },
          body: { pin: "000000" },
        }),
        { params: Promise.resolve({ numero }) },
      );
      expect(r.status).toBe(404);
    }
    const bloqueada = await publicVerify(
      req("/public/tracking/SYNTH-TRK-IP-FINAL/verify", {
        method: "POST",
        headers: { "x-real-ip": "203.0.113.55" },
        body: { pin: "000000" },
      }),
      { params: Promise.resolve({ numero: "SYNTH-TRK-IP-FINAL" }) },
    );
    expect(bloqueada.status).toBe(429);
    expect(Number(bloqueada.headers.get("retry-after"))).toBeGreaterThan(0);
  });
});

describe("SEG-1400-01 (obs) — console-sessao fail-closed em expedicao_conexoes", () => {
  it("conexão inativa → 403 tenant_suspended no-store, sem criar notificação", async () => {
    semearConsole();
    estado.tables.expedicao_conexoes = [
      { organization_id: ORG_A, company_uuid: COMPANY_A, ativa: false },
    ];
    const antes = estado.tables.expedicao_notificacoes!.length;
    const r = await notifPost(
      req("/api/v1/expedicao/notifications", {
        method: "POST",
        headers: consoleHeaders(),
        body: { synthetic: true },
      }),
    );
    expect(r.status).toBe(403);
    expect(r.headers.get("cache-control")).toContain("no-store");
    expect(await r.text()).toMatch(/tenant_suspended/);
    expect(estado.tables.expedicao_notificacoes).toHaveLength(antes);
  });

  it("conexão ausente → 403 tenant_suspended; erro ao ler expedicao_conexoes → 503 unavailable no-store", async () => {
    semearConsole();
    estado.tables.expedicao_conexoes = [];
    const ausente = await notifPost(
      req("/api/v1/expedicao/notifications", {
        method: "POST",
        headers: consoleHeaders(),
        body: { synthetic: true },
      }),
    );
    expect(ausente.status).toBe(403);
    expect(await ausente.text()).toMatch(/tenant_suspended/);

    semearConsole();
    estado.erros.expedicao_conexoes = { message: "db_fora" };
    const erro = await notifPost(
      req("/api/v1/expedicao/notifications", {
        method: "POST",
        headers: consoleHeaders(),
        body: { synthetic: true },
      }),
    );
    expect(erro.status).toBe(503);
    expect(erro.headers.get("cache-control")).toContain("no-store");
  });
});
