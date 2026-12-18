import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { fail } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { audit } from "@/lib/audit";
import { logger } from "@/lib/logger";
import { createClient } from "@/lib/supabase/server";

const envMock = vi.hoisted(() => ({
  RFB_RTC_ALIQUOTAS_URL: "https://rfb.example/aliquotas",
  RFB_RTC_ALIQUOTAS_TOKEN: "TOKEN_SUPER_SECRETO_NAO_VAZAR",
}));

vi.mock("@/lib/env", () => ({ env: envMock }));
vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/lib/logger", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

import { POST } from "./route";

const ORG = "11111111-1111-4111-8111-111111111111";
const USER = "22222222-2222-4222-8222-222222222222";

type Estado = {
  config: Record<string, unknown> | null;
  filtros: [string, unknown][];
  upsertPayload: Record<string, unknown> | null;
  upsertChamado: number;
};

function fakeSupabase(estado: Estado) {
  const cadeia = (tabela: string) => {
    let payload: unknown = null;
    const q: Record<string, unknown> = {};
    q.select = () => q;
    q.eq = (col: string, val: unknown) => {
      estado.filtros.push([`${tabela}.${col}`, val]);
      return q;
    };
    q.maybeSingle = async () => ({ data: tabela === "fiscal_settings" ? estado.config : null, error: null });
    q.upsert = (p: unknown) => {
      payload = p;
      estado.upsertPayload = p as Record<string, unknown>;
      estado.upsertChamado++;
      return q;
    };
    q.single = async () => ({
      data: {
        ...(payload as Record<string, unknown>),
        p_ibs_sn: 0.42,
        p_cbs_sn: 3.1,
        created_at: "2026-12-17T12:00:00Z",
        updated_at: "2026-12-17T12:00:00Z",
      },
      error: null,
    });
    return q;
  };
  return { from: (tabela: string) => cadeia(tabela) };
}

function req(body: unknown, metodo = "POST"): NextRequest {
  return new NextRequest("http://x/api/v1/fiscal-rtc-aliquotas/consultar-rfb", {
    method: metodo,
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

let estado: Estado;
const fetchOriginal = globalThis.fetch;

beforeEach(() => {
  vi.clearAllMocks();
  envMock.RFB_RTC_ALIQUOTAS_URL = "https://rfb.example/aliquotas";
  estado = { config: { emitente_documento: "12.345.678/0001-99" }, filtros: [], upsertPayload: null, upsertChamado: 0 };
  vi.mocked(createClient).mockResolvedValue(fakeSupabase(estado) as never);
  vi.mocked(requireRole).mockResolvedValue({
    ok: true,
    user: { id: USER, is_platform_admin: false },
    org: { orgId: ORG, name: "Org", role: "manager" },
  } as never);
});

afterEach(() => {
  globalThis.fetch = fetchOriginal;
});

describe("POST /fiscal-rtc-aliquotas/consultar-rfb", () => {
  it("sem URL configurada: 422 com motivo claro, sem criar linha e sem inventar número", async () => {
    envMock.RFB_RTC_ALIQUOTAS_URL = "";
    const fetchSpy = vi.fn();
    globalThis.fetch = fetchSpy as unknown as typeof fetch;
    const res = await POST(req({ competencia: "2027-01" }));
    expect(res.status).toBe(422);
    const body = (await res.json()) as { error: { code: string; message: string; details: { status: string } } };
    expect(body.error.code).toBe("fiscal_nao_configurado");
    expect(body.error.message).toMatch(/Cadastre a alíquota do mês/i);
    expect(body.error.details.status).toBe("indisponivel");
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(estado.upsertChamado).toBe(0);
    expect(audit).not.toHaveBeenCalled();
  });

  it("RFB ok: deriva a linha, grava fonte rfb com memória e audita; token não aparece em resposta/log", async () => {
    const fetchSpy = vi.fn(async () =>
      new Response(JSON.stringify({ pIbsSn: 0.42, pCbsSn: 3.1 }), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    );
    globalThis.fetch = fetchSpy as unknown as typeof fetch;

    const res = await POST(req({ competencia: "2027-01" }));
    expect(res.status).toBe(200);
    const texto = await res.text();
    expect(texto).not.toContain(envMock.RFB_RTC_ALIQUOTAS_TOKEN);
    const body = JSON.parse(texto) as { data: { status: string; linha: { fonte: string; memoria_calculo: string } } };
    expect(body.data.status).toBe("ok");
    expect(body.data.linha.fonte).toBe("rfb");

    expect(estado.upsertPayload).toMatchObject({
      organization_id: ORG,
      competencia: "2027-01-01",
      fonte: "rfb",
      aliquota_das: 3.52,
    });
    expect(String(estado.upsertPayload?.memoria_calculo).trim().length).toBeGreaterThan(0);
    expect(Object.prototype.hasOwnProperty.call(estado.upsertPayload, "p_ibs_sn")).toBe(false);
    expect(estado.upsertChamado).toBe(1);
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({ action: "fiscal_rtc_aliquota.upserted", metadata: { competencia: "2027-01-01", fonte: "rfb" } }),
    );
    const [url, init] = fetchSpy.mock.calls[0] as unknown as [URL, RequestInit];
    expect(String(url)).toContain("cnpj=12345678000199");
    expect(String(url)).toContain("competencia=2027-01");
    expect((init.headers as Record<string, string>).authorization).toBe(
      `Bearer ${envMock.RFB_RTC_ALIQUOTAS_TOKEN}`,
    );
    expect(JSON.stringify(vi.mocked(logger.error).mock.calls)).not.toContain(envMock.RFB_RTC_ALIQUOTAS_TOKEN);
    expect(JSON.stringify(vi.mocked(logger.info).mock.calls)).not.toContain(envMock.RFB_RTC_ALIQUOTAS_TOKEN);
  });

  it("erro da RFB vira 502 claro, sem gravar e sem vazar token", async () => {
    globalThis.fetch = vi.fn(async () =>
      new Response("{}", { status: 502, headers: { "content-type": "application/json" } }),
    ) as unknown as typeof fetch;
    const res = await POST(req({ competencia: "2027-01" }));
    expect(res.status).toBe(502);
    const texto = await res.text();
    expect(texto).not.toContain(envMock.RFB_RTC_ALIQUOTAS_TOKEN);
    const body = JSON.parse(texto) as { error: { code: string; details: { status: string; httpStatus: number } } };
    expect(body.error.code).toBe("upstream_unavailable");
    expect(body.error.details).toMatchObject({ status: "erro", httpStatus: 502 });
    expect(estado.upsertChamado).toBe(0);
    expect(audit).not.toHaveBeenCalled();
  });

  it("sem CNPJ do emitente: 422 de cadastro e nenhuma chamada à rede", async () => {
    estado.config = null;
    const fetchSpy = vi.fn();
    globalThis.fetch = fetchSpy as unknown as typeof fetch;
    const res = await POST(req({ competencia: "2027-01" }));
    expect(res.status).toBe(422);
    expect((await res.json()) as { error: { code: string } }).toMatchObject({
      error: { code: "fiscal_nao_configurado" },
    });
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(estado.upsertChamado).toBe(0);
  });

  it("recusa corpo com campo extra e papel abaixo de manager", async () => {
    expect((await POST(req({ competencia: "2027-01", extra: 1 }))).status).toBe(422);
    vi.mocked(requireRole).mockResolvedValueOnce({
      ok: false,
      response: fail("forbidden_role", "Permissão insuficiente.", 403),
    } as never);
    expect((await POST(req({ competencia: "2027-01" }))).status).toBe(403);
  });
});
