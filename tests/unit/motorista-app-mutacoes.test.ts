import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  requireMotoristaApp: vi.fn(),
  limitarRotaMotorista: vi.fn(),
  iniciarIdempotenciaMotorista: vi.fn(),
}));

vi.mock("@/lib/motorista-app/guard", () => ({
  requireMotoristaApp: mocks.requireMotoristaApp,
  limitarRotaMotorista: mocks.limitarRotaMotorista,
}));
vi.mock("@/lib/motorista-app/idempotencia", () => ({
  iniciarIdempotenciaMotorista: mocks.iniciarIdempotenciaMotorista,
  finalizarRespostaIdempotente: vi.fn(),
}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({}) }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/lib/motorista-app/expedicao", () => ({
  resolverEscopoCarga: vi.fn(),
  motoristaTemCarga: vi.fn(async () => false),
  carregarManifestoDetalhe: vi.fn(),
  carregarRotaDoManifesto: vi.fn(),
  resolverStopDoMotorista: vi.fn(),
}));
vi.mock("@/lib/motorista-app/entregas", () => ({
  aplicarAtividadeDoPedido: vi.fn(),
  carregarPedidoDoMotorista: vi.fn(),
  normalizarAtividade: vi.fn(),
  ocorridoEmValido: vi.fn(() => ({ ok: true, iso: null })),
}));
vi.mock("@/lib/motorista-app/pedidos", () => ({ projetarPedidos: vi.fn(async () => []) }));
vi.mock("@/lib/motorista-app/http", async () => {
  const wrappers = await import("@/lib/api/wrappers");
  const noStore = (r: Response) => {
    r.headers.set("Cache-Control", "no-store");
    return r;
  };
  return {
    okApp: (data: unknown, opts?: Record<string, unknown>) => noStore(wrappers.ok(data, opts as never)),
    failApp: (code: string, message: string, status: number, opts?: Record<string, unknown>) =>
      noStore(wrappers.fail(code, message, status, opts as never)),
    lerJsonLimitado: async (req: Request) => ({
      ok: true as const,
      data: JSON.parse(await req.text()),
    }),
    ipDaRequisicao: () => null,
    userAgentDaRequisicao: () => null,
    hashDeIp: () => "h",
  };
});

const CTX = {
  organizationId: "org-1",
  userId: "user-1",
  driverId: "driver-1",
  credentialId: "cred-1",
  tokenHash: "hash",
  driver: { id: "driver-1", nome: "Ana", telefone: null },
  organization: { id: "org-1", nome: "Org", timezone: "America/Sao_Paulo", locale: "pt-BR" },
};

function req(url: string, body: unknown = { versao: 1 }) {
  return new NextRequest(url, {
    method: "POST",
    headers: { "content-type": "application/json", "idempotency-key": "k-1" },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.requireMotoristaApp.mockResolvedValue({ ok: true, ctx: CTX });
  mocks.limitarRotaMotorista.mockResolvedValue(null);
});

describe("S-2 — limites por rota em todas as mutações", () => {
  it("capture-photo: 30/h; update-activity e fail: 120/min; 429 com Retry-After", async () => {
    const { POST } = await import("@/app/api/v1/motorista-app/orders/[orderId]/[[...recurso]]/route");
    mocks.limitarRotaMotorista.mockResolvedValue(3600);
    let res = await POST(req("http://localhost/api/v1/motorista-app/orders/o1/capture-photo"), {
      params: Promise.resolve({ orderId: "o1", recurso: ["capture-photo"] }),
    });
    expect(res.status).toBe(429);
    expect(res.headers.get("retry-after")).toBe("3600");
    expect(mocks.limitarRotaMotorista).toHaveBeenLastCalledWith(
      CTX,
      "orders/capture-photo",
      30,
      3600,
    );

    mocks.limitarRotaMotorista.mockResolvedValue(60);
    res = await POST(req("http://localhost/api/v1/motorista-app/orders/o1/update-activity"), {
      params: Promise.resolve({ orderId: "o1", recurso: ["update-activity"] }),
    });
    expect(res.status).toBe(429);
    expect(mocks.limitarRotaMotorista).toHaveBeenLastCalledWith(
      CTX,
      "orders/update-activity",
      120,
      60,
    );

    res = await POST(req("http://localhost/api/v1/motorista-app/orders/o1/fail"), {
      params: Promise.resolve({ orderId: "o1", recurso: ["fail"] }),
    });
    expect(res.status).toBe(429);
    expect(mocks.limitarRotaMotorista).toHaveBeenLastCalledWith(CTX, "orders/fail", 120, 60);
  });

  it("manifest-stops arrived: 120/min", async () => {
    const { PATCH } = await import("@/app/api/v1/motorista-app/manifest-stops/[stopId]/route");
    mocks.limitarRotaMotorista.mockResolvedValue(60);
    const res = await PATCH(req("http://localhost/api/v1/motorista-app/manifest-stops/stop-1"), {
      params: Promise.resolve({ stopId: "stop-1" }),
    });
    expect(res.status).toBe(429);
    expect(mocks.limitarRotaMotorista).toHaveBeenLastCalledWith(
      CTX,
      "manifest-stops/arrived",
      120,
      60,
    );
  });

  it("manifests/:id/route/confirm: 120/min e idempotência com o id da carga", async () => {
    const { POST } = await import("@/app/api/v1/motorista-app/manifests/[id]/[[...recurso]]/route");
    mocks.limitarRotaMotorista.mockResolvedValue(60);
    let res = await POST(
      req("http://localhost/api/v1/motorista-app/manifests/S1/route/confirm"),
      { params: Promise.resolve({ id: "S1", recurso: ["route", "confirm"] }) },
    );
    expect(res.status).toBe(429);
    expect(mocks.limitarRotaMotorista).toHaveBeenLastCalledWith(
      CTX,
      "manifests/route/confirm",
      120,
      60,
    );

    mocks.limitarRotaMotorista.mockResolvedValue(null);
    mocks.iniciarIdempotenciaMotorista.mockResolvedValue({
      ok: false,
      response: new Response("stop", { status: 409 }),
    });
    res = await POST(req("http://localhost/api/v1/motorista-app/manifests/S1/route/confirm"), {
      params: Promise.resolve({ id: "S1", recurso: ["route", "confirm"] }),
    });
    expect(res.status).toBe(409);
    expect(mocks.iniciarIdempotenciaMotorista).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      CTX,
      expect.objectContaining({ endpoint: "POST manifests/S1/route/confirm" }),
    );
  });
});
