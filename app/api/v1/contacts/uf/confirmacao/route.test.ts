import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { fail } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { ROLE_RANK, type AuthUser, type Role } from "@/lib/auth/types";
import { createAdminClient } from "@/lib/supabase/admin";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn().mockResolvedValue(undefined) }));

const ORG = "11111111-1111-4111-8111-111111111111";
const CONTATO = "22222222-2222-4222-8222-222222222222";
const USER = "33333333-3333-4333-8333-333333333333";

function sessao() {
  const user = { id: USER } as AuthUser;
  vi.mocked(requireRole).mockImplementation(async (min: Role) =>
    ROLE_RANK["manager" as Role] >= ROLE_RANK[min]
      ? { ok: true, user, org: { orgId: ORG, name: "Org", role: "manager" as Role } }
      : { ok: false, response: fail("forbidden_role", "x", 403, {}) },
  );
}

function adminCom(contato: Record<string, unknown> | null, erroInsert?: { code: string }) {
  const inseridas: Record<string, unknown>[] = [];
  vi.mocked(createAdminClient).mockReturnValue({
    from: (tabela: string) => {
      const q: Record<string, unknown> = {};
      q.select = () => q;
      q.eq = () => q;
      q.maybeSingle = () => {
        if (tabela === "contacts") return Promise.resolve({ data: contato, error: null });
        if (tabela === "contact_uf_decisions") {
          if (erroInsert) return Promise.resolve({ data: null, error: erroInsert });
          const ultima = inseridas[inseridas.length - 1];
          return Promise.resolve({
            data: ultima
              ? {
                  id: "dec-1",
                  contact_id: CONTATO,
                  uf_confirmada: ultima.uf_confirmada,
                  estado: "confirmada",
                  em: "2026-12-15T12:00:00Z",
                }
              : null,
            error: null,
          });
        }
        return Promise.resolve({ data: null, error: null });
      };
      q.insert = (linha: Record<string, unknown>) => {
        inseridas.push(linha);
        return q;
      };
      return q;
    },
  } as never);
  return { inseridas };
}

function post(corpo: unknown) {
  return new NextRequest("http://x/api/v1/contacts/uf/confirmacao", {
    method: "POST",
    body: JSON.stringify(corpo),
    headers: { "content-type": "application/json" },
  });
}

const IRATI_SC = {
  id: CONTATO,
  cidade: "Irati",
  uf: "SC",
  is_anonymized: false,
  is_merged_into: null,
};

beforeEach(() => {
  vi.clearAllMocks();
  sessao();
});

describe("POST /api/v1/contacts/uf/confirmacao", () => {
  it("confirma UF de homônimo que é a UF atual e uma das possíveis", async () => {
    const { inseridas } = adminCom(IRATI_SC);
    const { POST } = await import("./route");
    const res = await POST(post({ contact_id: CONTATO, uf: "sc", motivo: "cliente de Irati/SC" }));
    expect(res.status).toBe(201);
    expect(inseridas[0]).toMatchObject({
      organization_id: ORG,
      contact_id: CONTATO,
      tipo: "confirmacao",
      uf_confirmada: "SC",
      estado: "confirmada",
      ator_user_id: USER,
    });
  });

  it("recusa UF que o cadastro não tem (SC confirmado como PR)", async () => {
    const { inseridas } = adminCom(IRATI_SC);
    const { POST } = await import("./route");
    const res = await POST(post({ contact_id: CONTATO, uf: "PR" }));
    expect(res.status).toBe(422);
    expect(inseridas).toHaveLength(0);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe("uf_nao_confere");
  });

  it("recusa confirmar cidade de UF única (Imbituva não é homônimo)", async () => {
    const { inseridas } = adminCom({ ...IRATI_SC, cidade: "Imbituva" });
    const { POST } = await import("./route");
    const res = await POST(post({ contact_id: CONTATO, uf: "SC" }));
    expect(res.status).toBe(422);
    expect(inseridas).toHaveLength(0);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe(
      "confirmacao_invalida",
    );
  });

  it("confirmação repetida devolve 409", async () => {
    adminCom(IRATI_SC, { code: "23505" });
    const { POST } = await import("./route");
    const res = await POST(post({ contact_id: CONTATO, uf: "SC" }));
    expect(res.status).toBe(409);
  });
});
