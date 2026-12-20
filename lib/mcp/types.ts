/**
 * Tipos compartilhados do MCP server interno (Spec 11).
 *
 * Cada tool MCP é uma `McpToolDefinition` que declara name + description +
 * inputSchema (Zod) + handler. Handlers recebem `McpContext` resolvido pelo
 * server core (org, role, actor, supabase admin client).
 */
import type { z } from "zod";
import type { SupabaseClient } from "@supabase/supabase-js";

import type { Actor } from "@/lib/api/handlers/types";
import type { Role } from "@/lib/auth/types";

export interface McpContext {
  organizationId: string;
  role: Role;
  actor: Actor;
  apiTokenId: string;
  requestId: string;
  /** Service-role admin client. Tools devem filtrar `organization_id` em toda query. */
  supabase: SupabaseClient;
  /**
   * Conversa vinculada a este turno/run, quando o chamador a conhece (foto e
   * envios a ela). Vem DO RUNTIME (row do job/run), nunca do payload do modelo
   * — passar destino pelo payload permitiria ao modelo mirar outra conversa.
   * Ausente = a tool que precisa de destino recusa em vez de adivinhar.
   */
  conversationId?: string | null;
  /**
   * Identificadores REAIS do passo, quando o ingresso conhece (B-7/F2). O
   * engine informa `jobId` (`job_queue.id`) e não tem run id; o runtime
   * informa `runId` (`ai_agent_runs.id`) e não tem job id. Nunca reutilizar
   * `actor.id` do engine (é o `ai_agents.id`, não o run).
   */
  runId?: string | null;
  jobId?: string | null;
}

export type McpToolCategory = "read" | "write" | "handoff";

export interface McpToolDefinition<TInput extends z.ZodRawShape = z.ZodRawShape> {
  name: string;
  description: string;
  inputSchema: TInput;
  category: McpToolCategory;
  /** Role mínima para invocar. Read default agent; Write default manager. */
  requiresRole: Role;
  /**
   * Scope obrigatório no `api_tokens.scopes` (ex: `mcp:read`, `mcp:write`).
   * Ausência → -32002 forbidden.
   */
  requiresScope: "mcp:read" | "mcp:write";
  handler: (
    input: z.infer<z.ZodObject<TInput>>,
    ctx: McpContext,
  ) => Promise<unknown>;
}
