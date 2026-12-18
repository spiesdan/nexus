import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { audit } from "@/lib/audit";
import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";

const envMock = vi.hoisted(() => ({
  INTERNAL_CRON_SECRET: "cron-segredo",
  INTERNAL_SECRET: "",
  RFB_RTC_ALIQUOTAS_URL: "https://rfb.example/aliquotas",
  RFB_RTC_ALIQUOTAS_TOKEN: "TOKEN_CRON_NAO_VAZAR",
}));

vi.mock("@/lib/env", () => ({ env: envMock }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/lib/logger", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

import { POST } from "./route";

type Estado = {
  configs: Record<string, unknown>[];
  upserts: Record<string, unknown>[];
  upsertError: boolean;
  consultouBanco: boolean;
};

function fakeAdmin(estado: Estado) {
  return {
    from: (tabela: string) => {
      const q: Record<string, unknown> = {};
      q.select = () => q;
      q.eq = () => {
        estado.consultouBanco = true;
        return q;
      };
      q.in = () => q;
      q.upsert = async (payload: Record<string, unknown>) => {
        estado.consultouBanco = true;
        if (estado.upsertError) return { error: { message: "falhou" } };
        estado.upserts.push(payload);
        return { error: null };
      };
      q.then = (resolve: (v: unknown) => unknown) => {
        if (tabela === "fiscal_settings") {
          return Promise.resolve({ data: estado.configs, error: null }).then(resolve);
        }
        if (tabela === "organizations") {
          return Promise.resolve({
            data: estado.configs.map((c) => ({ id: c.organization_id, timezone: "America/Sao_Paulo" })),
            error: null,
          }).then(resolve);
        }
        return Promise.resolve({ data: [], error: null }).then(resolve);
      };
      return q;
    },
  };
}

function req(secret = "cron-segredo"): NextRequest {
  return new NextRequest("http://x/api/v1/cron/fiscal-rtc-aliquotas", {
    method: "POST",
    headers: secret ? { authorization: `Bearer ${secret}` } : {},
  });
}

let estado: Estado;
const fetchOriginal = globalThis.fetch;

beforeEach(() => {
  vi.clearAllMocks();
  envMock.INTERNAL_CRON_SECRET = "cron-segredo";
  envMock.INTERNAL_SECRET = "";
  envMock.RFB_RTC_ALIQUOTAS_URL = "https://rfb.example/aliquotas";
  estado = { configs: [], upserts: [], upsertError: false, consultouBanco: false };
  vi.mocked(createAdminClient).mockReturnValue(fakeAdmin(estado) as never);
});

afterEach(() => {
  globalThis.fetch = fetchOriginal;
});

describe("cron fiscal-rtc-aliquotas", () => {
  it("exige segredo de cron válido (403 e nada roda)", async () => {
    expect((await POST(req(""))).status).toBe(403);
    expect((await POST(req("errado"))).status).toBe(403);
    expect(estado.consultouBanco).toBe(false);
    expect(estado.upserts).toHaveLength(0);
    expect(audit).not.toHaveBeenCalled();
  });

  it("sem RFB_RTC_ALIQUOTAS_URL responde configurado:false e não grava nada", async () => {
    envMock.RFB_RTC_ALIQUOTAS_URL = "";
    const fetchSpy = vi.fn();
    globalThis.fetch = fetchSpy as unknown as typeof fetch;
    const res = await POST(req());
    expect(res.status).toBe(200);
    expect((await res.json()) as { data: { configurado: boolean; gravadas: number } }).toMatchObject({
      data: { configurado: false, gravadas: 0 },
    });
    expect(estado.consultouBanco).toBe(false);
    expect(estado.upserts).toHaveLength(0);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(audit).not.toHaveBeenCalled();
  });

  it("grava só para org rtc_modo simples CRT 1 quando a RFB responde ok e audita; ignora CRT 2/3", async () => {
    estado.configs = [
      { organization_id: "org-1", emitente_documento: "12345678000199", uf: "SC", crt: "1" },
      { organization_id: "org-2", emitente_documento: "98765432000199", uf: "SP", crt: "2" },
    ];
    const fetchSpy = vi.fn(async () =>
      new Response(JSON.stringify({ pIbsSn: 0.42, pCbsSn: 3.1 }), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    );
    globalThis.fetch = fetchSpy as unknown as typeof fetch;

    const res = await POST(req());
    expect(res.status).toBe(200);
    const texto = await res.text();
    expect(texto).not.toContain(envMock.RFB_RTC_ALIQUOTAS_TOKEN);
    expect(JSON.parse(texto) as unknown).toMatchObject({
      data: { configurado: true, organizacoes: 2, gravadas: 1, ignoradas: 1, erros: 0 },
    });
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(estado.upserts).toHaveLength(1);
    expect(estado.upserts[0]).toMatchObject({
      organization_id: "org-1",
      fonte: "rfb",
      aliquota_das: 3.52,
    });
    expect(String(estado.upserts[0]?.memoria_calculo).trim().length).toBeGreaterThan(0);
    expect(audit).toHaveBeenCalledTimes(1);
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({
        organizationId: "org-1",
        action: "fiscal_rtc_aliquota.upserted",
        metadata: expect.objectContaining({ fonte: "rfb", origem: "cron" }),
      }),
    );
    expect(JSON.stringify(vi.mocked(logger.error).mock.calls)).not.toContain(envMock.RFB_RTC_ALIQUOTAS_TOKEN);
  });

  it("RFB indisponível/erro: não grava e não audita", async () => {
    estado.configs = [{ organization_id: "org-1", emitente_documento: "12345678000199", uf: "SC", crt: "1" }];
    globalThis.fetch = vi.fn(async () =>
      new Response("{}", { status: 503, headers: { "content-type": "application/json" } }),
    ) as unknown as typeof fetch;
    const res = await POST(req());
    expect(res.status).toBe(200);
    expect((await res.json()) as unknown).toMatchObject({ data: { gravadas: 0, erros: 1 } });
    expect(estado.upserts).toHaveLength(0);
    expect(audit).not.toHaveBeenCalled();
  });
});
