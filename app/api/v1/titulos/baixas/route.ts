/**
 * POST   /api/v1/titulos/baixas — registra o recebimento da parcela (manager+).
 * DELETE /api/v1/titulos/baixas?order_id=&parcela_n= — estorna (manager+).
 *
 * Uma parcela, uma baixa (unique da 0227): idempotente por construção.
 */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";
import { z } from "zod";

import { audit } from "@/lib/audit";
import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { calcularParcelas } from "@/lib/schemas/pedidos";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

const baixaSchema = z.object({
  order_id: z.string().uuid(),
  parcela_n: z.number().int().min(1).max(720),
  // Obrigatório e validado contra a parcela do pedido: sem default e sem
  // `?? 0`, porque gravar 0 em silêncio é dar baixa de graça.
  valor_cents: z.number().int().min(0).max(1_000_000_000_00),
  observacao: z.string().trim().max(500).optional(),
});

export async function POST(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("manager", { requestId, resource: "commercial_titulo_baixas" });
  if (!authz.ok) return authz.response;

  const parsed = baixaSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return fail("validation_failed", "Dados inválidos.", 422, {
      requestId,
      details: parsed.error.flatten().fieldErrors as Record<string, unknown>,
    });
  }

  const supabase = await createClient();
  const { data: pedido, error: erroPedido } = await supabase
    .from("commercial_orders")
    .select("id, total_cents, condicao_pagamento")
    .eq("id", parsed.data.order_id)
    .eq("organization_id", authz.org.orgId)
    .maybeSingle();
  if (erroPedido) return fail("internal_error", "Erro ao ler o pedido.", 500, { requestId });
  if (!pedido) return fail("not_found", "Pedido não encontrado.", 404, { requestId });

  // Esperado = a MESMA parcela que o GET de títulos mostra, calculada pela
  // mesma função (`calcularParcelas`). À vista (sem parcelas) só existe a
  // parcela 1, no valor total; parcelado exige a parcela n existente.
  const dadosPedido = pedido as {
    id: string;
    total_cents: number;
    condicao_pagamento: string | null;
  };
  const parcelas = calcularParcelas(dadosPedido.total_cents, dadosPedido.condicao_pagamento);
  let esperado: number | null;
  if (parcelas.length === 0) {
    esperado = parsed.data.parcela_n === 1 ? dadosPedido.total_cents : null;
  } else {
    esperado = parcelas.find((p) => p.n === parsed.data.parcela_n)?.valor_cents ?? null;
  }
  if (esperado === null) {
    return fail("validation_failed", "Parcela inexistente para este pedido.", 422, { requestId });
  }
  if (parsed.data.valor_cents !== esperado) {
    return fail(
      "validation_failed",
      "Valor da baixa diverge do valor da parcela.",
      422,
      { requestId },
    );
  }

  const { data, error } = await supabase
    .from("commercial_titulo_baixas")
    .upsert(
      {
        organization_id: authz.org.orgId,
        order_id: parsed.data.order_id,
        parcela_n: parsed.data.parcela_n,
        valor_cents: parsed.data.valor_cents,
        baixado_por: authz.user.id,
        observacao: parsed.data.observacao ?? null,
      },
      { onConflict: "organization_id,order_id,parcela_n" },
    )
    .select("id, order_id, parcela_n, valor_cents, baixado_em")
    .single();
  if (error || !data) return fail("internal_error", "Erro ao dar baixa.", 500, { requestId });

  await audit({
    organizationId: authz.org.orgId,
    actorUserId: authz.user.id,
    action: "commercial_titulo.baixado",
    resourceType: "commercial_titulo_baixas",
    resourceId: (data as { id: string }).id,
    requestId,
  });

  return ok(data, { requestId });
}

export async function DELETE(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("manager", { requestId, resource: "commercial_titulo_baixas" });
  if (!authz.ok) return authz.response;

  const orderId = req.nextUrl.searchParams.get("order_id")?.trim() ?? "";
  const parcelaN = Number(req.nextUrl.searchParams.get("parcela_n") ?? "");
  if (!orderId || !Number.isInteger(parcelaN) || parcelaN < 1) {
    return fail("validation_failed", "Passe ?order_id=&parcela_n=.", 422, { requestId });
  }

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("commercial_titulo_baixas")
    .delete()
    .eq("organization_id", authz.org.orgId)
    .eq("order_id", orderId)
    .eq("parcela_n", parcelaN)
    .select("id");
  if (error) return fail("internal_error", "Erro ao estornar a baixa.", 500, { requestId });
  if (!data || (data as unknown[]).length === 0) {
    return fail("not_found", "Baixa não encontrada.", 404, { requestId });
  }

  await audit({
    organizationId: authz.org.orgId,
    actorUserId: authz.user.id,
    action: "commercial_titulo.estornado",
    resourceType: "commercial_titulo_baixas",
    resourceId: null,
    requestId,
    metadata: { actor_type: "user", order_id: orderId, parcela_n: parcelaN },
  });

  return ok({ order_id: orderId, parcela_n: parcelaN }, { requestId });
}
