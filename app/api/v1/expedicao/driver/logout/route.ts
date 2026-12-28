/**
 * POST /api/v1/expedicao/driver/logout — revoga a sessão de dispositivo `ndm_`
 * do motorista (0401, ADV-DRV-05). Sessão válida → 204 no-store sem corpo/
 * token; reuso após logout, sessão expirada ou Bearer inválido → 401. A
 * revogação é idempotente e escopada à org+linha do dispositivo.
 */
import { randomUUID } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";

import { fail } from "@/lib/api/wrappers";
import { NO_STORE_CONSOLE } from "@/lib/expedicao-bff/console-sessao";
import {
  autenticarMotoristaBff,
  revogarDispositivoMotorista,
} from "@/lib/expedicao-bff/motorista";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  const auth = await autenticarMotoristaBff(req, {
    requestId,
    permitirFleetbase: false,
    caminho: req.nextUrl.pathname,
  });
  if (!auth.ok) return auth.response;
  if (auth.tipo !== "dispositivo") {
    return fail("unauthenticated", "Credencial inválida.", 401, {
      requestId,
      headers: NO_STORE_CONSOLE,
    });
  }

  const revogado = await revogarDispositivoMotorista({ dispositivo: auth.dispositivo });
  if (!revogado) {
    return fail("unauthenticated", "Credencial inválida.", 401, {
      requestId,
      headers: NO_STORE_CONSOLE,
    });
  }
  return new NextResponse(null, {
    status: 204,
    headers: { ...NO_STORE_CONSOLE, "X-Request-Id": requestId },
  });
}
