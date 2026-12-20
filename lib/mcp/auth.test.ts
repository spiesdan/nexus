import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));

import { ensureRole, ensureScope, McpAuthError, scopesRole } from "./auth";

describe("scopesRole / ensureScope (B-4)", () => {
  it("actor:ai_agent sem role:* deriva papel agent (nunca eleva)", () => {
    expect(scopesRole(["mcp:read", "actor:ai_agent"])).toBe("agent");
    expect(scopesRole(["mcp:read", "actor:ai_agent", "agent_run:r1"])).toBe("agent");
    expect(scopesRole(["mcp:read", "actor:ai_agent", "role:ai_operator"])).toBe("ai_operator");
  });

  it("token só-leitura (mcp:read + actor:ai_agent) não tem mcp:write", () => {
    const scopes = ["mcp:read", "actor:ai_agent", "agent_run:r1"];
    expect(() => ensureScope(scopes, "mcp:read")).not.toThrow();
    let erro: unknown;
    try {
      ensureScope(scopes, "mcp:write");
    } catch (e) {
      erro = e;
    }
    expect(erro).toBeInstanceOf(McpAuthError);
    expect((erro as McpAuthError).mcpCode).toBe(-32002);
    expect((erro as McpAuthError).httpStatus).toBe(403);
    expect((erro as Error).message).toBe("Token missing required scope 'mcp:write'.");
  });

  it("papel agent não alcança piso manager/ai_operator", () => {
    expect(() => ensureRole("agent", "agent")).not.toThrow();
    expect(() => ensureRole("agent", "ai_operator")).toThrow(McpAuthError);
    expect(() => ensureRole("agent", "manager")).toThrow(McpAuthError);
  });
});
