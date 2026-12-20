/**
 * Core do MCP server (Spec 11 §5.3).
 *
 * `createMcpServer(authResult, requestId)` retorna instancia `McpServer` com
 * todas as tools desta wave registradas. Cada tool e exposta com:
 *   - Zod raw shape como inputSchema (registerTool aceita ZodRawShape).
 *   - Handler async que (a) checa role + scope, (b) chama o handler da
 *     wave 2, (c) audita em api_audit_log, (d) retorna content[] padrao
 *     MCP. Erros viram `{ isError: true, content: [...] }` (e o codigo
 *     MCP fica no metadata, nao no JSON-RPC error envelope).
 */
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { z } from "zod";

import { createAdminClient } from "@/lib/supabase/admin";
import { interceptarToolCritica } from "@/lib/ai/aprovacoes/interceptar";
import { redigirArgsParaAuditoria } from "@/lib/ai/aprovacoes/regras";
import { auditMcpToolCall } from "./audit";
import { ensureRole, ensureScope, type McpAuthResult } from "./auth";
import { allTools } from "./tools";
import { higienizarUuidsDeAterro } from "./uuid-de-aterro";
import type { McpContext, McpToolDefinition } from "./types";

const SERVER_NAME = "nexus";
const SERVER_VERSION = "0.1.0";

function summarizeResult(result: unknown): string | undefined {
  if (!result || typeof result !== "object") return undefined;
  const r = result as Record<string, unknown>;
  if (Array.isArray(r.contacts)) return `${r.contacts.length} contacts`;
  if (Array.isArray(r.conversations)) return `${r.conversations.length} conversations`;
  if (Array.isArray(r.messages)) return `${r.messages.length} messages`;
  if (typeof r.id === "string") return `id=${r.id}`;
  return undefined;
}

export interface ResultadoToolMcp {
  [key: string]: unknown;
  content: Array<{ type: "text"; text: string }>;
  structuredContent?: Record<string, unknown>;
  isError?: boolean;
}

/**
 * Executa UMA tool pelo ingresso MCP externo (extraído do closure do
 * registerTool para ser testável sem subir o SDK). Ordem: higiene de UUIDs →
 * ensureScope → ensureRole → B-7 (capability critica de ator de IA vira pedido
 * pendente, sem chamar handler) → handler → audit.
 */
export async function executarToolMcp(input: {
  tool: McpToolDefinition;
  rawArgs: unknown;
  auth: McpAuthResult;
  requestId: string;
  supabase: SupabaseClient;
}): Promise<ResultadoToolMcp> {
  const { tool, rawArgs, auth, requestId, supabase } = input;
  const startedAt = Date.now();
  const higiene = higienizarUuidsDeAterro(
    tool.inputSchema as Record<string, z.ZodTypeAny>,
    (rawArgs ?? {}) as Record<string, unknown>,
  );
  const args = higiene.limpos;
  // B-7/F2: run real só quando o token traz `agent_run:<uuid>`; o fallback
  // para o id do token não é run e não deve virar run_id da aprovação.
  const runScope = auth.scopes.find((s) => s.startsWith("agent_run:"));
  const runIdDaAuth =
    runScope &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
      runScope.slice("agent_run:".length),
    )
      ? runScope.slice("agent_run:".length)
      : null;
  const ctx: McpContext = {
    organizationId: auth.organizationId,
    role: auth.role,
    actor: auth.actor,
    apiTokenId: auth.apiTokenId,
    requestId,
    runId: runIdDaAuth,
    jobId: null,
    supabase,
  };

  try {
    ensureScope(auth.scopes, tool.requiresScope);
    ensureRole(auth.role, tool.requiresRole);

    const interceptacao = await interceptarToolCritica({
      admin: supabase,
      ctx,
      toolName: tool.name,
      toolArgs: args,
      papel: auth.role,
    });
    if (interceptacao.interceptado) {
      if (!interceptacao.pedido.ok) {
        await auditMcpToolCall({
          ctx,
          toolName: tool.name,
          args: redigirArgsParaAuditoria(args),
          durationMs: Date.now() - startedAt,
          success: false,
          errorMessage: "aprovacao_indisponivel",
        });
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: "Não foi possível registrar a aprovação humana; ação não executada.",
            },
          ],
        };
      }
      return {
        content: [{ type: "text", text: interceptacao.pedido.mensagem }],
        structuredContent: {
          id: interceptacao.pedido.id,
          status: interceptacao.pedido.status,
          mensagem: interceptacao.pedido.mensagem,
        },
      };
    }

    const result = await tool.handler(args as never, ctx);
    const durationMs = Date.now() - startedAt;
    await auditMcpToolCall({
      ctx,
      toolName: tool.name,
      args,
      durationMs,
      success: true,
      resultSummary: summarizeResult(result),
    });
    return {
      content: [{ type: "text", text: JSON.stringify(result) }],
      structuredContent: result as Record<string, unknown>,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : "unknown_error";
    const durationMs = Date.now() - startedAt;
    await auditMcpToolCall({
      ctx,
      toolName: tool.name,
      args,
      durationMs,
      success: false,
      errorMessage: message,
    });
    return {
      isError: true,
      content: [{ type: "text", text: message }],
    };
  }
}

export function createMcpServer(auth: McpAuthResult, requestId: string): McpServer {
  const server = new McpServer({
    name: SERVER_NAME,
    version: SERVER_VERSION,
  });

  const supabase = createAdminClient();

  for (const tool of allTools) {
    server.registerTool(
      tool.name,
      {
        description: tool.description,
        inputSchema: tool.inputSchema,
      },
      async (rawArgs) => executarToolMcp({ tool, rawArgs, auth, requestId, supabase }),
    );
  }

  return server;
}
