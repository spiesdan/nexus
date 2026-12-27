/**
 * GET/PUT/PATCH/DELETE /api/v1/expedicao/orders/:id — leitura e mutações de
 * pedido pelo console (G2 P2+).
 *
 * - Recurso de outra company/inexistente → 404 uniforme (mesmo corpo,
 *   mesmos cabeçalhos, mesmo tempo de resposta);
 * - PUT/PATCH: corpo estrito (allowlist `numero`/`notes`); campos de mass
 *   assignment (`company_uuid`, `organization_id`, `role`, `status`, `id`,
 *   `version`, ...) → 422, nunca aplicados;
 * - DELETE: exclusão lógica na zona; de outra company → 404 uniforme;
 * - leitura própria registra auditoria com organização, company, rota e
 *   recurso (trilha de leitura positiva da Expedição).
 */
import { randomUUID } from "node:crypto";

import type { NextRequest } from "next/server";
import { z } from "zod";

import { audit } from "@/lib/audit";
import { fail, ok } from "@/lib/api/wrappers";
import { autenticarConsole, NO_STORE } from "@/lib/expedicao-bff/console-auth";
import {
  ConflitoZonaError,
  ValidacaoZonaError,
  ZonaNegadaError,
  atualizarPedidoConsole,
  excluirPedidoConsole,
} from "@/lib/expedicao-bff/console-zona";
import {
  buscarPedidoBff,
  PedidoIndisponivelError,
  sanitizarDadosExpedicao,
} from "@/lib/expedicao-bff/pedidos";
import { lerJsonEstrito } from "@/lib/expedicao-bff/requisicao";
import { naoEncontrado } from "@/lib/expedicao-bff/sessao-bff";
import { TokenFleetbaseNaoAutorizadoError } from "@/lib/expedicao-bff/token-fleetbase";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const corpoEdicaoSchema = z
  .object({
    numero: z.string().trim().min(1).max(80).optional(),
    notes: z.string().max(500).optional(),
  })
  .strict()
  .refine((v) => v.numero !== undefined || v.notes !== undefined, {
    message: "Informe ao menos um campo editável.",
  });

function zonaIndisponivel(requestId: string): Response {
  return fail("unavailable", "Ordens da Expedição indisponíveis.", 503, {
    requestId,
    headers: NO_STORE,
  });
}

export async function GET(
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
): Promise<Response> {
  const requestId = randomUUID();
  const auth = await autenticarConsole(req, { requestId, escopo: "expedicao:read" });
  if (!auth.ok) return auth.response;
  const { sessao } = auth;
  const { id } = await ctx.params;

  try {
    const pedido = await buscarPedidoBff({ sessao, orderId: id });
    if (pedido === null) return naoEncontrado(requestId);
    const limpo = sanitizarDadosExpedicao(pedido);
    await audit({
      action: "expedicao.console_ordem_lida",
      actorUserId: sessao.userId,
      organizationId: sessao.organizationId,
      resourceType: "order",
      resourceId: id,
      requestId,
      metadata: {
        rota: req.nextUrl.pathname,
        recurso: `order:${id}`,
        company_uuid: sessao.companyUuid,
        resultado: "ok",
      },
    });
    return ok({ pedido: limpo }, { requestId, headers: NO_STORE });
  } catch (erro) {
    if (erro instanceof TokenFleetbaseNaoAutorizadoError) {
      return fail("forbidden_role", "Permissão insuficiente.", 403, {
        requestId,
        headers: NO_STORE,
      });
    }
    return zonaIndisponivel(requestId);
  }
}

async function editar(
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
  metodo: "PUT" | "PATCH",
): Promise<Response> {
  const requestId = randomUUID();
  const auth = await autenticarConsole(req, { requestId, escopo: "expedicao:write" });
  if (!auth.ok) return auth.response;
  const { sessao } = auth;

  const body = await lerJsonEstrito(req, corpoEdicaoSchema, requestId, 16 * 1024);
  if (!body.ok) return body.response;
  const { id } = await ctx.params;

  const corpoZona: Record<string, unknown> = {};
  if (body.data.numero !== undefined) corpoZona.internal_id = body.data.numero;
  if (body.data.notes !== undefined) corpoZona.notes = body.data.notes;

  try {
    const pedido = await atualizarPedidoConsole({
      sessao,
      orderId: id,
      metodo,
      corpo: corpoZona,
      requestId,
    });
    return ok({ pedido }, { requestId, headers: NO_STORE });
  } catch (erro) {
    if (erro instanceof ZonaNegadaError) return naoEncontrado(requestId);
    if (erro instanceof ValidacaoZonaError) {
      return fail("validation_failed", "Pedido recusado pela zona.", 422, {
        requestId,
        headers: NO_STORE,
      });
    }
    if (erro instanceof ConflitoZonaError) {
      return fail("state_conflict", "Conflito ao atualizar o pedido.", 409, {
        requestId,
        headers: NO_STORE,
      });
    }
    if (erro instanceof TokenFleetbaseNaoAutorizadoError) {
      return fail("forbidden_role", "Permissão insuficiente.", 403, {
        requestId,
        headers: NO_STORE,
      });
    }
    if (erro instanceof PedidoIndisponivelError) return zonaIndisponivel(requestId);
    return zonaIndisponivel(requestId);
  }
}

export async function PUT(
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
): Promise<Response> {
  return editar(req, ctx, "PUT");
}

export async function PATCH(
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
): Promise<Response> {
  return editar(req, ctx, "PATCH");
}

export async function DELETE(
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
): Promise<Response> {
  const requestId = randomUUID();
  const auth = await autenticarConsole(req, { requestId, escopo: "expedicao:write" });
  if (!auth.ok) return auth.response;
  const { sessao } = auth;
  const { id } = await ctx.params;

  try {
    await excluirPedidoConsole({ sessao, orderId: id, requestId });
    return ok({ id, status: "excluido" }, { requestId, headers: NO_STORE });
  } catch (erro) {
    if (erro instanceof ZonaNegadaError) return naoEncontrado(requestId);
    if (erro instanceof TokenFleetbaseNaoAutorizadoError) {
      return fail("forbidden_role", "Permissão insuficiente.", 403, {
        requestId,
        headers: NO_STORE,
      });
    }
    return zonaIndisponivel(requestId);
  }
}
