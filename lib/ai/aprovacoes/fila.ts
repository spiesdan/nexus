/**
 * Fila de aprovação por passo (B-7) — criação do pedido pendente.
 *
 * Chamado pelos dois ingressos de tool (runtime/engine via wrapMcpTool e MCP
 * externo via server) quando a capability é `critico` e o ator é de IA. Nunca
 * chama o handler: apenas garante a linha `pending` (dedup por run+tool+hash),
 * audita com args redigidos e devolve a mensagem clara ao modelo.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import { audit } from "@/lib/audit";
import type { McpContext } from "@/lib/mcp/types";
import {
  hashCanonicoDeArgs,
  JANELA_APROVACAO_MS,
  mensagemDePendencia,
  mensagemJaDecidida,
  redigirArgsParaAuditoria,
  type StatusAprovacao,
} from "./regras";

const UUID_RX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type ResultadoPedidoAprovacao =
  | {
      ok: true;
      id: string;
      mensagem: string;
      jaDecidido: boolean;
      status: StatusAprovacao;
    }
  | { ok: false; erro: string };

interface LinhaExistente {
  id: string;
  status: StatusAprovacao;
  expires_at: string;
}

export async function criarPedidoDeAprovacao(
  admin: SupabaseClient,
  input: { ctx: McpContext; toolName: string; args: Record<string, unknown> },
): Promise<ResultadoPedidoAprovacao> {
  const { ctx, toolName, args } = input;
  const orgId = ctx.organizationId;
  const argsHash = hashCanonicoDeArgs(args);

  try {
    const runId = ctx.actor.type === "ai_agent" && UUID_RX.test(ctx.actor.id) ? ctx.actor.id : null;
    const agentId =
      ctx.actor.type === "ai_agent" && ctx.actor.agent_id && UUID_RX.test(ctx.actor.agent_id)
        ? ctx.actor.agent_id
        : null;
    const conversationId =
      ctx.conversationId && UUID_RX.test(ctx.conversationId) ? ctx.conversationId : null;

    let contactId: string | null = null;
    if (conversationId) {
      const { data: conv } = await admin
        .from("conversations")
        .select("contact_id")
        .eq("id", conversationId)
        .eq("organization_id", orgId)
        .maybeSingle();
      const contato = (conv as { contact_id?: string | null } | null)?.contact_id ?? null;
      contactId = contato && UUID_RX.test(contato) ? contato : null;
    }

    const buscarExistente = async (): Promise<
      { ok: true; linha: LinhaExistente | null } | { ok: false; erro: string }
    > => {
      let consulta = admin
        .from("agent_step_approvals")
        .select("id, status, expires_at")
        .eq("organization_id", orgId)
        .eq("tool_name", toolName)
        .eq("args_hash", argsHash);
      consulta = runId ? consulta.eq("run_id", runId) : consulta.is("run_id", null);
      const { data, error } = await consulta
        .order("requested_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (error) return { ok: false, erro: error.message };
      return { ok: true, linha: (data as LinhaExistente | null) ?? null };
    };

    const existente = await buscarExistente();
    if (!existente.ok) return { ok: false, erro: existente.erro };

    const agoraMs = Date.now();
    const agoraIso = new Date(agoraMs).toISOString();
    if (existente.linha) {
      const { linha } = existente;
      if (linha.status === "pending") {
        if (new Date(linha.expires_at).getTime() > agoraMs) {
          return {
            ok: true,
            id: linha.id,
            mensagem: mensagemDePendencia(linha.id),
            jaDecidido: false,
            status: "pending",
          };
        }
        // Pendente vencido: expira (limpando args) e deixa o retry criar novo pedido.
        await admin
          .from("agent_step_approvals")
          .update({ status: "expired", decided_at: agoraIso, args: {} })
          .eq("id", linha.id)
          .eq("organization_id", orgId)
          .eq("status", "pending");
      } else if (linha.status === "approved" || linha.status === "executed") {
        return {
          ok: true,
          id: linha.id,
          mensagem: mensagemJaDecidida(linha.id, linha.status),
          jaDecidido: true,
          status: linha.status,
        };
      }
      // rejected/expired/failed: um novo pedido pode nascer (cada passo é próprio).
    }

    const expiresAt = new Date(agoraMs + JANELA_APROVACAO_MS).toISOString();
    const { data: criado, error: insertErr } = await admin
      .from("agent_step_approvals")
      .insert({
        organization_id: orgId,
        agent_id: agentId,
        run_id: runId,
        job_id: null,
        contact_id: contactId,
        conversation_id: conversationId,
        tool_name: toolName,
        args,
        args_hash: argsHash,
        status: "pending",
        expires_at: expiresAt,
      })
      .select("id")
      .single();

    if (insertErr) {
      if ((insertErr as { code?: string }).code === "23505") {
        const relido = await buscarExistente();
        if (relido.ok && relido.linha) {
          return {
            ok: true,
            id: relido.linha.id,
            mensagem: mensagemDePendencia(relido.linha.id),
            jaDecidido: relido.linha.status !== "pending",
            status: relido.linha.status,
          };
        }
      }
      return { ok: false, erro: insertErr.message };
    }
    const id = (criado as { id?: string } | null)?.id;
    if (!id) return { ok: false, erro: "insert sem id" };

    await audit({
      action: "ai.approval_requested",
      actorUserId: null,
      actorApiTokenId: ctx.apiTokenId || null,
      organizationId: orgId,
      resourceType: "agent_step_approval",
      resourceId: id,
      requestId: ctx.requestId,
      metadata: {
        status: "pending",
        expires_at: expiresAt,
        agent: {
          agent_id: agentId,
          run_id: runId,
          job_id: null,
          tool_name: toolName,
        },
        args: redigirArgsParaAuditoria(args),
      },
    });

    return {
      ok: true,
      id,
      mensagem: mensagemDePendencia(id),
      jaDecidido: false,
      status: "pending",
    };
  } catch (err) {
    return { ok: false, erro: err instanceof Error ? err.message : String(err) };
  }
}
