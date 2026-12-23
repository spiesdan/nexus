/**
 * PATCH  /api/v1/products/:id — muda o que veio, não encosta no resto.
 * DELETE /api/v1/products/:id — remove do catálogo.
 *
 * O id vai no PATH, não no corpo, e o DELETE confere que a linha existia ANTES
 * de auditar: sem isso, um DELETE barrado pela RLS devolveria sucesso e gravaria
 * auditoria de uma mutação que não aconteceu.
 */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";

import { audit } from "@/lib/audit";
import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { pendenciasParaFieldErrors, problemasDoProdutoRtc } from "@/lib/fiscal/rtc-produto";
import { COLUNAS_DO_PRODUTO, produtoPatchSchema } from "@/lib/schemas/produtos";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("admin", {
    requestId,
    resource: "catalog_products",
    allowPlatformAdmin: true,
  });
  if (!authz.ok) return authz.response;
  const { id } = await params;

  const parsed = produtoPatchSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return fail("validation_failed", "Dados inválidos.", 422, {
      requestId,
      details: parsed.error.flatten().fieldErrors as Record<string, unknown>,
    });
  }
  const { codigo: _codigoImutavel, ...alteracoes } = parsed.data;
  if (Object.keys(alteracoes).length === 0) {
    return fail("validation_failed", "Nada para alterar.", 422, { requestId });
  }

  const supabase = await createClient();

  // O PATCH pode mandar só um lado do par CST/cClassTrib. A coerência é do
  // par EFETIVO (valor salvo + o que veio), como no CHECK do banco; ler antes
  // evita trocar um 422 nomeando o campo por um 500 de constraint.
  const { data: atualRtc, error: erroAtualRtc } = await supabase
    .from("catalog_products")
    .select("id, cst_ibscbs, cclass_trib, p_red_ibs, p_red_cbs, cativsn")
    .eq("organization_id", authz.org.orgId)
    .eq("id", id)
    .maybeSingle();
  if (erroAtualRtc) {
    return fail("internal_error", "Erro ao salvar o produto.", 500, { requestId });
  }
  if (!atualRtc) return fail("not_found", "Produto não encontrado.", 404, { requestId });

  const problemasRtc = problemasDoProdutoRtc({
    ...(atualRtc as unknown as Record<string, unknown>),
    ...alteracoes,
  });
  if (problemasRtc.length > 0) {
    return fail("validation_failed", "Dados inválidos.", 422, {
      requestId,
      details: pendenciasParaFieldErrors(problemasRtc),
    });
  }

  const { data, error } = await supabase
    .from("catalog_products")
    .update(alteracoes)
    .eq("organization_id", authz.org.orgId)
    .eq("id", id)
    .select(COLUNAS_DO_PRODUTO)
    .maybeSingle();

  if (error) {
    if (error.code === "23505") {
      if ((error.message ?? "").includes("catalog_products_org_ean_key")) {
        return fail("conflict", "Já existe um produto com esse EAN.", 409, {
          requestId,
          details: { ean: ["Já existe um produto com esse EAN."] },
        });
      }
      return fail("conflict", "Já existe um produto com esse código.", 409, {
        requestId,
        details: { codigo: ["Já existe um produto com esse código."] },
      });
    }
    return fail("internal_error", "Erro ao salvar o produto.", 500, { requestId });
  }
  // `maybeSingle` devolve null quando a RLS barrou ou o id não é desta org — os
  // dois são "não existe para você", e 404 é a resposta honesta.
  if (!data) return fail("not_found", "Produto não encontrado.", 404, { requestId });

  await audit({
    organizationId: authz.org.orgId,
    actorUserId: authz.user.id,
    action: "catalog_product.updated",
    resourceType: "catalog_products",
    resourceId: id,
    requestId,
  });

  // 0256: o NCM sugerido pela busca na tabela IBPT entra pela mesma porta da
  // edição de qualquer campo, então o `updated` sozinho não distingue o que a
  // máquina escolheu do que a pessoa digitou — `ncm_origem` na linha diz o
  // quê, e este código diz o QUANDO e o QUEM.
  if (parsed.data.ncm_origem === "sugerido") {
    await audit({
      organizationId: authz.org.orgId,
      actorUserId: authz.user.id,
      action: "catalog_product.ncm_sugerido",
      resourceType: "catalog_products",
      resourceId: id,
      requestId,
    });
  }

  return ok(data, { requestId });
}

export async function DELETE(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("admin", {
    requestId,
    resource: "catalog_products",
    allowPlatformAdmin: true,
  });
  if (!authz.ok) return authz.response;
  const { id } = await params;

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("catalog_products")
    .delete()
    .eq("organization_id", authz.org.orgId)
    .eq("id", id)
    .select("id")
    .maybeSingle();

  if (error) return fail("internal_error", "Erro ao remover o produto.", 500, { requestId });
  if (!data) return fail("not_found", "Produto não encontrado.", 404, { requestId });

  await audit({
    organizationId: authz.org.orgId,
    actorUserId: authz.user.id,
    action: "catalog_product.deleted",
    resourceType: "catalog_products",
    resourceId: id,
    requestId,
  });

  return ok({ id }, { requestId });
}
