/**
 * B-4 — perfil `somente_leitura` no caminho do runtime (`lib/ai/runtime/agent.ts`)
 * e na ponte in-process (`lib/ai/runtime/tools.ts`): auth/ctx em memória sem
 * `mcp:write`/`role:ai_operator`; leitura passa, escrita é negada antes do
 * handler e auditada com `success:false` + args redigidos.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const auditSpy = vi.hoisted(() => vi.fn());
vi.mock("@/lib/audit", () => ({ audit: (e: unknown) => auditSpy(e) }));

import { construirAuthEContextoMcp } from "@/lib/ai/runtime/agent";
import { pickToolsFromMcp } from "@/lib/ai/runtime/tools";
import { getToolByName } from "@/lib/mcp/tools";

const ORG = "11111111-1111-4111-8111-111111111111";
const RUN = "run-b4-1";
const CPF = "529.982.247-25";

function authCtx(perfil: "operador" | "somente_leitura") {
  return construirAuthEContextoMcp({
    perfil,
    organizationId: ORG,
    runId: RUN,
    agentId: "agent-1",
    tokenId: "tok-1",
    conversationId: null,
    supabase: {} as never,
  });
}

beforeEach(() => {
  auditSpy.mockReset();
});

describe("B-4 — runtime/agent.ts monta auth/ctx pelo perfil", () => {
  it("somente_leitura: role agent nos dois objetos, sem mcp:write/role:*", () => {
    const { auth, ctx } = authCtx("somente_leitura");
    expect(auth.role).toBe("agent");
    expect(ctx.role).toBe("agent");
    expect(auth.actor.type).toBe("ai_agent");
    if (auth.actor.type !== "ai_agent") throw new Error("actor deveria ser ai_agent");
    expect(auth.actor.role).toBe("agent");
    expect(auth.scopes).toEqual(["mcp:read", "actor:ai_agent", `agent_run:${RUN}`]);
    expect(auth.scopes).not.toContain("mcp:write");
    expect(auth.scopes.some((s) => s.startsWith("role:"))).toBe(false);
    expect(ctx.actor).toEqual(auth.actor);
  });

  it("operador (default) mantém role ai_operator e mcp:write", () => {
    const { auth, ctx } = authCtx("operador");
    expect(auth.role).toBe("ai_operator");
    expect(ctx.role).toBe("ai_operator");
    expect(auth.scopes).toEqual([
      "mcp:read",
      "mcp:write",
      "actor:ai_agent",
      `agent_run:${RUN}`,
      "role:ai_operator",
    ]);
  });
});

describe("B-4 — ponte do runtime: somente_leitura lê, não escreve", () => {
  it("chama tool de leitura (crm_get_contact) com mcp:read e audita success", async () => {
    const def = getToolByName("crm_get_contact")!;
    const original = def.handler;
    const handlerSpy = vi.fn(async () => ({ contact: { id: "contact-1" } }));
    def.handler = handlerSpy as never;
    try {
      const { auth, ctx } = authCtx("somente_leitura");
      const tools = pickToolsFromMcp({
        supabase: ctx.supabase,
        ctx,
        auth,
        toolIds: ["crm_get_contact"],
        handoffToolEnabled: false,
        pipelineIds: [],
        handoffSignal: { triggered: false },
      });
      const alvo = tools["crm_get_contact"] as unknown as {
        execute: (a: unknown) => Promise<unknown>;
      };
      const out = await alvo.execute({ contact_id: "22222222-2222-4222-8222-222222222222" });
      expect(handlerSpy).toHaveBeenCalledTimes(1);
      expect(out).toEqual({ contact: { id: "contact-1" } });
      await vi.waitFor(() => expect(auditSpy).toHaveBeenCalled());
      const entry = auditSpy.mock.calls[0]![0] as { metadata: Record<string, unknown> };
      expect(entry.metadata.success).toBe(true);
      expect(entry.metadata.tool_name).toBe("crm_get_contact");
    } finally {
      def.handler = original;
    }
  });

  it("nega tool de escrita (mcp:write) sem chamar o handler e audita args redigidos", async () => {
    const def = getToolByName("commercial_create_order")!;
    const original = def.handler;
    const handlerSpy = vi.fn(async () => ({ id: "ped-1" }));
    def.handler = handlerSpy as never;
    try {
      const { auth, ctx } = authCtx("somente_leitura");
      const tools = pickToolsFromMcp({
        supabase: ctx.supabase,
        ctx,
        auth,
        toolIds: ["commercial_create_order"],
        handoffToolEnabled: false,
        pipelineIds: [],
        handoffSignal: { triggered: false },
      });
      const alvo = tools["commercial_create_order"] as unknown as {
        execute: (a: unknown) => Promise<unknown>;
      };
      const out = await alvo.execute({
        cpf: CPF,
        authorization: "Bearer segredo-de-teste",
        contact_id: "22222222-2222-4222-8222-222222222222",
        cliente_nome: "Cliente Sintético",
        itens: [{ codigo: "P-1", quantidade: 1 }],
      });
      expect(handlerSpy).not.toHaveBeenCalled();
      expect(out).toHaveProperty("error");

      await vi.waitFor(() => expect(auditSpy).toHaveBeenCalled());
      const entry = auditSpy.mock.calls[0]![0] as {
        metadata: Record<string, unknown>;
        actorApiTokenId?: string;
      };
      expect(entry.metadata.success).toBe(false);
      expect(String(entry.metadata.error)).toContain("mcp:write");
      const args = entry.metadata.args as Record<string, unknown>;
      expect(args.cpf).toBe("[redacted]");
      expect(args.authorization).toBe("[redacted]");
      const bruto = JSON.stringify(entry.metadata);
      expect(bruto).not.toContain(CPF);
      expect(bruto).not.toContain("Bearer segredo-de-teste");
      expect(entry.actorApiTokenId).toBe("tok-1");
    } finally {
      def.handler = original;
    }
  });
});
