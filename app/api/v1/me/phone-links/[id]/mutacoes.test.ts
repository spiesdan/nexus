import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { audit } from "@/lib/audit";
import { mfaFrescaNaSessao } from "@/lib/auth/mfa-fresca-da-sessao";
import { requireRole } from "@/lib/auth/require-role";
import {
  aprovarVinculoDoUsuario,
  recusarVinculoDoUsuario,
  revogarVinculoDoUsuario,
} from "@/lib/auth/vinculos-do-usuario";

import { GET } from "../route";
import { POST as aprovar } from "./approve/route";
import { POST as recusar } from "./reject/route";
import { POST as revogar } from "./revoke/route";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/auth/mfa-fresca-da-sessao", () => ({ mfaFrescaNaSessao: vi.fn() }));
vi.mock("@/lib/auth/vinculos-do-usuario", () => ({
  listarVinculosDoUsuario: vi.fn(),
  aprovarVinculoDoUsuario: vi.fn(),
  recusarVinculoDoUsuario: vi.fn(),
  revogarVinculoDoUsuario: vi.fn(),
}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn(() => ({})) }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));

const ORG = "11111111-1111-4111-8111-111111111111";
const USER = "22222222-2222-4222-8222-222222222222";
const OUTRO = "33333333-3333-4333-8333-333333333333";

const ctx = (id: string) => ({ params: Promise.resolve({ id }) });

function req(id: string, corpo: unknown = { id }) {
  return new NextRequest(`http://localhost/api/v1/me/phone-links/${id}/approve`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(corpo),
  });
}

const vinculo = {
  id: OUTRO,
  phone_e164: "+5511987654321",
  phone_masked: "+5511*****4321",
  status: "active" as const,
  created_at: new Date().toISOString(),
  approved_at: new Date().toISOString(),
  revoked_at: null,
  challenge_expires_at: null,
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(requireRole).mockResolvedValue({
    ok: true,
    org: { orgId: ORG },
    user: { id: USER },
  } as never);
  vi.mocked(mfaFrescaNaSessao).mockResolvedValue(true);
  vi.mocked(audit).mockResolvedValue(undefined as never);
});

describe("mutações do vínculo: autorização", () => {
  it("usuário sem papel de admin não aprova (o guard decide, a rota obedece)", async () => {
    const negado = new Response(JSON.stringify({ error: { code: "forbidden_role" } }), {
      status: 403,
    });
    vi.mocked(requireRole).mockResolvedValue({ ok: false, response: negado } as never);

    const res = await aprovar(req(OUTRO), ctx(OUTRO));

    expect(res).toBe(negado);
    expect(aprovarVinculoDoUsuario).not.toHaveBeenCalled();
  });

  it.each([
    ["approve", aprovar],
    ["reject", recusar],
    ["revoke", revogar],
  ] as const)("%s sem MFA fresca na sessão recusa com 403 e não toca no banco", async (_nome, rota) => {
    vi.mocked(mfaFrescaNaSessao).mockResolvedValue(false);

    const res = await rota(req(OUTRO), ctx(OUTRO));

    expect(res.status).toBe(403);
    const corpo = (await res.json()) as { error: { code: string } };
    expect(corpo.error.code).toBe("mfa_required");
    expect(aprovarVinculoDoUsuario).not.toHaveBeenCalled();
    expect(recusarVinculoDoUsuario).not.toHaveBeenCalled();
    expect(revogarVinculoDoUsuario).not.toHaveBeenCalled();
  });

  it("id de outra pessoa devolve o mesmo 404 de inexistente", async () => {
    vi.mocked(aprovarVinculoDoUsuario).mockResolvedValue(null);

    const res = await aprovar(req(OUTRO), ctx(OUTRO));

    expect(res.status).toBe(404);
    const corpo = (await res.json()) as { error: { code: string } };
    expect(corpo.error.code).toBe("not_found");
    expect(aprovarVinculoDoUsuario).toHaveBeenCalledWith(
      expect.objectContaining({ organizationId: ORG, userId: USER, id: OUTRO }),
    );
  });

  it("id do corpo diferente do caminho não opera outro vínculo", async () => {
    const res = await aprovar(req(OUTRO, { id: "44444444-4444-4444-8444-444444444444" }), ctx(OUTRO));

    expect(res.status).toBe(404);
    expect(aprovarVinculoDoUsuario).not.toHaveBeenCalled();
  });

  it("aprovação do próprio vínculo devolve o contrato e audita", async () => {
    vi.mocked(aprovarVinculoDoUsuario).mockResolvedValue(vinculo);

    const res = await aprovar(req(OUTRO), ctx(OUTRO));

    expect(res.status).toBe(200);
    const corpo = (await res.json()) as { data: { status: string; phone_masked: string } };
    expect(corpo.data.status).toBe("active");
    expect(corpo.data.phone_masked).toBe("+5511*****4321");
    expect(audit).toHaveBeenCalledWith(expect.objectContaining({ action: "phone_link.approved" }));
  });

  it("rejeitar vínculo alheio (não achado) também é 404", async () => {
    vi.mocked(recusarVinculoDoUsuario).mockResolvedValue(false);

    const res = await recusar(req(OUTRO), ctx(OUTRO));

    expect(res.status).toBe(404);
    expect(audit).not.toHaveBeenCalled();
  });

  it("revogar vínculo alheio (não achado) também é 404", async () => {
    vi.mocked(revogarVinculoDoUsuario).mockResolvedValue(null);

    const res = await revogar(req(OUTRO), ctx(OUTRO));

    expect(res.status).toBe(404);
    expect(audit).not.toHaveBeenCalled();
  });
});

describe("GET /me/phone-links", () => {
  it("lista só o que o servidor resolveu para o usuário da sessão", async () => {
    const { listarVinculosDoUsuario } = await import("@/lib/auth/vinculos-do-usuario");
    vi.mocked(listarVinculosDoUsuario).mockResolvedValue([vinculo]);

    const res = await GET();

    expect(res.status).toBe(200);
    const corpo = (await res.json()) as { data: { phone_links: unknown[] } };
    expect(corpo.data.phone_links).toHaveLength(1);
    expect(listarVinculosDoUsuario).toHaveBeenCalledWith(
      expect.objectContaining({ organizationId: ORG, userId: USER }),
    );
  });
});
