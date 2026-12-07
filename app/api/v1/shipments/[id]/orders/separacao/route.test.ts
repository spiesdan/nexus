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
type Filtro = { op: string; coluna: string; valor: unknown };

let seq = 0;
/** Ids de UUID válidos — a borda recusa o que o Postgres também recusaria. */
function uuid(): string {
  seq += 1;
  const n = String(seq).padStart(12, "0");
  return `44444444-4444-4444-8444-${n}`;
}

function banco(opcoes: {
  carga: { id: string; status: string } | null;
  itens?: Item[];
  marcados?: { id: string }[];
}) {
  const updates: unknown[] = [];
  const filtros: Filtro[] = [];
  const cliente = {
    from: (tabela: string) => {
      let op = "select";
      const q: Record<string, unknown> = {};
      q.select = () => q;
      q.eq = (coluna: string, valor: unknown) => {
        filtros.push({ op, coluna, valor });
        return q;
      };
      q.is = (coluna: string, valor: unknown) => {
        filtros.push({ op, coluna, valor });
        return q;
      };
      q.not = (coluna: string, operador: string, valor: unknown) => {
        filtros.push({ op, coluna, valor: `${operador} ${String(valor)}` });
        return q;
      };
      q.in = (coluna: string, valores: unknown[]) => {
        filtros.push({ op, coluna, valor: valores });
        return q;
      };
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
  return { cliente, updates, filtros };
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

  it("desfazer com 20 ids limpa em UM UPDATE filtrado por carga e organização", async () => {
    const ids = Array.from({ length: 20 }, () => uuid());
    const { cliente, updates, filtros } = banco({
      carga: { id: CARGA, status: "montando" },
      marcados: ids.map((id) => ({ id })),
    });
    vi.mocked(createClient).mockResolvedValue(cliente as never);

    const res = await patch({ separado: false, order_ids: ids });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ data: { desfeitos: 20 } });

    expect(updates).toHaveLength(1);
    expect(updates[0]).toEqual({ separado_em: null, separado_por: null });

    // Um único UPDATE, com org e carga explícitas e só sobre quem está separado.
    const doUpdate = filtros.filter((f) => f.op === "update");
    expect(doUpdate).toEqual(
      expect.arrayContaining([
        { op: "update", coluna: "shipment_id", valor: CARGA },
        { op: "update", coluna: "organization_id", valor: ORG },
        { op: "update", coluna: "id", valor: ids },
        { op: "update", coluna: "separado_em", valor: "is null" },
      ]),
    );

    expect(audit).toHaveBeenCalledTimes(1);
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "shipment.separacao_lote_desfeita",
        resourceType: "shipments",
        resourceId: CARGA,
        metadata: { desfeitos: 20, solicitados: 20, order_ids: ids },
      }),
    );
  });

  it("segundo desfazer devolve 0 sem reescrever nada", async () => {
    const ids = Array.from({ length: 20 }, () => uuid());
    const { cliente, updates } = banco({
      carga: { id: CARGA, status: "montando" },
      marcados: [],
    });
    vi.mocked(createClient).mockResolvedValue(cliente as never);

    const res = await patch({ separado: false, order_ids: ids });
    expect(res.status).toBe(200);
    const corpo = (await res.json()) as { data: { desfeitos: number } };
    expect(corpo.data).toEqual({ desfeitos: 0 });
    // O UPDATE é um só e não casa linha nenhuma: nenhuma escrita por item.
    expect(updates).toHaveLength(1);
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({ metadata: { desfeitos: 0, solicitados: 20, order_ids: [] } }),
    );
  });

  it("carga fora de montagem → 409 e nenhuma escrita (marcar e desfazer)", async () => {
    for (const corpo of [{ separado: true }, { separado: false, order_ids: [uuid()] }]) {
      const { cliente, updates } = banco({ carga: { id: CARGA, status: "em_rota" } });
      vi.mocked(createClient).mockResolvedValue(cliente as never);

      const res = await patch(corpo);
      expect(res.status).toBe(409);
      const json = (await res.json()) as { error: { code: string } };
      expect(json.error.code).toBe("state_conflict");
      expect(updates).toHaveLength(0);
    }
  });

  it("carga de outra organização não é encontrada e nada é escrito", async () => {
    const { cliente, updates } = banco({ carga: null });
    vi.mocked(createClient).mockResolvedValue(cliente as never);

    const res = await patch({ separado: true });
    expect(res.status).toBe(404);
    expect(updates).toHaveLength(0);
  });

  it("desfazer sem order_ids, vazio, acima de 200 ou id não-UUID → 422 sem escrita", async () => {
    const casos = [
      { separado: false },
      { separado: false, order_ids: [] },
      { separado: false, order_ids: Array.from({ length: 201 }, () => uuid()) },
      { separado: false, order_ids: ["nao-e-uuid"] },
    ];
    for (const corpo of casos) {
      const { cliente, updates } = banco({ carga: { id: CARGA, status: "montando" } });
      vi.mocked(createClient).mockResolvedValue(cliente as never);

      const res = await patch(corpo);
      expect(res.status, JSON.stringify(corpo).slice(0, 60)).toBe(422);
      expect(updates).toHaveLength(0);
    }
    // A validação barra ANTES de ler a carga: nenhuma ida ao banco.
    expect(createClient).not.toHaveBeenCalled();
  });
});
