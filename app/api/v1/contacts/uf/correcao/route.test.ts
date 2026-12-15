import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { fail } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { ROLE_RANK, type AuthUser, type Role } from "@/lib/auth/types";
import { montarPlanoDaOrganizacao } from "@/lib/contacts/correcao-uf-execucao";
import { createAdminClient } from "@/lib/supabase/admin";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn().mockResolvedValue(undefined) }));
vi.mock("@/lib/contacts/correcao-uf-execucao", () => ({ montarPlanoDaOrganizacao: vi.fn() }));

const ORG = "11111111-1111-4111-8111-111111111111";
const USER = "33333333-3333-4333-8333-333333333333";
const HASH_ENSAIO = "a".repeat(64);
const HASH_ATUAL = "b".repeat(64);

const RESUMO = {
  total: 0,
  corrigiveis: 0,
  revisar_homonimo: 0,
  revisar_sem_prova: 0,
  barrados_nota: 0,
  fora: 0,
  ja_corretos: 0,
  sem_cidade: 0,
  confirmados: 0,
};

function sessao() {
  const user = { id: USER } as AuthUser;
  vi.mocked(requireRole).mockImplementation(async (min: Role) =>
    ROLE_RANK["manager" as Role] >= ROLE_RANK[min]
      ? { ok: true, user, org: { orgId: ORG, name: "Org", role: "manager" as Role } }
      : { ok: false, response: fail("forbidden_role", "x", 403, {}) },
  );
}

function post(corpo: unknown) {
  return new NextRequest("http://x/api/v1/contacts/uf/correcao", {
    method: "POST",
    body: JSON.stringify(corpo),
    headers: { "content-type": "application/json" },
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  sessao();
  vi.mocked(createAdminClient).mockReturnValue({} as never);
  vi.mocked(montarPlanoDaOrganizacao).mockResolvedValue({
    plano: { itens: [], resumo: RESUMO },
    resumo: RESUMO,
    hash: HASH_ATUAL,
    contatosComNota: new Set(),
    confirmacoes: new Map(),
    quantidadeContatos: 0,
  });
});

describe("POST /api/v1/contacts/uf/correcao", () => {
  it("hash diferente do ensaio devolve 409 plano_desatualizado e não chama a RPC", async () => {
    const { POST } = await import("./route");
    const res = await POST(post({ confirmado: true, hash: HASH_ENSAIO }));
    expect(res.status).toBe(409);
    const corpo = (await res.json()) as {
      error: { code: string; details?: { hash_atual?: string } };
    };
    expect(corpo.error.code).toBe("plano_desatualizado");
    expect(corpo.error.details?.hash_atual).toBe(HASH_ATUAL);
    expect(montarPlanoDaOrganizacao).toHaveBeenCalledWith(expect.anything(), ORG);
  });

  it("hash igual com plano sem corrigíveis devolve 200 sem escrever", async () => {
    const { POST } = await import("./route");
    const res = await POST(post({ confirmado: true, hash: HASH_ATUAL }));
    expect(res.status).toBe(200);
    const corpo = (await res.json()) as {
      data: { lote_id: string | null; aplicados: number; pulados: unknown[] };
    };
    expect(corpo.data).toMatchObject({ lote_id: null, aplicados: 0, pulados: [] });
  });
});
