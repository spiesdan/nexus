/**
 * PATCH /api/v1/expedicao-bff/members/:id — dono da organização → 409
 * state_conflict (Gerência Fase 1) e no-op não vira conflito.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

import { alterarPapelMembroBff } from "@/lib/expedicao-bff/membros";
import { autenticarSessaoBff } from "@/lib/expedicao-bff/sessao-bff";

vi.mock("@/lib/expedicao-bff/sessao-bff", () => ({
  autenticarSessaoBff: vi.fn(),
  naoEncontrado: vi.fn(() => new Response("{}", { status: 404 })),
  NO_STORE: { "Cache-Control": "no-store" },
}));
vi.mock("@/lib/expedicao-bff/membros", () => ({
  alterarPapelMembroBff: vi.fn(),
  PAPEIS_BFF: ["viewer", "agent", "manager"],
}));

const ALVO = "33333333-3333-4333-8333-333333333333";

function req() {
  return new NextRequest(`http://localhost/api/v1/expedicao-bff/members/${ALVO}`, {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ role: "manager" }),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(autenticarSessaoBff).mockResolvedValue({
    ok: true,
    requestId: "req-1",
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    sessao: { userId: "u1", organizationId: "o1", papel: "manager" } as any,
  } as never);
});

describe("PATCH /api/v1/expedicao-bff/members/:id — dono", () => {
  it("conflito_org_owner → 409 state_conflict com mensagem do responsável", async () => {
    vi.mocked(alterarPapelMembroBff).mockResolvedValue("conflito_org_owner");
    const { PATCH } = await import("@/app/api/v1/expedicao-bff/members/[id]/route");
    const res = await PATCH(req(), { params: Promise.resolve({ id: ALVO }) });
    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body.error.code).toBe("state_conflict");
    expect(body.error.message).toContain("responsável da organização");
  });

  it("controle positivo: mudança de papel normal → 200", async () => {
    vi.mocked(alterarPapelMembroBff).mockResolvedValue({ user_id: ALVO, papel: "manager" });
    const { PATCH } = await import("@/app/api/v1/expedicao-bff/members/[id]/route");
    const res = await PATCH(req(), { params: Promise.resolve({ id: ALVO }) });
    expect(res.status).toBe(200);
  });
});
