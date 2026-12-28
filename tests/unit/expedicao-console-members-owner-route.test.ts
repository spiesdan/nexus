/**
 * PATCH /api/v1/expedicao/members/:id (console) — Gerência Fase 1:
 * conflito_org_owner → 409 state_conflict (nunca 200 com o literal);
 * caminho de sucesso continua 200 com o membro alterado.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

import { alterarPapelMembroBff } from "@/lib/expedicao-bff/membros";
import { autenticarConsole } from "@/lib/expedicao-bff/console-auth";

vi.mock("@/lib/expedicao-bff/console-auth", () => ({
  autenticarConsole: vi.fn(),
  NO_STORE: { "Cache-Control": "no-store" },
}));
vi.mock("@/lib/expedicao-bff/membros", () => ({
  alterarPapelMembroBff: vi.fn(),
  PAPEIS_BFF: ["viewer", "agent", "manager"],
}));
vi.mock("@/lib/expedicao-bff/sessao-bff", () => ({
  naoEncontrado: vi.fn(() => new Response("{}", { status: 404 })),
}));

const ALVO = "33333333-3333-4333-8333-333333333333";

function req(role = "manager") {
  return new NextRequest(`http://localhost/api/v1/expedicao/members/${ALVO}`, {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ role }),
  });
}
const params = { params: Promise.resolve({ id: ALVO }) };

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(autenticarConsole).mockResolvedValue({
    ok: true,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    sessao: { userId: "u1", organizationId: "o1", papel: "manager" } as any,
  } as never);
});

describe("PATCH /api/v1/expedicao/members/:id — dono da organização", () => {
  it("conflito_org_owner → 409 state_conflict (não 200 com o literal)", async () => {
    vi.mocked(alterarPapelMembroBff).mockResolvedValue("conflito_org_owner");
    const { PATCH } = await import("@/app/api/v1/expedicao/members/[id]/route");
    const res = await PATCH(req("manager"), params);
    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body.error.code).toBe("state_conflict");
    expect(body.error.message).toContain("responsável da organização");
    expect(res.headers.get("cache-control")).toBe("no-store");
  });

  it("caminho de sucesso: mudança de papel normal → 200 com o membro", async () => {
    vi.mocked(alterarPapelMembroBff).mockResolvedValue({ user_id: ALVO, papel: "manager" });
    const { PATCH } = await import("@/app/api/v1/expedicao/members/[id]/route");
    const res = await PATCH(req("manager"), params);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.data).toEqual({ user_id: ALVO, papel: "manager" });
  });
});
