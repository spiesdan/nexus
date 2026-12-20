/**
 * B-4 — o caminho do edge/Operador (`buildMcpTurnTools`) respeita o perfil
 * explícito: operador mantém o contrato; somente_leitura minta e passa ao MCP
 * auth/ctx sem `mcp:write` nem `role:ai_operator`.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const mintSpy = vi.hoisted(() => vi.fn());
const revokeSpy = vi.hoisted(() => vi.fn());
const pickSpy = vi.hoisted(() => vi.fn());

vi.mock("@/lib/ai/runtime/mcp_token", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/ai/runtime/mcp_token")>();
  return {
    ...actual,
    mintEphemeralToken: (...args: unknown[]) => mintSpy(...args),
    revokeEphemeralToken: (...args: unknown[]) => revokeSpy(...args),
  };
});
vi.mock("@/lib/ai/runtime/tools", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/ai/runtime/tools")>();
  return {
    ...actual,
    pickToolsFromMcp: (input: unknown) => {
      pickSpy(input);
      return {};
    },
  };
});

import { buildMcpTurnTools } from "@/lib/agent-engine/edge/crm/mcp-tools";

const cfg = { supabase: {} as never } as never;
const ids = { organizationId: "org-1", jobId: "job-b4", conversationId: null };
const agentConfig = {
  agentId: "agent-1",
  toolIds: ["crm_get_contact"],
  versionCreatedBy: "user-1",
  agentCreatedBy: "user-1",
  pipelineIds: [],
} as never;
const log = { warn: vi.fn() } as never;

interface PickInput {
  auth: { role: string; scopes: string[] };
  ctx: { role: string; actor: { role: string } };
}

beforeEach(() => {
  mintSpy.mockReset();
  mintSpy.mockResolvedValue({ id: "tok-edge", plaintext: "p", expiresAt: "2026-12-19T12:00:00.000Z" });
  revokeSpy.mockReset();
  pickSpy.mockReset();
});

describe("B-4 — edge/crm/mcp-tools.ts respeita o perfil explícito", () => {
  it("default operador mantém mcp:write e role:ai_operator", async () => {
    const out = await buildMcpTurnTools(cfg, ids, agentConfig, log);
    expect(out).not.toBeNull();
    expect(mintSpy.mock.calls[0]![0]).toMatchObject({ perfil: "operador", runId: "job-b4" });
    const input = pickSpy.mock.calls[0]![0] as PickInput;
    expect(input.auth.role).toBe("ai_operator");
    expect(input.auth.scopes).toEqual([
      "mcp:read",
      "mcp:write",
      "actor:ai_agent",
      "agent_run:job-b4",
      "role:ai_operator",
    ]);
    expect(input.ctx.role).toBe("ai_operator");
    expect(input.ctx.actor.role).toBe("ai_operator");
  });

  it("somente_leitura minta e monta auth/ctx sem mcp:write/role:ai_operator", async () => {
    const out = await buildMcpTurnTools(cfg, ids, agentConfig, log, "somente_leitura");
    expect(out).not.toBeNull();
    expect(mintSpy.mock.calls[0]![0]).toMatchObject({
      perfil: "somente_leitura",
      runId: "job-b4",
      organizationId: "org-1",
    });
    const input = pickSpy.mock.calls[0]![0] as PickInput;
    expect(input.auth.role).toBe("agent");
    expect(input.ctx.role).toBe("agent");
    expect(input.ctx.actor.role).toBe("agent");
    expect(input.auth.scopes).toEqual(["mcp:read", "actor:ai_agent", "agent_run:job-b4"]);
    expect(input.auth.scopes).not.toContain("mcp:write");
    expect(input.auth.scopes.some((s) => s.startsWith("role:"))).toBe(false);
  });
});
