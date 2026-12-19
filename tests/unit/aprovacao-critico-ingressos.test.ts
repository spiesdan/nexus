/**
 * B-7 — interceptação de capability `critico` nos DOIS ingressos:
 * runtime/engine (pickToolsFromMcp -> wrapMcpTool) e MCP externo
 * (executarToolMcp, extraído de lib/mcp/server.ts).
 *
 * Prova: crítico de ator de IA NÃO chama handler, cria pending, audita com args
 * redigidos e devolve mensagem de pendência; não-crítico executa direto; ator
 * humano com token manager não é interceptado; falha do banco falha fechada.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

const auditMock = vi.hoisted(() =>
  vi.fn(async (_evento: Record<string, unknown>) => undefined),
);
const getToolByNameMock = vi.hoisted(() => vi.fn());

vi.mock("@/lib/audit", () => ({ audit: auditMock }));
vi.mock("@/lib/mcp/tools", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/mcp/tools")>();
  return { ...real, getToolByName: getToolByNameMock };
});

import { pickToolsFromMcp } from "@/lib/ai/runtime/tools";
import { executarToolMcp } from "@/lib/mcp/server";
import type { McpAuthResult } from "@/lib/mcp/auth";
import type { McpContext, McpToolDefinition } from "@/lib/mcp/types";

const ORG = "11111111-1111-4111-8111-111111111111";
const RUN = "22222222-2222-4222-8222-222222222222";
const AGENT = "33333333-3333-4333-8333-333333333333";
const TELEFONE_SENTINELA = "(11) 99999-8888";

function toolDef(name: string, handler: ReturnType<typeof vi.fn>, critical = true): McpToolDefinition {
  return {
    name,
    description: "tool de teste",
    inputSchema: {
      codigo: z.string(),
      telefone: z.string().optional(),
      legenda: z.string().optional(),
      observacoes: z.string().optional(),
    },
    category: critical ? "write" : "read",
    requiresRole: critical ? "ai_operator" : "agent",
    requiresScope: critical ? "mcp:write" : "mcp:read",
    handler,
  } as unknown as McpToolDefinition;
}

function ctxAI(): McpContext {
  return {
    organizationId: ORG,
    role: "ai_operator",
    actor: { type: "ai_agent", id: RUN, agent_id: AGENT, role: "ai_operator", api_token_id: "tok" },
    apiTokenId: "tok",
    requestId: RUN,
    conversationId: null,
    supabase: {} as never,
  };
}

function authAI(): McpAuthResult {
  return {
    organizationId: ORG,
    role: "ai_operator",
    actor: { type: "ai_agent", id: RUN, agent_id: AGENT, role: "ai_operator", api_token_id: "tok" },
    apiTokenId: "tok",
    scopes: ["mcp:read", "mcp:write", "actor:ai_agent", "role:ai_operator"],
  };
}

function authHumanoManager(): McpAuthResult {
  return {
    organizationId: ORG,
    role: "manager",
    actor: { type: "user", id: "user-humano-1" },
    apiTokenId: "tok-humano",
    scopes: ["mcp:read", "mcp:write"],
  };
}

function fakeAdmin(opts: {
  existing?: { id: string; status: string; expires_at: string } | null;
  insertError?: { message: string; code?: string } | null;
} = {}) {
  const inserts: Record<string, unknown>[] = [];
  const updates: Record<string, unknown>[] = [];
  const admin = {
    from: (tabela: string) => {
      let op = "select";
      let updateVals: Record<string, unknown> | null = null;
      const chain: Record<string, unknown> = {};
      for (const m of ["eq", "is", "order", "limit", "in"]) chain[m] = () => chain;
      chain.select = () => chain;
      chain.update = (v: Record<string, unknown>) => {
        op = "update";
        updateVals = v;
        return chain;
      };
      chain.insert = (v: Record<string, unknown>) => {
        op = "insert";
        inserts.push(v);
        return chain;
      };
      chain.maybeSingle = async () => {
        if (tabela === "conversations") return { data: null, error: null };
        return { data: opts.existing ?? null, error: null };
      };
      chain.single = async () => {
        if (opts.insertError) return { data: null, error: opts.insertError };
        return { data: { id: "aprovacao-1" }, error: null };
      };
      chain.then = (resolve: (v: unknown) => unknown) => {
        if (op === "update" && updateVals) updates.push(updateVals);
        return Promise.resolve({ data: null, error: null }).then(resolve);
      };
      return chain;
    },
  };
  return { admin: admin as never, inserts, updates };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("B-7 — ingresso runtime/engine (wrapMcpTool)", () => {
  it("crítico de ator de IA: handler NÃO é chamado, cria pending, audita redigido e devolve pendência", async () => {
    const handler = vi.fn(async () => ({ enviado: true }));
    const def = toolDef("crm_send_product_photo", handler, true);
    getToolByNameMock.mockReturnValue(def);
    const { admin, inserts } = fakeAdmin();
    const ctx = ctxAI();
    ctx.supabase = admin;
    const auth = authAI();

    const tools = pickToolsFromMcp({
      supabase: admin,
      ctx,
      auth,
      toolIds: [def.name],
      handoffToolEnabled: false,
      handoffSignal: { triggered: false },
      pipelineIds: [],
    });
    const result = await (tools[def.name] as unknown as { execute: (a: unknown) => Promise<unknown> }).execute({
      codigo: "SKU-1",
      telefone: TELEFONE_SENTINELA,
    });

    expect(handler).not.toHaveBeenCalled();
    expect(inserts).toHaveLength(1);
    expect(inserts[0]).toMatchObject({
      organization_id: ORG,
      tool_name: "crm_send_product_photo",
      status: "pending",
      args: { codigo: "SKU-1", telefone: TELEFONE_SENTINELA },
    });
    expect(result).toMatchObject({
      pendente_aprovacao: true,
      id: "aprovacao-1",
      mensagem: "acao critica enviada para aprovacao humana; nao executada; id=aprovacao-1",
    });
    expect(JSON.stringify(result)).not.toContain(TELEFONE_SENTINELA);
    expect(auditMock).toHaveBeenCalledTimes(1);
    const evento = auditMock.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(evento).toMatchObject({
      action: "ai.approval_requested",
      resourceType: "agent_step_approval",
      resourceId: "aprovacao-1",
    });
    expect(JSON.stringify(evento)).not.toContain(TELEFONE_SENTINELA);
  });

  it("F1: legenda e observacoes (campos livres reais) não vazam no JSON de nenhum audit", async () => {
    const handler = vi.fn(async () => ({ enviado: true }));
    const defFoto = toolDef("crm_send_product_photo", handler, true);
    getToolByNameMock.mockReturnValue(defFoto);
    const { admin, inserts } = fakeAdmin();
    const ctx = ctxAI();
    ctx.supabase = admin;
    const legenda = "Oi Joana Sintética, segue a foto no endereço Rua das Flores, CEP 12345-678";
    const tools = pickToolsFromMcp({
      supabase: admin,
      ctx,
      auth: authAI(),
      toolIds: [defFoto.name],
      handoffToolEnabled: false,
      handoffSignal: { triggered: false },
      pipelineIds: [],
    });
    await (tools[defFoto.name] as unknown as { execute: (a: unknown) => Promise<unknown> }).execute({
      codigo: "SKU-1",
      legenda,
    });
    expect(handler).not.toHaveBeenCalled();
    // args originais ficam na linha pending para execução após aprovação.
    expect(inserts[0]?.args).toMatchObject({ codigo: "SKU-1", legenda });
    const bruto = JSON.stringify(auditMock.mock.calls);
    for (const proibido of ["Joana Sintética", "Rua das Flores", "12345-678", legenda]) {
      expect(bruto, proibido).not.toContain(proibido);
    }

    const defPedido = toolDef("commercial_create_order", handler, true);
    getToolByNameMock.mockReturnValue(defPedido);
    const { admin: admin2, inserts: inserts2 } = fakeAdmin();
    const ctx2 = ctxAI();
    ctx2.supabase = admin2;
    const observacoes = "entregar no endereço de Joana Sintética, CEP 12345-678";
    const tools2 = pickToolsFromMcp({
      supabase: admin2,
      ctx: ctx2,
      auth: authAI(),
      toolIds: [defPedido.name],
      handoffToolEnabled: false,
      handoffSignal: { triggered: false },
      pipelineIds: [],
    });
    await (tools2[defPedido.name] as unknown as { execute: (a: unknown) => Promise<unknown> }).execute({
      codigo: "SKU-2",
      observacoes,
    });
    expect(handler).not.toHaveBeenCalled();
    expect(inserts2[0]?.args).toMatchObject({ codigo: "SKU-2", observacoes });
    const bruto2 = JSON.stringify(auditMock.mock.calls);
    for (const proibido of ["Joana Sintética", "Rua das Flores", "12345-678", observacoes]) {
      expect(bruto2, proibido).not.toContain(proibido);
    }
  });

  it("não-crítico continua executando direto, sem criar pedido", async () => {
    const handler = vi.fn(async () => ({ resultado: "ok" }));
    const def = toolDef("crm_get_contact", handler, false);
    getToolByNameMock.mockReturnValue(def);
    const { admin, inserts } = fakeAdmin();
    const ctx = ctxAI();
    ctx.supabase = admin;

    const tools = pickToolsFromMcp({
      supabase: admin,
      ctx,
      auth: authAI(),
      toolIds: [def.name],
      handoffToolEnabled: false,
      handoffSignal: { triggered: false },
      pipelineIds: [],
    });
    const result = await (tools[def.name] as unknown as { execute: (a: unknown) => Promise<unknown> }).execute({
      codigo: "SKU-1",
    });
    expect(handler).toHaveBeenCalledTimes(1);
    expect(result).toEqual({ resultado: "ok" });
    expect(inserts).toEqual([]);
    expect(auditMock).not.toHaveBeenCalledWith(
      expect.objectContaining({ action: "ai.approval_requested" }),
    );
  });

  it("falha ao registrar pendência falha fechado: handler não executa e retorna erro", async () => {
    const handler = vi.fn(async () => ({ ok: true }));
    const def = toolDef("crm_send_product_photo", handler, true);
    getToolByNameMock.mockReturnValue(def);
    const { admin } = fakeAdmin({ insertError: { message: "db down" } });
    const ctx = ctxAI();
    ctx.supabase = admin;

    const tools = pickToolsFromMcp({
      supabase: admin,
      ctx,
      auth: authAI(),
      toolIds: [def.name],
      handoffToolEnabled: false,
      handoffSignal: { triggered: false },
      pipelineIds: [],
    });
    const result = await (tools[def.name] as unknown as { execute: (a: unknown) => Promise<unknown> }).execute({
      codigo: "SKU-1",
    });
    expect(handler).not.toHaveBeenCalled();
    expect(result).toMatchObject({ error: expect.stringContaining("não executada") });
  });
});

describe("B-7 — ingresso MCP externo (executarToolMcp)", () => {
  it("crítico de ator de IA não chama handler e devolve o texto de pendência", async () => {
    const handler = vi.fn(async () => ({ ok: true }));
    const def = toolDef("crm_send_product_photo", handler, true);
    const { admin, inserts } = fakeAdmin();
    const res = await executarToolMcp({
      tool: def,
      rawArgs: { codigo: "SKU-1", telefone: TELEFONE_SENTINELA },
      auth: authAI(),
      requestId: RUN,
      supabase: admin,
    });
    expect(handler).not.toHaveBeenCalled();
    expect(inserts).toHaveLength(1);
    expect(res.isError).toBeUndefined();
    const texto = res.content[0]?.text ?? "";
    expect(texto).toBe("acao critica enviada para aprovacao humana; nao executada; id=aprovacao-1");
    expect(JSON.stringify(res)).not.toContain(TELEFONE_SENTINELA);
    expect(auditMock).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "ai.approval_requested",
        resourceType: "agent_step_approval",
        resourceId: "aprovacao-1",
      }),
    );
  });

  it("não-crítico executa o handler e devolve o resultado", async () => {
    const handler = vi.fn(async () => ({ contato: "ok" }));
    const def = toolDef("crm_get_contact", handler, false);
    const { admin, inserts } = fakeAdmin();
    const res = await executarToolMcp({
      tool: def,
      rawArgs: { codigo: "SKU-1" },
      auth: authAI(),
      requestId: RUN,
      supabase: admin,
    });
    expect(handler).toHaveBeenCalledTimes(1);
    expect(inserts).toEqual([]);
    expect(res.isError).toBeUndefined();
    expect(JSON.parse(res.content[0]!.text)).toEqual({ contato: "ok" });
  });

  it("ator humano com token manager executa crítico direto (não é ator de IA)", async () => {
    const handler = vi.fn(async () => ({ executado: true }));
    const def = toolDef("crm_send_product_photo", handler, true);
    const { admin, inserts } = fakeAdmin();
    const res = await executarToolMcp({
      tool: def,
      rawArgs: { codigo: "SKU-1" },
      auth: authHumanoManager(),
      requestId: "req-humano",
      supabase: admin,
    });
    expect(handler).toHaveBeenCalledTimes(1);
    expect(inserts).toEqual([]);
    expect(res.isError).toBeUndefined();
  });

  it("falha do banco no registro falha fechado (isError, handler não chamado)", async () => {
    const handler = vi.fn(async () => ({ ok: true }));
    const def = toolDef("crm_send_product_photo", handler, true);
    const { admin } = fakeAdmin({ insertError: { message: "db down" } });
    const res = await executarToolMcp({
      tool: def,
      rawArgs: { codigo: "SKU-1" },
      auth: authAI(),
      requestId: RUN,
      supabase: admin,
    });
    expect(handler).not.toHaveBeenCalled();
    expect(res.isError).toBe(true);
    expect(res.content[0]?.text).toContain("não executada");
  });

  it("sem escopo/role é negado antes de criar pendência (handler não chamado)", async () => {
    const handler = vi.fn(async () => ({ ok: true }));
    const def = toolDef("crm_send_product_photo", handler, true);
    const { admin, inserts } = fakeAdmin();
    const res = await executarToolMcp({
      tool: def,
      rawArgs: { codigo: "SKU-1" },
      auth: { ...authAI(), scopes: ["mcp:read"] },
      requestId: RUN,
      supabase: admin,
    });
    expect(handler).not.toHaveBeenCalled();
    expect(inserts).toEqual([]);
    expect(res.isError).toBe(true);
  });
});
