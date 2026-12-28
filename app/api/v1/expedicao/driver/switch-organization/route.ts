/**
 * POST /api/v1/expedicao/driver/switch-organization — troca de organização
 * pelo motorista é SEMPRE negada (0401, ADV-DRV-02): a company da sessão vem
 * do token e nunca de parâmetro/body; a resposta 403 é uniforme e não contém
 * marcador de outra company. Credencial inválida → 401.
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { fail } from "@/lib/api/wrappers";
import { NO_STORE_CONSOLE } from "@/lib/expedicao-bff/console-sessao";
import {
  autenticarMotoristaBff,
  tokenFleetbaseValidoNaZona,
} from "@/lib/expedicao-bff/motorista";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  const auth = await autenticarMotoristaBff(req, { requestId, caminho: req.nextUrl.pathname });
  if (!auth.ok) return auth.response;

  if (auth.tipo === "fleetbase") {
    const valido = await tokenFleetbaseValidoNaZona(auth.token);
    if (valido === null) {
      return fail("unavailable", "Ordens do motorista indisponíveis.", 503, {
        requestId,
        headers: NO_STORE_CONSOLE,
      });
    }
    if (!valido) {
      return fail("unauthenticated", "Credencial inválida.", 401, {
        requestId,
        headers: NO_STORE_CONSOLE,
      });
    }
  }

  return fail("forbidden_role", "Troca de organização não permitida.", 403, {
    requestId,
    headers: NO_STORE_CONSOLE,
  });
}
