import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { requireRole } from "@/lib/auth/require-role";
import { audit } from "@/lib/audit";
import { createClient } from "@/lib/supabase/server";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));

import { PATCH } from "./[id]/route";
import { POST } from "./route";

const ORG = "11111111-1111-4111-8111-111111111111";
const USER = "22222222-2222-4222-8222-222222222222";

type Estado = {
  existente: Record<string, unknown> | null;
  inseridos: Record<string, unknown>[];
  atualizados: Record<string, unknown>[];
};

function fakeSupabase(estado: Estado) {
  return {
    from: () => {
      let op = "select";
      let payload: unknown = null;
      const q: Record<string, unknown> = {};
      q.select = () => q;
      q.eq = () => q;
      q.maybeSingle = async () => {
        if (op === "select") return { data: estado.existente, error: null };
        if (op === "update") return { data: { ...(estado.existente ?? {}), ...(payload as object) }, error: null };
        return { data: null, error: null };
      };
      q.single = async () => ({ data: { id: "p1", ...(payload as object) }, error: null });
      q.insert = (p: unknown) => {
        op = "insert";
        payload = p;
        estado.inseridos.push(p as Record<string, unknown>);
        return q;
      };
      q.update = (p: unknown) => {
        op = "update";
        payload = p;
        estado.atualizados.push(p as Record<string, unknown>);
        return q;
      };
      return q;
    },
  };
}

function req(metodo: string, body: unknown): NextRequest {
  return new NextRequest("http://x/api/v1/products", {
    method: metodo,
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

let estado: Estado;

beforeEach(() => {
  vi.clearAllMocks();
  estado = { existente: { id: "p1", cst_ibscbs: "200", cclass_trib: "200035", cativsn: null }, inseridos: [], atualizados: [] };
  vi.mocked(createClient).mockResolvedValue(fakeSupabase(estado) as never);
  vi.mocked(requireRole).mockResolvedValue({
    ok: true,
    user: { id: USER, is_platform_admin: false },
    org: { orgId: ORG, name: "Org", role: "admin" },
  } as never);
});

describe("produtos — campos RTC/IBS-CBS (admin)", () => {
  it("POST aceita e grava cst_ibscbs, cclass_trib, p_red_ibs, p_red_cbs e cativsn", async () => {
    const res = await POST(
      req("POST", {
        codigo: "P1",
        nome: "Sabão",
        preco_cents: 1000,
        cst_ibscbs: "200",
        cclass_trib: "200035",
        p_red_ibs: 60,
        p_red_cbs: 60,
        cativsn: "01",
      }),
    );
    expect(res.status).toBe(201);
    expect(estado.inseridos[0]).toMatchObject({
      organization_id: ORG,
      cst_ibscbs: "200",
      cclass_trib: "200035",
      p_red_ibs: 60,
      p_red_cbs: 60,
      cativsn: "01",
    });
    expect(requireRole).toHaveBeenCalledWith(
      "admin",
      expect.objectContaining({ allowPlatformAdmin: true }),
    );
    expect(audit).toHaveBeenCalled();
  });

  it("POST recusa par incoerente e cAtivSN 05–14/90+000001 com 422, sem inserir", async () => {
    const incoerente = await POST(
      req("POST", {
        codigo: "P1",
        nome: "Sabão",
        preco_cents: 1000,
        cst_ibscbs: "200",
        cclass_trib: "000001",
      }),
    );
    expect(incoerente.status).toBe(422);
    const body1 = (await incoerente.json()) as { error: { details: Record<string, string[]> } };
    expect(body1.error.details.cclass_trib?.join(" ")).toMatch(/não combinam/);

    const servico = await POST(
      req("POST", { codigo: "P2", nome: "Sabão", preco_cents: 1000, cativsn: "10" }),
    );
    expect(servico.status).toBe(422);

    const noventa = await POST(
      req("POST", {
        codigo: "P3",
        nome: "Sabão",
        preco_cents: 1000,
        cativsn: "90",
        cclass_trib: "000001",
      }),
    );
    expect(noventa.status).toBe(422);
    expect(estado.inseridos).toHaveLength(0);
  });

  it("PATCH valida coerência contra o valor salvo e não grava par incoerente", async () => {
    const res = await PATCH(
      req("PATCH", { cclass_trib: "000001" }),
      { params: Promise.resolve({ id: "p1" }) } as never,
    );
    expect(res.status).toBe(422);
    const body = (await res.json()) as { error: { details: Record<string, string[]> } };
    expect(body.error.details.cclass_trib?.[0]).toMatch(/não combinam/);
    expect(estado.atualizados).toHaveLength(0);
  });

  it("PATCH válido grava o campo e audita", async () => {
    const res = await PATCH(
      req("PATCH", { p_red_ibs: 20, p_red_cbs: 20, cativsn: "02" }),
      { params: Promise.resolve({ id: "p1" }) } as never,
    );
    expect(res.status).toBe(200);
    expect(estado.atualizados[0]).toMatchObject({ p_red_ibs: 20, p_red_cbs: 20, cativsn: "02" });
    expect(audit).toHaveBeenCalled();
  });
});
