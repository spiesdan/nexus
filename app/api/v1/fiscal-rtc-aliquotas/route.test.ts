import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { fail } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { audit } from "@/lib/audit";
import { createClient } from "@/lib/supabase/server";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));

import { GET, PUT } from "./route";

const ORG = "11111111-1111-4111-8111-111111111111";
const USER = "22222222-2222-4222-8222-222222222222";

type Estado = {
  linhas: Record<string, unknown>[];
  filtros: [string, unknown][];
  upsertPayload: Record<string, unknown> | null;
  upsertOpts: unknown;
  upsertError: { code?: string; message?: string } | null;
};

function fakeSupabase(estado: Estado) {
  const cadeia = (tabela: string) => {
    let op = "select";
    let payload: unknown = null;
    const q: Record<string, unknown> = {};
    q.select = () => q;
    q.eq = (col: string, val: unknown) => {
      estado.filtros.push([`${tabela}.${col}`, val]);
      return q;
    };
    q.order = () => q;
    q.limit = () => q;
    q.upsert = (p: unknown, opts: unknown) => {
      op = "upsert";
      payload = p;
      estado.upsertPayload = p as Record<string, unknown>;
      estado.upsertOpts = opts;
      return q;
    };
    q.single = async () => {
      if (estado.upsertError) return { data: null, error: estado.upsertError };
      const p = payload as Record<string, unknown>;
      const calcIbs = Math.round(Number(p.aliquota_das) * Number(p.p_ibs_partilha) * 100) / 10000;
      const calcCbs = Math.round(Number(p.aliquota_das) * Number(p.p_cbs_partilha) * 100) / 10000;
      return {
        data: {
          ...p,
          p_ibs_sn: calcIbs,
          p_cbs_sn: calcCbs,
          created_at: "2026-12-17T12:00:00Z",
          updated_at: "2026-12-17T12:00:00Z",
        },
        error: null,
      };
    };
    q.then = (resolve: (v: unknown) => unknown) =>
      Promise.resolve({ data: op === "select" ? estado.linhas : null, error: null }).then(resolve);
    return q;
  };
  return { from: (tabela: string) => cadeia(tabela) };
}

function req(metodo: string, body?: unknown): NextRequest {
  return new NextRequest("http://x/api/v1/fiscal-rtc-aliquotas", {
    method: metodo,
    headers: { "content-type": "application/json" },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
}

let papel: "viewer" | "agent" | "manager" = "manager";
let estado: Estado;

beforeEach(() => {
  vi.clearAllMocks();
  papel = "manager";
  estado = { linhas: [], filtros: [], upsertPayload: null, upsertOpts: null, upsertError: null };
  vi.mocked(createClient).mockResolvedValue(fakeSupabase(estado) as never);
  vi.mocked(requireRole).mockImplementation(async (min, opts) => {
    const rank = { viewer: 0, agent: 1, manager: 2, admin: 3 } as const;
    if (rank[papel] < rank[min as keyof typeof rank]) {
      return {
        ok: false as const,
        response: fail("forbidden_role", "Permissão insuficiente.", 403, { requestId: opts?.requestId }),
      };
    }
    return {
      ok: true as const,
      user: { id: USER, is_platform_admin: false } as never,
      org: { orgId: ORG, name: "Org", role: papel },
    };
  });
});

describe("GET /fiscal-rtc-aliquotas", () => {
  it("viewer lê a lista da própria org ordenada e normalizada, com referência Anexo I", async () => {
    estado.linhas = [
      {
        competencia: "2027-02-01",
        aliquota_das: "9.4500",
        anexo: 1,
        faixa: 1,
        p_ibs_partilha: "0.1700",
        p_cbs_partilha: "15.3300",
        p_ibs_sn: "0.0161",
        p_cbs_sn: "1.4487",
        memoria_calculo: "9.45% × 15.33% = 1.4487% (CBS)",
        fonte: "manual",
        observacao: null,
      },
    ];
    papel = "viewer";
    const res = await GET(req("GET"));
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      data: { competencia: string; p_cbs_sn: number }[];
      meta: { partilha_referencia: { fonte: string; faixas: Record<string, unknown> } };
    };
    expect(body.data[0]).toMatchObject({ competencia: "2027-02-01", p_cbs_sn: 1.4487, p_ibs_sn: 0.0161 });
    expect(body.meta.partilha_referencia.fonte).toContain("Res. CGSN 196/2026");
    expect(body.meta.partilha_referencia.faixas["6"]).toMatchObject({ pCbsPartilha: 34.02, pIbsPartilha: 0 });
    expect(estado.filtros).toContainEqual(["fiscal_rtc_aliquotas_sn.organization_id", ORG]);
    expect(requireRole).toHaveBeenCalledWith("viewer", expect.objectContaining({ requestId: expect.any(String) }));
  });
});

describe("PUT /fiscal-rtc-aliquotas", () => {
  const CORPO = {
    competencia: "2027-01",
    aliquota_das: 9.45,
    anexo: 1,
    faixa: 1,
    p_ibs_partilha: 0.17,
    p_cbs_partilha: 15.33,
    observacao: "  Anexo I  ",
  };

  it("manager grava linha manual com memória canônica, sem p_ibs_sn/p_cbs_sn e audita só após sucesso", async () => {
    const res = await PUT(req("PUT", CORPO));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { data: { p_ibs_sn: number; p_cbs_sn: number; fonte: string } };
    expect(body.data.p_ibs_sn).toBe(0.0161);
    expect(body.data.p_cbs_sn).toBe(1.4487);
    expect(body.data.fonte).toBe("manual");

    expect(estado.upsertOpts).toEqual({ onConflict: "organization_id,competencia" });
    expect(estado.upsertPayload).toMatchObject({
      organization_id: ORG,
      competencia: "2027-01-01",
      aliquota_das: 9.45,
      anexo: 1,
      faixa: 1,
      p_ibs_partilha: 0.17,
      p_cbs_partilha: 15.33,
      fonte: "manual",
      observacao: "Anexo I",
    });
    const p = estado.upsertPayload as Record<string, unknown>;
    expect(Object.prototype.hasOwnProperty.call(p, "p_ibs_sn")).toBe(false);
    expect(Object.prototype.hasOwnProperty.call(p, "p_cbs_sn")).toBe(false);
    expect(String(p.memoria_calculo)).toContain("9.45% × 15.33% = 1.4487%");
    expect(String(p.memoria_calculo).trim().length).toBeGreaterThan(0);
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "fiscal_rtc_aliquota.upserted",
        organizationId: ORG,
        actorUserId: USER,
        resourceType: "fiscal_rtc_aliquotas_sn",
        resourceId: null,
        metadata: { competencia: "2027-01-01", fonte: "manual" },
      }),
    );
  });

  it("não aceita p_ibs_sn/p_cbs_sn do cliente (422 e nada gravado)", async () => {
    for (const extra of [{ p_ibs_sn: 0.0161 }, { p_cbs_sn: 1.4487 }, { fonte: "rfb" }]) {
      const res = await PUT(req("PUT", { ...CORPO, ...extra }));
      expect(res.status, JSON.stringify(extra)).toBe(422);
    }
    expect(estado.upsertPayload).toBeNull();
    expect(audit).not.toHaveBeenCalled();
  });

  it("recusa partilha fora de faixa e competência inválida sem gravar", async () => {
    expect((await PUT(req("PUT", { ...CORPO, p_ibs_partilha: 101 }))).status).toBe(422);
    expect((await PUT(req("PUT", { ...CORPO, p_cbs_partilha: -1 }))).status).toBe(422);
    expect((await PUT(req("PUT", { ...CORPO, aliquota_das: 100.1 }))).status).toBe(422);
    expect((await PUT(req("PUT", { ...CORPO, competencia: "março" }))).status).toBe(422);
    expect(estado.upsertPayload).toBeNull();
    expect(audit).not.toHaveBeenCalled();
  });

  it("viewer/agent não gravam (403 do guard)", async () => {
    papel = "viewer";
    expect((await PUT(req("PUT", CORPO))).status).toBe(403);
    papel = "agent";
    expect((await PUT(req("PUT", CORPO))).status).toBe(403);
    expect(estado.upsertPayload).toBeNull();
  });

  it("erro do banco vira 500 e não audita", async () => {
    estado.upsertError = { code: "XX000", message: "falhou" };
    const res = await PUT(req("PUT", CORPO));
    expect(res.status).toBe(500);
    expect(audit).not.toHaveBeenCalled();
  });
});
