/**
 * GET /api/v1/expedicao/driver/orders — cargas do motorista no BFF P2+
 * (0401, contrato G2 driver_customer ADV-DRV-01/03/04/P01).
 *
 * Autentica só pelo Bearer do motorista (sessão de dispositivo `ndm_` hash-only
 * em `expedicao_driver_dispositivos` ou token Fleetbase repassado à zona,
 * sempre no header e nunca na resposta). Escopo e identidade vêm do token;
 * tenant/company nunca do request. Cargas de outro motorista/company não
 * aparecem (a zona aplica o escopo por driver); resposta no-store.
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { fail, ok } from "@/lib/api/wrappers";
import { NO_STORE_CONSOLE } from "@/lib/expedicao-bff/console-sessao";
import {
  autenticarMotoristaBff,
  buscarPedidosMotoristaNaZona,
} from "@/lib/expedicao-bff/motorista";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  const auth = await autenticarMotoristaBff(req, { requestId, caminho: req.nextUrl.pathname });
  if (!auth.ok) return auth.response;

  if (auth.tipo === "dispositivo") {
    return ok(
      { pedidos: [] },
      { requestId, headers: NO_STORE_CONSOLE },
    );
  }

  const resultado = await buscarPedidosMotoristaNaZona(auth.token);
  if (!resultado.ok) {
    return fail(resultado.codigo, resultado.mensagem, resultado.status, {
      requestId,
      headers: NO_STORE_CONSOLE,
    });
  }
  return ok({ pedidos: resultado.pedidos }, { requestId, headers: NO_STORE_CONSOLE });
}
