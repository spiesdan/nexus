/**
 * GET /api/v1/motorista-app/orders — pedidos das cargas do motorista do token.
 *
 * Sem listagem org-wide e sem filtros de oferta (`nearby`/`adhoc`/`unassigned`/
 * `dispatched` → 501). `driver`/`organization` de query são ignorados: a
 * identidade vem do guard.
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { idsDeCargasDoMotorista, resolverEscopoCarga } from "@/lib/motorista-app/expedicao";
import { failApp, okApp } from "@/lib/motorista-app/http";
import { requireMotoristaApp } from "@/lib/motorista-app/guard";
import { projetarPedidos, type LinhaShipmentOrder } from "@/lib/motorista-app/pedidos";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

function inteiroPositivo(valor: string | null, padrao: number, max: number): number {
  const n = Number.parseInt(valor ?? "", 10);
  if (!Number.isFinite(n) || n < 1) return padrao;
  return Math.min(n, max);
}

export async function GET(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  const auth = await requireMotoristaApp(req, { requestId, rota: "orders" });
  if (!auth.ok) return auth.response;

  const q = req.nextUrl.searchParams;
  if (q.has("nearby") || q.has("adhoc") || q.has("unassigned") || q.has("dispatched")) {
    return failApp("n2_nao_habilitado", "Disponível em fase posterior.", 501, { requestId });
  }

  const pagina = inteiroPositivo(q.get("pagina"), 1, 100000);
  const limite = inteiroPositivo(q.get("limite"), 50, 200);
  const apenasAtivos = q.get("active") === "true" || q.get("active") === "1";
  const admin = createAdminClient();
  const shipmentIds = await idsDeCargasDoMotorista(admin, auth.ctx.organizationId, auth.ctx.driverId);
  if (shipmentIds.length === 0) {
    return okApp([], {
      requestId,
      meta: { total: 0, pagina, limite, tem_mais: false },
    });
  }

  // Só os shipment_orders permitidos ao motorista dentro de cada carga; numa
  // carga multi-motorista, o pedido do outro driver não aparece nem conta.
  const idsPermitidos = new Set<string>();
  for (const shipmentId of shipmentIds) {
    const escopo = await resolverEscopoCarga(admin, auth.ctx.organizationId, auth.ctx.driverId, shipmentId);
    if (escopo) for (const id of escopo.pedidosPermitidos) idsPermitidos.add(id);
  }
  if (idsPermitidos.size === 0) {
    return okApp([], {
      requestId,
      meta: { total: 0, pagina, limite, tem_mais: false },
    });
  }

  const { data, error } = await admin
    .from("shipment_orders")
    .select("id, shipment_id, order_id, status, sequencia, destination_id, created_at")
    .eq("organization_id", auth.ctx.organizationId)
    .in("id", [...idsPermitidos])
    .order("created_at", { ascending: false });
  if (error) {
    return failApp("internal_error", "Erro ao listar pedidos.", 500, { requestId });
  }

  let linhas = (data ?? []) as unknown as Array<LinhaShipmentOrder & { created_at: string }>;
  if (apenasAtivos) {
    linhas = linhas.filter((l) => l.status !== "entregue" && l.status !== "devolvido");
  }
  const total = linhas.length;
  const inicio = (pagina - 1) * limite;
  const fatia = linhas.slice(inicio, inicio + limite);
  const projecao = await projetarPedidos(admin, auth.ctx.organizationId, fatia);

  return okApp(projecao, {
    requestId,
    meta: {
      total,
      pagina,
      limite,
      tem_mais: inicio + fatia.length < total,
    },
  });
}
