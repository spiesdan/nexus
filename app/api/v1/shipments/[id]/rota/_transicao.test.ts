/**
 * Publicar (iniciar) exige motorista; placa é opcional. Finalizar não retroage.
 *
 * A rota /rota/iniciar é o ato de publicar. O guard roda só no ramo `iniciar`
 * e só com a carga `montando`: carga que já saiu não é bloqueada por um campo
 * que ninguém exigia quando ela saiu.
 */
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { requireRole } from "@/lib/auth/require-role";
import { avisarClientesDaCarga } from "@/lib/expedicao/aviso-de-carga";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { carregarCargaComParadas } from "./_carga";
import { transicaoDeRota } from "./_transicao";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn(() => ({})) }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/lib/expedicao/aviso-de-carga", () => ({
  avisarClientesDaCarga: vi.fn(async () => undefined),
}));
vi.mock("./_carga", () => ({ carregarCargaComParadas: vi.fn() }));

const ORG = "22222222-2222-4222-8222-222222222222";
const CARGA = "33333333-3333-4333-8333-333333333333";

function supabaseFalso() {
  const updates: unknown[] = [];
  return {
    cliente: {
      from: () => {
        const q: Record<string, unknown> = {};
        q.update = (v: unknown) => {
          updates.push(v);
          return q;
        };
        q.eq = () => q;
        q.then = (ok: (v: unknown) => void) => Promise.resolve({ error: null }).then(ok);
        return q;
      },
    },
    updates,
  };
}

function carga(over: Record<string, unknown> = {}) {
  return {
    carga: {
      id: CARGA,
      status: "montando",
      motorista_nome: "João",
      placa: "ABC1234",
      ...over,
    },
    itens: [{ status: "na_carga", separado_em: "2026-11-28T10:00:00Z" }],
    paradas: [{ chave: "p1", pedidos: [{ order_id: "o1" }] }],
  };
}

function req(): NextRequest {
  return new NextRequest(`http://x/api/v1/shipments/${CARGA}/rota/iniciar`, { method: "POST" });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(requireRole).mockResolvedValue({
    ok: true,
    user: { id: "u1" },
    org: { orgId: ORG, role: "agent" },
  } as never);
  const { cliente } = supabaseFalso();
  vi.mocked(createClient).mockResolvedValue(cliente as never);
  vi.mocked(carregarCargaComParadas).mockResolvedValue(carga() as never);
});

describe("transição iniciar — equipe", () => {
  it("sem motorista devolve 422 nomeando só o motorista e não atualiza", async () => {
    const { cliente, updates } = supabaseFalso();
    vi.mocked(createClient).mockResolvedValue(cliente as never);
    vi.mocked(carregarCargaComParadas).mockResolvedValue(
      carga({ motorista_nome: null, placa: "ABC1D23" }) as never,
    );

    const res = await transicaoDeRota(req(), CARGA, "iniciar");
    expect(res.status).toBe(422);
    const corpo = (await res.json()) as { error: { message: string; details: { campos: string[] } } };
    expect(corpo.error.message).toContain("motorista");
    expect(corpo.error.message).not.toContain("placa");
    expect(corpo.error.details.campos).toEqual(["motorista_nome"]);
    expect(updates).toHaveLength(0);
  });

  it("placa vazia com motorista preenchido inicia (placa é opcional)", async () => {
    vi.mocked(carregarCargaComParadas).mockResolvedValue(
      carga({ motorista_nome: "João", placa: null }) as never,
    );
    const res = await transicaoDeRota(req(), CARGA, "iniciar");
    expect(res.status).toBe(200);
    expect(avisarClientesDaCarga).toHaveBeenCalled();
  });

  it("texto legado não vazio passa e inicia", async () => {
    vi.mocked(carregarCargaComParadas).mockResolvedValue(
      carga({ motorista_nome: "Motorista antigo", placa: "ABC-1234" }) as never,
    );
    const res = await transicaoDeRota(req(), CARGA, "iniciar");
    expect(res.status).toBe(200);
    expect(avisarClientesDaCarga).toHaveBeenCalled();
  });

  it("finalizar não é bloqueado por motorista ausente (não retroage)", async () => {
    vi.mocked(carregarCargaComParadas).mockResolvedValue({
      carga: { id: CARGA, status: "em_rota", motorista_nome: null, placa: null },
      itens: [{ status: "entregue", separado_em: "2026-11-28T10:00:00Z" }],
      paradas: [],
    } as never);

    const res = await transicaoDeRota(req(), CARGA, "finalizar");
    expect(res.status).toBe(200);
  });
});
