import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { createClient } from "@/lib/supabase/server";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));

const ORG = "22222222-2222-4222-8222-222222222222";
const CARGA = "33333333-3333-4333-8333-333333333333";

type Item = { id: string; separado_em: string | null };

function banco(opcoes: {
  carga: { id: string; status: string } | null;
  itens?: Item[];
  marcados?: { id: string }[];
}) {
  const updates: unknown[] = [];
  const cliente = {
    from: (tabela: string) => {
      let op = "select";
      const q: Record<string, unknown> = {};
      q.select = () => q;
      q.eq = () => q;
      q.is = () => q;
      q.maybeSingle = () => Promise.resolve({ data: opcoes.carga, error: null });
      q.update = (v: unknown) => {
        op = "update";
        updates.push(v);
        return q;
      };
      q.then = (ok: (v: unknown) => void) =>
        Promise.resolve(
          tabela === "shipment_orders" && op === "select"
            ? { data: opcoes.itens ?? [], error: null }
            : { data: opcoes.marcados ?? [], error: null },
        ).then(ok);
      return q;
    },
  };
  return { cliente, updates };
}

function patch(corpo: unknown): Promise<Response> {
  return import("./route").then(({ PATCH }) =>
    PATCH(
      new NextRequest(`http://x/api/v1/shipments/${CARGA}/orders/separacao`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(corpo),
      }),
      { params: Promise.resolve({ id: CARGA }) },
    ),
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(requireRole).mockResolvedValue({
    ok: true,
    user: { id: "u1" },
    org: { orgId: ORG, role: "agent" },
  } as never);
});

describe("PATCH /shipments/[id]/orders/separacao", () => {
  it("carga montando marca todos os pendentes, devolve contagens e audita uma vez", async () => {
    const { cliente, updates } = banco({
      carga: { id: CARGA, status: "montando" },
      itens: [
        { id: "i1", separado_em: null },
        { id: "i2", separado_em: null },
        { id: "i3", separado_em: "2026-11-01T10:00:00Z" },
      ],
      marcados: [{ id: "i1" }, { id: "i2" }],
    });
    vi.mocked(createClient).mockResolvedValue(cliente as never);

    const res = await patch({ separado: true });
    expect(res.status).toBe(200);
    const corpo = (await res.json()) as {
      data: { separados: number; total: number; ja_separados: number };
    };
    expect(corpo.data).toEqual({ separados: 2, total: 3, ja_separados: 1 });

    expect(updates).toHaveLength(1);
    expect(updates[0]).toMatchObject({
      separado_por: "u1",
      separado_em: expect.any(String),
    });
    expect(audit).toHaveBeenCalledTimes(1);
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "shipment.separacao_lote",
        resourceType: "shipments",
        resourceId: CARGA,
        metadata: { marcados: 2, total: 3, ja_separados: 1 },
      }),
    );
  });

  it("segunda chamada é idempotente: 0 marcados e nenhum UPDATE", async () => {
    const { cliente, updates } = banco({
      carga: { id: CARGA, status: "montando" },
      itens: [
        { id: "i1", separado_em: "2026-11-28T10:00:00Z" },
        { id: "i2", separado_em: "2026-11-28T10:00:00Z" },
      ],
      marcados: [],
    });
    vi.mocked(createClient).mockResolvedValue(cliente as never);

    const res = await patch({ separado: true });
    expect(res.status).toBe(200);
    const corpo = (await res.json()) as {
      data: { separados: number; total: number; ja_separados: number };
    };
    expect(corpo.data).toEqual({ separados: 0, total: 2, ja_separados: 2 });
    expect(updates).toHaveLength(0);
  });

  it("carga fora de montagem → 409 e nenhuma escrita", async () => {
    const { cliente, updates } = banco({ carga: { id: CARGA, status: "em_rota" } });
    vi.mocked(createClient).mockResolvedValue(cliente as never);

    const res = await patch({ separado: true });
    expect(res.status).toBe(409);
    const corpo = (await res.json()) as { error: { code: string } };
    expect(corpo.error.code).toBe("state_conflict");
    expect(updates).toHaveLength(0);
  });

  it("carga de outra organização não é encontrada e nada é escrito", async () => {
    const { cliente, updates } = banco({ carga: null });
    vi.mocked(createClient).mockResolvedValue(cliente as never);

    const res = await patch({ separado: true });
    expect(res.status).toBe(404);
    expect(updates).toHaveLength(0);
  });

  it("separado=false é recusado com 422 sem acessar a carga", async () => {
    const { cliente, updates } = banco({ carga: { id: CARGA, status: "montando" } });
    vi.mocked(createClient).mockResolvedValue(cliente as never);

    const res = await patch({ separado: false });
    expect(res.status).toBe(422);
    expect(updates).toHaveLength(0);
  });
});
