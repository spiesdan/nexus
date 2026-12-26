/** GET /api/v1/motorista-app/drivers/:driverId/manifests — “minhas cargas”. */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { listarManifestos } from "@/lib/motorista-app/expedicao";
import { failApp, okApp } from "@/lib/motorista-app/http";
import { requireMotoristaApp } from "@/lib/motorista-app/guard";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

function inteiroPositivo(valor: string | null, padrao: number, max: number): number {
  const n = Number.parseInt(valor ?? "", 10);
  if (!Number.isFinite(n) || n < 1) return padrao;
  return Math.min(n, max);
}

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ driverId: string }> },
): Promise<Response> {
  const requestId = randomUUID();
  const auth = await requireMotoristaApp(req, { requestId, rota: "drivers/manifests" });
  if (!auth.ok) return auth.response;

  const { driverId } = await params;
  if (driverId !== auth.ctx.driverId) {
    return failApp("not_found", "Carga não encontrada.", 404, { requestId });
  }

  const pagina = inteiroPositivo(req.nextUrl.searchParams.get("pagina"), 1, 100000);
  const limite = inteiroPositivo(req.nextUrl.searchParams.get("limite"), 30, 50);
  const admin = createAdminClient();
  const orgId = auth.ctx.organizationId;
  const resultado = await listarManifestos(admin, { ...auth.ctx, organizationId: orgId }, { pagina, limite });

  return okApp(resultado.itens, {
    requestId,
    meta: {
      total: resultado.total,
      pagina: resultado.pagina,
      limite: resultado.limite,
      tem_mais: resultado.tem_mais,
    },
  });
}
