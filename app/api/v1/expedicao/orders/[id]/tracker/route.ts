/**
 * GET /api/v1/expedicao/orders/:id/tracker — acompanhamento do pedido pelo
 * cliente/motorista (token Bearer Fleetbase) ou pelo console (cookie).
 *
 * - Token Bearer de cliente/motorista: encaminhado à zona sem nunca virar
 *   sessão de outra company; a zona decide posse/escopo. Resposta sanitizada,
 *   com `numero` no topo (a UI e o contrato leem o número do pedido);
 * - Token de cliente (PAT Sanctum de Contact customer): `GET /v1/orders/:id`
 *   do upstream só libera driver/Administrator (GatePersonalAccessToken) e
 *   responde 403; nesse caso o handler chama a rota escopada da zona
 *   `GET /v1/expedicao/orders/:id/tracker` (zona v0.1.7+), que valida o PAT,
 *   resolve o Contact customer e só devolve o próprio pedido (200 sanitizado
 *   com `numero`; outro/inexistente → 404 uniforme; expirado/revogado/forjado
 *   → 401/404). Driver/Administrator seguem pelo `/v1/orders/:id`;
 * - Token de outra company, forjado, expirado ou revogado: 401/404 uniforme
 *   (mesmo corpo para pedido alheio e inexistente — não enumera);
 * - Console (cookie): mesma leitura autenticada da rota de pedido;
 * - Sem credencial: 401. Nunca devolve token nem dado de outra company.
 */
import { randomUUID } from "node:crypto";

import type { NextRequest } from "next/server";

import { fail, ok } from "@/lib/api/wrappers";
import { autenticarConsole, NO_STORE } from "@/lib/expedicao-bff/console-auth";
import {
  ClienteZonaIndisponivelError,
  ClienteZonaRespostaInvalidaError,
  criarClienteZona,
} from "@/lib/expedicao-bff/cliente-zona";
import { OrigemInvalidaError } from "@/lib/expedicao-bff/origem";
import {
  buscarPedidoBff,
  sanitizarDadosExpedicao,
} from "@/lib/expedicao-bff/pedidos";
import { naoEncontrado } from "@/lib/expedicao-bff/sessao-bff";
import { TokenFleetbaseNaoAutorizadoError } from "@/lib/expedicao-bff/token-fleetbase";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

function origemZonaPadrao(): string {
  return (process.env.EXPEDICAO_ZONA_ORIGEM_PADRAO ?? "").trim();
}

/**
 * Rota da zona escopada ao token de cliente (Contrato TL/Backend, zona
 * v0.1.7+): usada só quando o upstream `GET /v1/orders/:id` recusa o Bearer
 * com 403 (token de cliente). Se o Backend publicar a rota em outro caminho,
 * este é o único ponto a ajustar.
 */
export function caminhoTrackerClienteZona(id: string): string {
  return `/v1/expedicao/orders/${encodeURIComponent(id)}/tracker`;
}

function comNumeroNoTopo(valor: unknown): unknown {
  const limpo = sanitizarDadosExpedicao(valor);
  if (!limpo || typeof limpo !== "object" || Array.isArray(limpo)) return limpo;
  const obj = limpo as Record<string, unknown>;
  if (typeof obj.numero === "string" && obj.numero.length > 0) return obj;
  const candidato = obj.internal_id ?? obj.internalId;
  if (typeof candidato === "string" && candidato.length > 0) return { ...obj, numero: candidato };
  const meta = obj.meta;
  if (meta && typeof meta === "object") {
    const n = (meta as Record<string, unknown>).numero;
    if (typeof n === "string" && n.length > 0) return { ...obj, numero: n };
  }
  return obj;
}

export async function GET(
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
): Promise<Response> {
  const requestId = randomUUID();
  const { id } = await ctx.params;
  const authorization = req.headers.get("authorization")?.trim() ?? "";

  if (authorization.length > 0) {
    const origem = origemZonaPadrao();
    if (!origem) {
      return fail("unavailable", "Rastreamento indisponível.", 503, {
        requestId,
        headers: NO_STORE,
      });
    }
    try {
      // `criarClienteZona` revalida a origem a cada chamada (anti-SSRF).
      const cliente = await criarClienteZona({ origem });
      const resp = await cliente.requisitar({
        method: "GET",
        caminho: `/v1/orders/${encodeURIComponent(id)}`,
        headers: { authorization },
      });
      if (resp.status === 200) {
        return ok({ pedido: comNumeroNoTopo(resp.json) }, { requestId, headers: NO_STORE });
      }
      if (resp.status === 401) {
        return fail("unauthenticated", "Sessão inválida.", 401, {
          requestId,
          headers: NO_STORE,
        });
      }
      // Token de cliente: `/v1/orders/:id` do upstream responde 403 (só
      // driver/Administrator têm alcance). Chama a leitura escopada da zona,
      // que resolve o Contact customer e só devolve o próprio pedido.
      const respTracker =
        resp.status === 403
          ? await cliente.requisitar({
              method: "GET",
              caminho: caminhoTrackerClienteZona(id),
              headers: { authorization },
            })
          : resp;
      if (respTracker.status === 401) {
        return fail("unauthenticated", "Sessão inválida.", 401, {
          requestId,
          headers: NO_STORE,
        });
      }
      if (respTracker.status === 403 || respTracker.status === 404) return naoEncontrado(requestId);
      if (respTracker.status !== 200) {
        return fail("unavailable", "Rastreamento indisponível.", 503, {
          requestId,
          headers: NO_STORE,
        });
      }
      return ok({ pedido: comNumeroNoTopo(respTracker.json) }, { requestId, headers: NO_STORE });
    } catch (erro) {
      if (
        erro instanceof OrigemInvalidaError ||
        erro instanceof ClienteZonaIndisponivelError ||
        erro instanceof ClienteZonaRespostaInvalidaError
      ) {
        return fail("unavailable", "Rastreamento indisponível.", 503, {
          requestId,
          headers: NO_STORE,
        });
      }
      return fail("unavailable", "Rastreamento indisponível.", 503, {
        requestId,
        headers: NO_STORE,
      });
    }
  }

  // Sem Bearer: tenta sessão de console (cookie). Sem cookie → 401.
  const auth = await autenticarConsole(req, { requestId, escopo: "expedicao:read" });
  if (!auth.ok) return auth.response;
  try {
    const pedido = await buscarPedidoBff({ sessao: auth.sessao, orderId: id });
    if (pedido === null) return naoEncontrado(requestId);
    return ok({ pedido: comNumeroNoTopo(pedido) }, { requestId, headers: NO_STORE });
  } catch (erro) {
    if (erro instanceof TokenFleetbaseNaoAutorizadoError) {
      return fail("forbidden_role", "Permissão insuficiente.", 403, {
        requestId,
        headers: NO_STORE,
      });
    }
    return fail("unavailable", "Rastreamento indisponível.", 503, {
      requestId,
      headers: NO_STORE,
    });
  }
}
