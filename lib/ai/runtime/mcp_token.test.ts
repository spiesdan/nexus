import { beforeEach, describe, expect, it, vi } from "vitest";

const insertSpy = vi.hoisted(() => vi.fn());
const fromSpy = vi.hoisted(() =>
  vi.fn(() => {
    const chain: Record<string, unknown> = {};
    chain.insert = (row: Record<string, unknown>) => {
      insertSpy(row);
      return chain;
    };
    chain.select = () => chain;
    chain.single = async () => ({
      data: { id: "tok-1", expires_at: "2026-12-19T12:00:00.000Z" },
      error: null,
    });
    chain.maybeSingle = async () => ({ data: null, error: null });
    return chain;
  }),
);
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({ from: fromSpy }),
}));

import {
  mintEphemeralToken,
  PERFIL_TOKEN_MCP_PADRAO,
  perfilDoTokenMcp,
} from "./mcp_token";

const ORG = "11111111-1111-4111-8111-111111111111";

beforeEach(() => {
  insertSpy.mockClear();
  fromSpy.mockClear();
});

describe("mintEphemeralToken — perfis explícitos (B-4)", () => {
  it("default é operador e mantém os scopes atuais (com mcp:write e role:ai_operator)", async () => {
    expect(PERFIL_TOKEN_MCP_PADRAO).toBe("operador");
    const r = await mintEphemeralToken({
      organizationId: ORG,
      runId: "run-op",
      versionCreatedBy: "user-1",
    });
    expect(r.id).toBe("tok-1");
    const row = insertSpy.mock.calls[0]![0] as { scopes: string[] };
    expect(row.scopes).toEqual([
      "mcp:read",
      "mcp:write",
      "actor:ai_agent",
      "agent_run:run-op",
      "role:ai_operator",
    ]);
  });

  it("perfil somente_leitura grava só mcp:read + actor:ai_agent + agent_run (sem mcp:write/role:ai_operator)", async () => {
    await mintEphemeralToken({
      organizationId: ORG,
      runId: "run-ro",
      versionCreatedBy: "user-1",
      perfil: "somente_leitura",
    });
    const row = insertSpy.mock.calls[0]![0] as { scopes: string[] };
    expect(row.scopes).toEqual(["mcp:read", "actor:ai_agent", "agent_run:run-ro"]);
    expect(row.scopes).not.toContain("mcp:write");
    expect(row.scopes.some((s) => s.startsWith("role:"))).toBe(false);
    expect(perfilDoTokenMcp("somente_leitura", "run-ro").role).toBe("agent");
  });

  it("perfil inválido falha fechado sem gravar token (não cai no operador)", async () => {
    await expect(
      mintEphemeralToken({
        organizationId: ORG,
        runId: "run-x",
        versionCreatedBy: "user-1",
        perfil: "admin" as never,
      }),
    ).rejects.toThrow(/perfil_de_token_mcp_invalido/);
    expect(insertSpy).not.toHaveBeenCalled();
  });
});
