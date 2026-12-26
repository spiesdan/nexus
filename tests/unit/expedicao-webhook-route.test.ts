import { createHmac } from "node:crypto";

import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * POST /api/v1/expedicao/webhooks/fleetbase/[rota] — ingress C-05.
 *
 * Cobre: rota desconhecida/inativa → 404 uniforme; header legado `Signature`
 * sozinho → 401; forjado/segredo errado/timestamp velho/corpo adulterado → 401
 * com auditoria sem segredo e zero linha na inbox; evento válido grava a inbox
 * com a org DO ENDPOINT (mesmo que o payload traga company_uuid de outra org);
 * replay idêntico não duplica; mesmo event.id com payload diferente → conflito
 * auditado e descartado sem sobrescrever a linha; company_uuid divergente do
 * mapa da org → 401 auditado e zero efeito; envelope inválido → 400;
 * content-type inválido → 415; corpo grande → 413; rate limit → 429.
 */
const ORG_A = "0e0399bb-0000-4000-8000-0000000000a1";
const COMPANY_A = "0e0399bb-2222-4000-8000-0000000000a1";
const COMPANY_B = "0e0399bb-2222-4000-8000-0000000000b1";
const ENDPOINT_A = "0e0399bb-1111-4000-8000-0000000000a1";
const ROTA_A = "rota-opaca-de-teste-0123456789abcdefghij";
const SEGREDO = "segredo-hmac-sintetico-de-teste-0001";
const CHAVE = Buffer.alloc(32, 5).toString("base64");

const mocks = vi.hoisted(() => ({
  endpoint: null as Record<string, unknown> | null,
  companyUuid: "0e0399bb-2222-4000-8000-0000000000a1" as string | null,
  inbox: [] as Array<Record<string, unknown>>,
  audits: [] as Array<Record<string, unknown>>,
  bloqueado: false,
  endpointErro: null as { code?: string; message?: string } | null,
  rateCalls: [] as Array<{ action: string; identifier: string | null; limits: Record<string, unknown> }>,
  inboxSelectErro: null as { code?: string } | null,
  forcar23505: false,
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
            if (table === "expedicao_webhook_inbox") {
              const dup = mocks.inbox.some(
                (r) =>
                  r.organization_id === q.insertRow!.organization_id &&
                  r.event_id === q.insertRow!.event_id,
              );
              if (dup || mocks.forcar23505) {
                return { data: null, error: { code: "23505", message: "duplicate key" } };
              }
              const linha = { id: `inbox-${mocks.inbox.length + 1}`, ...q.insertRow };
              mocks.inbox.push(linha);
              return { data: { id: linha.id }, error: null };
            }
            return { data: null, error: null };
          }
          if (table === "expedicao_webhook_endpoints") {
            if (mocks.endpointErro) return { data: null, error: mocks.endpointErro };
            const hit =
              mocks.endpoint &&
              Object.entries(q.filtros).every(([k, v]) => mocks.endpoint![k] === v)
                ? mocks.endpoint
                : null;
            return { data: hit, error: null };
          }
          if (table === "expedicao_conexoes") {
            if (q.filtros.organization_id !== ORG_A || !mocks.companyUuid) {
              return { data: null, error: null };
            }
            return { data: { company_uuid: mocks.companyUuid }, error: null };
          }
          if (table === "expedicao_webhook_inbox") {
            if (mocks.inboxSelectErro) return { data: null, error: mocks.inboxSelectErro };
            const hit =
              mocks.inbox.find((r) =>
                Object.entries(q.filtros).every(([k, v]) => r[k] === v),
              ) ?? null;
            return { data: hit, error: null };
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
      mocks.rateCalls.push({ action, identifier, limits });
      return mocks.bloqueado;
    },
  ),
}));

function assinar(segredo: string, t: number, corpo: string): string {
  const v1 = createHmac("sha256", segredo).update(`${t}.${corpo}`).digest("hex");
  return `t=${t},v1=${v1}`;
}

function assinarBytes(segredo: string, t: number, corpo: Buffer | Uint8Array): string {
  const v1 = createHmac("sha256", segredo)
    .update(Buffer.from(`${t}.`, "utf8"))
    .update(corpo)
    .digest("hex");
  return `t=${t},v1=${v1}`;
}

function request(
  corpo: string,
  opts: {
    rota?: string;
    assinatura?: string | null;
    headerLegado?: string;
    ip?: string;
    contentType?: string;
    contentLength?: string;
    assinaturaBytes?: string;
  } = {},
) {
  const headers = new Headers({
    "content-type": opts.contentType ?? "application/json",
    "x-forwarded-for": opts.ip ?? "203.0.113.20",
  });
  if (opts.assinatura !== undefined && opts.assinatura !== null) {
    headers.set("x-fleetbase-signature", opts.assinatura);
  }
  if (opts.headerLegado) headers.set("signature", opts.headerLegado);
  if (opts.contentLength) headers.set("content-length", opts.contentLength);
  return new NextRequest(
    `https://app.invalid/api/v1/expedicao/webhooks/fleetbase/${opts.rota ?? ROTA_A}`,
    { method: "POST", headers, body: corpo },
  );
}

function requestBytes(
  bytes: Buffer,
  opts: { assinatura?: string; contentLength?: string; contentType?: string } = {},
) {
  const headers = new Headers({
    "content-type": opts.contentType ?? "application/json",
    "x-forwarded-for": "203.0.113.20",
  });
  if (opts.assinatura) headers.set("x-fleetbase-signature", opts.assinatura);
  if (opts.contentLength) headers.set("content-length", opts.contentLength);
  const arrayBuffer = bytes.buffer.slice(
    bytes.byteOffset,
    bytes.byteOffset + bytes.byteLength,
  ) as ArrayBuffer;
  return new NextRequest(
    `https://app.invalid/api/v1/expedicao/webhooks/fleetbase/${ROTA_A}`,
    { method: "POST", headers, body: arrayBuffer },
  );
}

function requestStream(
  chunks: Uint8Array[],
  opts: { contentLength?: string; contentType?: string } = {},
) {
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const c of chunks) controller.enqueue(c);
      controller.close();
    },
  });
  const headers = new Headers({
    "content-type": opts.contentType ?? "application/json",
    "x-forwarded-for": "203.0.113.20",
  });
  if (opts.contentLength) headers.set("content-length", opts.contentLength);
  type InitNext = NonNullable<ConstructorParameters<typeof NextRequest>[1]>;
  const init = {
    method: "POST",
    headers,
    body: stream,
    duplex: "half",
  } as unknown as InitNext;
  return new NextRequest(
    `https://app.invalid/api/v1/expedicao/webhooks/fleetbase/${ROTA_A}`,
    init,
  );
}

async function chamar(req: NextRequest, rota = ROTA_A) {
  const { POST } = await import("@/app/api/v1/expedicao/webhooks/fleetbase/[rota]/route");
  return POST(req, { params: Promise.resolve({ rota }) });
}

beforeEach(async () => {
  vi.clearAllMocks();
  vi.resetModules();
  vi.stubEnv("EXPEDICAO_CRED_AES_KEYS", JSON.stringify({ v1: CHAVE }));
  vi.stubEnv("EXPEDICAO_CRED_AES_KID", "v1");
  mocks.inbox = [];
  mocks.audits = [];
  mocks.bloqueado = false;
  mocks.endpointErro = null;
  mocks.companyUuid = COMPANY_A;
  mocks.rateCalls = [];
  mocks.inboxSelectErro = null;
  mocks.forcar23505 = false;

  const cripto = await import("@/lib/expedicao-bff/cripto");
  const cifrado = cripto.paraBytea(cripto.cifrarSegredo(SEGREDO, ORG_A));
  const webhook = await import("@/lib/expedicao-bff/webhook");
  mocks.endpoint = {
    id: ENDPOINT_A,
    organization_id: ORG_A,
    ativo: true,
    segredo_cifrado: cifrado.cifrado,
    segredo_iv: cifrado.iv,
    segredo_tag: cifrado.tag,
    segredo_kid: cifrado.kid,
    rota_token_hash: webhook.hashDoTokenRota(ROTA_A),
  };
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("webhook ingress Expedição — rejeições e idempotência", () => {
  it("rota desconhecida ou endpoint inativo → 404 uniforme, sem escrever inbox", async () => {
    const corpo = JSON.stringify({ id: "evt-1", event: "manifest.published" });
    const t = Math.floor(Date.now() / 1000);
    const r1 = await chamar(request(corpo, { rota: "outra-rota-que-nao-existe-0123456789abcdef" }), "outra-rota-que-nao-existe-0123456789abcdef");
    expect(r1.status).toBe(404);
    expect(r1.headers.get("cache-control")).toBe("no-store");

    mocks.endpoint!.ativo = false;
    const r2 = await chamar(request(corpo, { assinatura: assinar(SEGREDO, t, corpo) }));
    expect(r2.status).toBe(404);
    expect(mocks.inbox).toHaveLength(0);
  });

  it("header legado Signature sozinho é ignorado (401), mesmo com HMAC do corpo correto", async () => {
    const corpo = JSON.stringify({ id: "evt-legado", event: "manifest.published" });
    const legado = createHmac("sha256", SEGREDO).update(corpo).digest("hex");
    const res = await chamar(request(corpo, { headerLegado: legado }));
    expect(res.status).toBe(401);
    expect(mocks.inbox).toHaveLength(0);
    expect(mocks.audits.map((a) => a.action)).toContain("expedicao.webhook_invalid_signature");
    expect(mocks.audits[0]?.metadata).toEqual({ motivo: "sem_assinatura" });
  });

  it("forjado, segredo errado, timestamp fora de ±300 s e corpo adulterado → 401 sem efeito", async () => {
    const corpo = JSON.stringify({ id: "evt-x", event: "order.created" });
    const agora = Math.floor(Date.now() / 1000);
    const casos: Array<{ req: NextRequest; motivo: string }> = [
      {
        req: request(corpo, { assinatura: assinar("segredo-errado", agora, corpo) }),
        motivo: "hmac_invalido",
      },
      {
        req: request(corpo, { assinatura: assinar(SEGREDO, agora - 400, corpo) }),
        motivo: "timestamp_fora_da_janela",
      },
      {
        req: request(corpo, { assinatura: assinar(SEGREDO, agora + 400, corpo) }),
        motivo: "timestamp_fora_da_janela",
      },
      {
        req: request(`${corpo} `, { assinatura: assinar(SEGREDO, agora, corpo) }),
        motivo: "hmac_invalido",
      },
      {
        req: request(corpo, { assinatura: `t=${agora},v1=curto` }),
        motivo: "formato_invalido",
      },
    ];
    for (const caso of casos) {
      const res = await chamar(caso.req);
      expect(res.status).toBe(401);
      expect(await res.json()).toEqual({
        error: { code: "unauthenticated", message: "Assinatura inválida." },
      });
      expect(mocks.audits.at(-1)?.metadata).toEqual({ motivo: caso.motivo });
    }
    expect(mocks.inbox).toHaveLength(0);
    // auditoria nunca carrega segredo/corpo
    const serializado = JSON.stringify(mocks.audits);
    expect(serializado).not.toContain(SEGREDO);
    expect(serializado).not.toContain("order.created");
  });

  it("evento válido grava inbox com a org do ENDPOINT e não persiste data/PII do payload", async () => {
    const corpo = JSON.stringify({
      id: "evt-ok-1",
      event: "manifest.published",
      company_uuid: COMPANY_A,
      data: { company_uuid: COMPANY_A, phone: "dado-sensivel-que-nao-vai-para-o-banco" },
    });
    const agora = Math.floor(Date.now() / 1000);
    const res = await chamar(request(corpo, { assinatura: assinar(SEGREDO, agora, corpo) }));
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await res.json()).toEqual({ data: { recebido: true, duplicado: false } });
    expect(mocks.inbox).toHaveLength(1);
    expect(mocks.inbox[0]).toMatchObject({
      organization_id: ORG_A,
      endpoint_id: ENDPOINT_A,
      event_id: "evt-ok-1",
      event_type: "manifest.published",
    });
    expect(mocks.inbox[0]).not.toHaveProperty("data");
    expect(JSON.stringify(mocks.inbox[0])).not.toContain("dado-sensivel");
    expect(mocks.audits.map((a) => a.action)).toEqual(["expedicao.webhook_recebido"]);
    expect(mocks.audits[0]).toMatchObject({ organizationId: ORG_A, resourceId: "inbox-1" });
  });

  it("company_uuid do payload divergente da company da org → 401 auditado, zero efeito e B intacto", async () => {
    const corpo = JSON.stringify({
      id: "evt-troca-empresa",
      event: "manifest.published",
      company_uuid: COMPANY_B,
      data: { company_uuid: COMPANY_B },
    });
    const agora = Math.floor(Date.now() / 1000);
    const res = await chamar(request(corpo, { assinatura: assinar(SEGREDO, agora, corpo) }));
    expect(res.status).toBe(401);
    expect(mocks.inbox).toHaveLength(0);
    expect(mocks.audits.map((a) => a.action)).toEqual(["expedicao.webhook_divergencia_empresa"]);
    expect(mocks.audits[0]).toMatchObject({ organizationId: ORG_A });
  });

  it("sem company mapeada para a org → 404 uniforme e zero efeito; content-type inválido → 415", async () => {
    const agora = Math.floor(Date.now() / 1000);
    const corpo = JSON.stringify({ id: "evt-sem-company", event: "manifest.published" });
    mocks.companyUuid = null;
    const r1 = await chamar(request(corpo, { assinatura: assinar(SEGREDO, agora, corpo) }));
    expect(r1.status).toBe(404);
    expect(mocks.inbox).toHaveLength(0);

    mocks.companyUuid = COMPANY_A;
    const r2 = await chamar(
      request(corpo, { assinatura: assinar(SEGREDO, agora, corpo), contentType: "text/plain" }),
    );
    expect(r2.status).toBe(415);
    expect(mocks.inbox).toHaveLength(0);
  });

  it("retry idêntico (replay) responde 200 duplicado sem segunda linha nem nova auditoria de recebido", async () => {
    const corpo = JSON.stringify({ id: "evt-replay", event: "manifest.published" });
    const agora = Math.floor(Date.now() / 1000);
    const cabecalho = assinar(SEGREDO, agora, corpo);
    await chamar(request(corpo, { assinatura: cabecalho }));
    const res = await chamar(request(corpo, { assinatura: cabecalho }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ data: { duplicado: true, conflito: false } });
    expect(mocks.inbox).toHaveLength(1);
    expect(mocks.audits.map((a) => a.action)).toEqual(["expedicao.webhook_recebido"]);
  });

  it("mesmo event.id com payload diferente → conflito auditado, descartado e hash original preservado", async () => {
    const agora = Math.floor(Date.now() / 1000);
    const corpo1 = JSON.stringify({ id: "evt-conflito", event: "manifest.published", data: { v: 1 } });
    const corpo2 = JSON.stringify({ id: "evt-conflito", event: "manifest.published", data: { v: 2 } });
    await chamar(request(corpo1, { assinatura: assinar(SEGREDO, agora, corpo1) }));
    const hashOriginal = mocks.inbox[0]?.payload_hash;

    const res = await chamar(request(corpo2, { assinatura: assinar(SEGREDO, agora, corpo2) }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ data: { duplicado: true, conflito: true } });
    expect(mocks.inbox).toHaveLength(1);
    expect(mocks.inbox[0]?.payload_hash).toBe(hashOriginal);
    expect(mocks.audits.map((a) => a.action)).toEqual([
      "expedicao.webhook_recebido",
      "expedicao.webhook_conflito",
    ]);
  });

  it("envelope inválido (sem id/event) → 400; corpo acima do limite → 413", async () => {
    const agora = Math.floor(Date.now() / 1000);
    const invalido = JSON.stringify({ event: "manifest.published" });
    const r1 = await chamar(request(invalido, { assinatura: assinar(SEGREDO, agora, invalido) }));
    expect(r1.status).toBe(400);
    expect(mocks.inbox).toHaveLength(0);

    const grande = JSON.stringify({ id: "evt-grande", event: "x", data: "a".repeat(256 * 1024) });
    const r2 = await chamar(request(grande, { assinatura: assinar(SEGREDO, agora, grande) }));
    expect(r2.status).toBe(413);
    expect(mocks.inbox).toHaveLength(0);
  });

  it("rate limit responde 429 com Retry-After e não toca o banco", async () => {
    mocks.bloqueado = true;
    const corpo = JSON.stringify({ id: "evt-rl", event: "manifest.published" });
    const res = await chamar(request(corpo));
    expect(res.status).toBe(429);
    expect(res.headers.get("retry-after")).toBe("60");
    expect(mocks.inbox).toHaveLength(0);
  });

  it("cifra indisponível (sem chave) falha fechado com 503 e não grava", async () => {
    vi.resetModules();
    vi.stubEnv("EXPEDICAO_CRED_AES_KEYS", "");
    const corpo = JSON.stringify({ id: "evt-sem-chave", event: "manifest.published" });
    const agora = Math.floor(Date.now() / 1000);
    const res = await chamar(request(corpo, { assinatura: assinar(SEGREDO, agora, corpo) }));
    expect(res.status).toBe(503);
    expect(mocks.inbox).toHaveLength(0);
  });

  it("F-1: Content-Length acima do limite → 413 cedo; stream sem Content-Length acima do limite → 413 e cancela", async () => {
    const r1 = await chamar(
      requestStream([new Uint8Array(10)], { contentLength: String(999999) }),
    );
    expect(r1.status).toBe(413);
    expect(r1.headers.get("cache-control")).toBe("no-store");

    const r2 = await chamar(
      requestStream([
        new Uint8Array(100 * 1024),
        new Uint8Array(100 * 1024),
        new Uint8Array(100 * 1024),
      ]),
    );
    expect(r2.status).toBe(413);
    expect(mocks.inbox).toHaveLength(0);
    expect(mocks.audits).toHaveLength(0);
  });

  it("F-1: HMAC é calculado sobre os BYTES BRUTOS (não sobre round-trip UTF-8)", async () => {
    const agora = Math.floor(Date.now() / 1000);
    const bytes = Buffer.concat([
      Buffer.from('{"id":"evt-bytes","event":"manifest.published","data":"'),
      Buffer.from([0xff]),
      Buffer.from('"}'),
    ]);
    const cabecalho = assinarBytes(SEGREDO, agora, bytes);
    const res = await chamar(requestBytes(bytes, { assinatura: cabecalho }));
    // Assinatura sobre os bytes brutos confere; o envelope JSON não é UTF-8
    // válido e vira 400. Se o HMAC fosse sobre texto re-codificado, seria 401.
    expect(res.status).toBe(400);
    expect(mocks.inbox).toHaveLength(0);
  });

  it("F-2: em 23505, erro no select de reconciliação → 500 (nunca replay por ausência)", async () => {
    const corpo = JSON.stringify({ id: "evt-23505-erro", event: "manifest.published" });
    const agora = Math.floor(Date.now() / 1000);
    const cabecalho = assinar(SEGREDO, agora, corpo);
    expect((await chamar(request(corpo, { assinatura: cabecalho }))).status).toBe(200);
    mocks.inboxSelectErro = { code: "XX000" };
    const res = await chamar(request(corpo, { assinatura: cabecalho }));
    expect(res.status).toBe(500);
    expect(mocks.inbox).toHaveLength(1);
  });

  it("F-2: 23505 sem linha reconciliável → 500 (não devolve duplicate:true sem prova)", async () => {
    const corpo = JSON.stringify({ id: "evt-23505-sumiu", event: "manifest.published" });
    const agora = Math.floor(Date.now() / 1000);
    const cabecalho = assinar(SEGREDO, agora, corpo);
    mocks.forcar23505 = true;
    const res = await chamar(request(corpo, { assinatura: cabecalho }));
    expect(res.status).toBe(500);
    expect(mocks.inbox).toHaveLength(0);
  });

  it("F-6/ADV-WH-10: dois POSTs concorrentes com o mesmo event.id → 1 linha, 1 audit de recebido, ambos 200 coerentes", async () => {
    const corpo = JSON.stringify({ id: "evt-concorrente", event: "manifest.published" });
    const agora = Math.floor(Date.now() / 1000);
    const cabecalho = assinar(SEGREDO, agora, corpo);
    const [r1, r2] = await Promise.all([
      chamar(request(corpo, { assinatura: cabecalho })),
      chamar(request(corpo, { assinatura: cabecalho })),
    ]);
    expect([r1.status, r2.status]).toEqual([200, 200]);
    const corpos = [await r1.json(), await r2.json()];
    expect(corpos.filter((b) => b.data?.recebido === true && b.data?.duplicado === false)).toHaveLength(1);
    expect(corpos.filter((b) => b.data?.duplicado === true && b.data?.conflito === false)).toHaveLength(1);
    expect(mocks.inbox).toHaveLength(1);
    expect(mocks.audits.filter((a) => a.action === "expedicao.webhook_recebido")).toHaveLength(1);
  });

  it("F-6/ADV-WH-11: GET/DELETE/PUT/PATCH no ingress → 405 explícito, Allow POST e no-store", async () => {
    const mod = await import("@/app/api/v1/expedicao/webhooks/fleetbase/[rota]/route");
    for (const metodo of [mod.GET, mod.DELETE, mod.PUT, mod.PATCH]) {
      const res = metodo();
      expect(res.status).toBe(405);
      expect(res.headers.get("allow")).toBe("POST");
      expect(res.headers.get("cache-control")).toBe("no-store");
    }
    expect(mocks.inbox).toHaveLength(0);
  });

  it("F-3: rate limit tem limite por IP e por identificador (rota)", async () => {
    const corpo = JSON.stringify({ id: "evt-rate", event: "manifest.published" });
    const agora = Math.floor(Date.now() / 1000);
    await chamar(request(corpo, { assinatura: assinar(SEGREDO, agora, corpo) }));
    expect(mocks.rateCalls).toHaveLength(1);
    expect(mocks.rateCalls[0]).toMatchObject({
      action: "expedicao_webhook",
      limits: { ip: 300, id: 120, windowSec: 60 },
    });
    expect(mocks.rateCalls[0]?.identifier).toMatch(/^rota:[0-9a-f]{24}$/);
  });

  it("F-4: allowlist pública ancora UM segmento do ingress", async () => {
    const { isPublicPath } = await import("@/lib/auth/public-paths");
    expect(isPublicPath(`/api/v1/expedicao/webhooks/fleetbase/${ROTA_A}`)).toBe(true);
    expect(isPublicPath(`/api/v1/expedicao/webhooks/fleetbase/${ROTA_A}/extra`)).toBe(false);
    expect(isPublicPath("/api/v1/expedicao/webhooks/fleetbase/")).toBe(false);
    expect(isPublicPath("/api/v1/expedicao/webhooks/fleetbase")).toBe(false);
  });
});
