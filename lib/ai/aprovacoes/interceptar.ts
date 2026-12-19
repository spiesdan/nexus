/**
 * Interceptação única de capability `critico` para ator de IA (B-7).
 *
 * Os DOIS ingressos de tool (wrapMcpTool do runtime/engine e server MCP
 * externo) chamam esta função ANTES do handler, depois de ensureScope/ensureRole
 * e do escopo de funil. Se não for crítico ou não for ator de IA, devolve
 * `{ interceptado: false }` e o fluxo segue direto como antes.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import type { McpContext } from "@/lib/mcp/types";
import { catalogEntry } from "@/lib/mcp/tools/catalog";
import { criarPedidoDeAprovacao, type ResultadoPedidoAprovacao } from "./fila";
import { ehAgenteDeIA } from "./regras";

export type ResultadoInterceptacao =
  | { interceptado: false }
  | { interceptado: true; pedido: ResultadoPedidoAprovacao };

export async function interceptarToolCritica(input: {
  admin: SupabaseClient;
  ctx: McpContext;
  toolName: string;
  toolArgs: Record<string, unknown>;
  papel?: string | null;
}): Promise<ResultadoInterceptacao> {
  if (catalogEntry(input.toolName)?.risco !== "critico") {
    return { interceptado: false };
  }
  if (!ehAgenteDeIA(input.ctx.actor, input.papel ?? input.ctx.role)) {
    return { interceptado: false };
  }
  try {
    const pedido = await criarPedidoDeAprovacao(input.admin, {
      ctx: input.ctx,
      toolName: input.toolName,
      args: input.toolArgs,
    });
    return { interceptado: true, pedido };
  } catch (err) {
    return {
      interceptado: true,
      pedido: { ok: false, erro: err instanceof Error ? err.message : String(err) },
    };
  }
}
