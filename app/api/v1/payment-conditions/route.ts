/**
 * GET  /api/v1/payment-conditions — condições de pagamento da organização.
 * POST /api/v1/payment-conditions — cria uma condição.
 *
 * Leitura para quem pode ver pedido (`viewer`); escrita exige `manager`, a
 * mesma régua de `price_tables` (issue #1032). A RLS é a segunda camada: toda
 * query filtra `organization_id` resolvido da sessão, nunca do body.
 */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";

import { audit } from "@/lib/audit";
import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import {
  COLUNAS_DA_CONDICAO,
  condicaoPagamentoCreateSchema,
} from "@/lib/schemas/condicoes-pagamento";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("viewer", { requestId, resource: "payment_conditions" });
  if (!authz.ok) return authz.response;

  // `?ativo=1` é o seletor de pedido novo: condição desativada não aparece.
  // Sem o parâmetro, a tela de configuração lista todas (inclusive inativas).
  const ativo = req.nextUrl.searchParams.get("ativo");

  const supabase = await createClient();
  let q = supabase
    .from("payment_conditions")
    .select(COLUNAS_DA_CONDICAO)
    .eq("organization_id", authz.org.orgId);

  if (ativo === "1") q = q.eq("ativo", true);
  else if (ativo === "0") q = q.eq("ativo", false);

  const { data, error } = await q
    .order("ordem", { ascending: true, nullsFirst: false })
    .order("nome")
    .order("id")
    .limit(200);

  if (error) {
    return fail("internal_error", "Erro ao listar as condições de pagamento.", 500, { requestId });
  }
  return ok(data ?? [], { requestId });
}

export async function POST(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("manager", { requestId, resource: "payment_conditions" });
  if (!authz.ok) return authz.response;

  const parsed = condicaoPagamentoCreateSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return fail("validation_failed", "Dados inválidos.", 422, {
      requestId,
      details: parsed.error.flatten().fieldErrors as Record<string, unknown>,
    });
  }

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("payment_conditions")
    .insert({
      ...parsed.data,
      instrumento: parsed.data.instrumento ?? null,
      ordem: parsed.data.ordem ?? null,
      organization_id: authz.org.orgId,
      created_by: authz.user.id,
    })
    .select(COLUNAS_DA_CONDICAO)
    .single();

  if (error) {
    if (error.code === "23505") {
      return fail("conflict", "Já existe uma condição com esse nome.", 409, { requestId });
    }
    return fail("internal_error", "Erro ao salvar a condição de pagamento.", 500, { requestId });
  }

  await audit({
    organizationId: authz.org.orgId,
    actorUserId: authz.user.id,
    action: "payment_condition.created",
    resourceType: "payment_conditions",
    resourceId: (data as unknown as { id: string }).id,
    requestId,
  });

  return ok(data, { requestId, status: 201 });
}
