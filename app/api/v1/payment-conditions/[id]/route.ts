/**
 * GET    /api/v1/payment-conditions/[id] — uma condição da organização.
 * PATCH  /api/v1/payment-conditions/[id] — edita/ativa/desativa.
 * DELETE /api/v1/payment-conditions/[id] — apaga só quando ninguém usa.
 *
 * DELETE não é a forma de "tirar do seletor": desativar é (o pedido antigo
 * mantém o vínculo). Apagar uma condição em uso desvincularia pedidos já
 * feitos em silêncio, então a rota recusa e manda desativar.
 */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";

import { audit } from "@/lib/audit";
import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import {
  COLUNAS_DA_CONDICAO,
  condicaoPagamentoPatchSchema,
} from "@/lib/schemas/condicoes-pagamento";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function GET(_req: NextRequest, { params }: Params): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("viewer", { requestId, resource: "payment_conditions" });
  if (!authz.ok) return authz.response;

  const { id } = await params;
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("payment_conditions")
    .select(COLUNAS_DA_CONDICAO)
    .eq("id", id)
    .eq("organization_id", authz.org.orgId)
    .maybeSingle();

  if (error) {
    return fail("internal_error", "Erro ao ler a condição de pagamento.", 500, { requestId });
  }
  if (!data) return fail("not_found", "Condição de pagamento não encontrada.", 404, { requestId });
  return ok(data, { requestId });
}

export async function PATCH(req: NextRequest, { params }: Params): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("manager", { requestId, resource: "payment_conditions" });
  if (!authz.ok) return authz.response;

  const parsed = condicaoPagamentoPatchSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return fail("validation_failed", "Dados inválidos.", 422, {
      requestId,
      details: parsed.error.flatten().fieldErrors as Record<string, unknown>,
    });
  }
  if (Object.keys(parsed.data).length === 0) {
    return fail("validation_failed", "Nada para atualizar.", 422, { requestId });
  }

  const { id } = await params;
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("payment_conditions")
    .update(parsed.data)
    .eq("id", id)
    .eq("organization_id", authz.org.orgId)
    .select(COLUNAS_DA_CONDICAO)
    .maybeSingle();

  if (error) {
    if (error.code === "23505") {
      return fail("conflict", "Já existe uma condição com esse nome.", 409, { requestId });
    }
    return fail("internal_error", "Erro ao salvar a condição de pagamento.", 500, { requestId });
  }
  if (!data) return fail("not_found", "Condição de pagamento não encontrada.", 404, { requestId });

  await audit({
    organizationId: authz.org.orgId,
    actorUserId: authz.user.id,
    action: "payment_condition.updated",
    resourceType: "payment_conditions",
    resourceId: id,
    requestId,
  });

  return ok(data, { requestId });
}

export async function DELETE(_req: NextRequest, { params }: Params): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("manager", { requestId, resource: "payment_conditions" });
  if (!authz.ok) return authz.response;

  const { id } = await params;
  const supabase = await createClient();

  const { count } = await supabase
    .from("commercial_orders")
    .select("id", { count: "exact", head: true })
    .eq("organization_id", authz.org.orgId)
    .eq("condicao_id", id);

  if ((count ?? 0) > 0) {
    return fail(
      "conflict",
      `Condição em uso por ${count} pedido(s) — desative em vez de excluir.`,
      409,
      { requestId },
    );
  }

  const { data, error } = await supabase
    .from("payment_conditions")
    .delete()
    .eq("id", id)
    .eq("organization_id", authz.org.orgId)
    .select("id")
    .maybeSingle();

  if (error) {
    return fail("internal_error", "Erro ao excluir a condição de pagamento.", 500, { requestId });
  }
  if (!data) return fail("not_found", "Condição de pagamento não encontrada.", 404, { requestId });

  await audit({
    organizationId: authz.org.orgId,
    actorUserId: authz.user.id,
    action: "payment_condition.deleted",
    resourceType: "payment_conditions",
    resourceId: id,
    requestId,
  });

  return ok({ id }, { requestId });
}
