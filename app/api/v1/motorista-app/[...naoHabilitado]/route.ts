/**
 * Catch-all do namespace `/api/v1/motorista-app/*`: qualquer rota conhecida do
 * app fora do N1 (ou sub-rota não implementada) responde 501 nomeado, depois do
 * guard bearer. Nunca devolve dado fictício nem dado de tenant.
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { failApp } from "@/lib/motorista-app/http";
import { requireMotoristaApp } from "@/lib/motorista-app/guard";

export const dynamic = "force-dynamic";

async function naoHabilitado(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  const auth = await requireMotoristaApp(req, { requestId, rota: "n2" });
  if (!auth.ok) return auth.response;
  return failApp("n2_nao_habilitado", "Disponível em fase posterior.", 501, { requestId });
}

export const GET = naoHabilitado;
export const POST = naoHabilitado;
export const PATCH = naoHabilitado;
export const PUT = naoHabilitado;
export const DELETE = naoHabilitado;
