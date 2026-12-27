/**
 * GET/POST /api/v1/expedicao/orders — listagem e criação de pedidos pelo
 * console (G2 P2+).
 *
 * - Sessão de console (cookie Supabase) com papel/escopo de leitura/escrita;
 *   company vem só de `expedicao_conexoes`; headers/query de tenant → 400;
 * - GET: allowlist de query (`busca`, `limit`); duplicado/valor inválido → 422;
 *   a busca acontece sobre os pedidos da própria company (nunca vaza outra);
 *   resposta uniforme para termo de outra company e termo inexistente;
 * - POST: exige `Idempotency-Key` (replay com a mesma chave devolve o mesmo
 *   pedido; corpo diferente com a mesma chave não cria outro); corpo estrito
 *   (campos de mass assignment recusados) e teto de 32 KiB; `company_uuid`/
 *   `organization_id` no corpo são ignorados (nunca viram tenant).
 */
import { randomUUID } from "node:crypto";

import type { NextRequest } from "next/server";
import { z } from "zod";

import { fail, ok } from "@/lib/api/wrappers";
import {
  autenticarConsole,
  NO_STORE,
} from "@/lib/expedicao-bff/console-auth";
import {
  ConflitoZonaError,
  ValidacaoZonaError,
  ZonaNegadaError,
  criarPedidoConsole,
  listarPedidosConsole,
} from "@/lib/expedicao-bff/console-zona";
import { PedidoIndisponivelError } from "@/lib/expedicao-bff/pedidos";
import { lerJsonEstrito } from "@/lib/expedicao-bff/requisicao";
import { TokenFleetbaseNaoAutorizadoError } from "@/lib/expedicao-bff/token-fleetbase";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const IDEM_RE = /^[A-Za-z0-9._:-]{8,200}$/;

const corpoCriacaoSchema = z
  .object({
    numero: z.string().trim().min(1).max(80),
    cliente: z.string().trim().min(1).max(120).optional(),
    waypoints: z.number().int().nonnegative().max(200).optional(),
    drivers: z.array(z.string().max(120)).max(20).optional(),
    notes: z.string().max(500).optional(),
    // Tenant no corpo é sempre ignorado: nunca vira organização/company.
    company_uuid: z.unknown().optional(),
    organization_id: z.unknown().optional(),
  })
  .strict();

function respostaZonaIndisponivel(requestId: string): Response {
  return fail("unavailable", "Ordens da Expedição indisponíveis.", 503, {
    requestId,
    headers: NO_STORE,
  });
}

export async function GET(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  const auth = await autenticarConsole(req, {
    requestId,
    escopo: "expedicao:read",
    permitirQuery: ["busca", "limit"],
  });
  if (!auth.ok) return auth.response;

  // Parâmetro repetido é ambiguidade: recusa (nunca "o último vale").
  const buscaBruta = req.nextUrl.searchParams.getAll("busca");
  const limiteBruto = req.nextUrl.searchParams.getAll("limit");
  if (buscaBruta.length > 1 || limiteBruto.length > 1) {
    return fail("validation_failed", "Parâmetro repetido.", 422, {
      requestId,
      headers: NO_STORE,
    });
  }
  const busca = (buscaBruta[0] ?? "").trim();
  if (busca.length > 120 || /[\u0000-\u001f\u007f]/.test(busca)) {
    return fail("validation_failed", "Busca inválida.", 422, {
      requestId,
      headers: NO_STORE,
    });
  }
  let limite: number | undefined;
  if (limiteBruto[0] !== undefined) {
    if (!/^[0-9]{1,3}$/.test(limiteBruto[0])) {
      return fail("validation_failed", "Limite inválido.", 422, {
        requestId,
        headers: NO_STORE,
      });
    }
    limite = Number(limiteBruto[0]);
    if (!Number.isInteger(limite) || limite < 1 || limite > 100) {
      return fail("validation_failed", "Limite inválido.", 422, {
        requestId,
        headers: NO_STORE,
      });
    }
  }

  try {
    const pedidos = await listarPedidosConsole({
      sessao: auth.sessao,
      busca: busca || undefined,
      limite,
    });
    return ok({ pedidos, total: pedidos.length }, { requestId, headers: NO_STORE });
  } catch (erro) {
    if (erro instanceof TokenFleetbaseNaoAutorizadoError || erro instanceof ZonaNegadaError) {
      return fail("forbidden_role", "Permissão insuficiente.", 403, {
        requestId,
        headers: NO_STORE,
      });
    }
    if (erro instanceof PedidoIndisponivelError) return respostaZonaIndisponivel(requestId);
    return respostaZonaIndisponivel(requestId);
  }
}

export async function POST(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  const auth = await autenticarConsole(req, { requestId, escopo: "expedicao:write" });
  if (!auth.ok) return auth.response;

  const idempotencyKey = req.headers.get("idempotency-key")?.trim() ?? "";
  if (!IDEM_RE.test(idempotencyKey)) {
    return fail("validation_failed", "Idempotency-Key obrigatório.", 422, {
      requestId,
      headers: NO_STORE,
    });
  }

  const body = await lerJsonEstrito(req, corpoCriacaoSchema, requestId, 32 * 1024);
  if (!body.ok) return body.response;

  try {
    const criado = await criarPedidoConsole({
      sessao: auth.sessao,
      numero: body.data.numero,
      cliente: body.data.cliente,
      waypoints: body.data.waypoints,
      drivers: body.data.drivers,
      notes: body.data.notes,
      idempotencyKey,
      requestId,
    });
    return ok(
      { id: criado.id, numero: criado.numero, status: "created" },
      { status: 201, requestId, headers: NO_STORE },
    );
  } catch (erro) {
    if (erro instanceof ValidacaoZonaError) {
      return fail("validation_failed", "Pedido recusado pela zona.", 422, {
        requestId,
        headers: NO_STORE,
      });
    }
    if (erro instanceof ConflitoZonaError) {
      return fail("state_conflict", "Conflito ao criar o pedido.", 409, {
        requestId,
        headers: NO_STORE,
      });
    }
    if (erro instanceof TokenFleetbaseNaoAutorizadoError || erro instanceof ZonaNegadaError) {
      return fail("forbidden_role", "Permissão insuficiente.", 403, {
        requestId,
        headers: NO_STORE,
      });
    }
    if (erro instanceof PedidoIndisponivelError) return respostaZonaIndisponivel(requestId);
    return respostaZonaIndisponivel(requestId);
  }
}
