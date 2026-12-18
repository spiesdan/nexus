/**
 * GET    /api/v1/fiscal-invoice-drafts/[id] — lê um rascunho da organização.
 * PATCH  /api/v1/fiscal-invoice-drafts/[id] — salva com CAS em `version`.
 * DELETE /api/v1/fiscal-invoice-drafts/[id] — descarta (DELETE físico).
 *
 * Rascunho de NF-e de venda avulsa (0390): tabela PRÓPRIA, sem status fiscal,
 * sem emissão/SEFAZ/fila/numeração. Leitura viewer+; escrita agent+. Toda
 * query filtra `organization_id = authz.org.orgId`; id de outra org responde
 * o mesmo 404 `not_found` de id inexistente. PATCH com versão velha responde
 * 409 `state_conflict` e não sobrescreve; audit só em mutação bem-sucedida.
 */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";
import { z } from "zod";

import { audit } from "@/lib/audit";
import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { atualizarFiscalInvoiceDraftSchema } from "@/lib/schemas/fiscal-invoice-drafts";
import { createClient } from "@/lib/supabase/server";

import { COLUNAS_DO_RASCUNHO } from "../route";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

const TABELA = "fiscal_invoice_drafts";
const RECURSO = "fiscal-invoice-drafts";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function idValido(id: string): boolean {
  return UUID.test(id) && z.string().uuid().safeParse(id).success;
}

export async function GET(_req: NextRequest, { params }: Params): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("viewer", { requestId, resource: RECURSO });
  if (!authz.ok) return authz.response;

  const { id } = await params;
  if (!idValido(id)) {
    return fail("not_found", "Rascunho não encontrado.", 404, { requestId });
  }

  const supabase = await createClient();
  const { data, error } = await supabase
    .from(TABELA)
    .select(COLUNAS_DO_RASCUNHO)
    .eq("id", id)
    .eq("organization_id", authz.org.orgId)
    .maybeSingle();
  if (error) {
    return fail("internal_error", "Erro ao ler o rascunho.", 500, { requestId });
  }
  if (!data) {
    return fail("not_found", "Rascunho não encontrado.", 404, { requestId });
  }

  return ok(data, { requestId });
}

export async function PATCH(req: NextRequest, { params }: Params): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("agent", { requestId, resource: RECURSO });
  if (!authz.ok) return authz.response;

  const parsed = atualizarFiscalInvoiceDraftSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return fail("validation_failed", "Dados do rascunho inválidos.", 422, {
      requestId,
      details: parsed.error.flatten().fieldErrors as Record<string, unknown>,
    });
  }

  const { id } = await params;
  if (!idValido(id)) {
    return fail("not_found", "Rascunho não encontrado.", 404, { requestId });
  }

  const supabase = await createClient();
  const { data: atualizado, error } = await supabase
    .from(TABELA)
    .update({
      payload: parsed.data.payload,
      version: parsed.data.version + 1,
      updated_at: new Date().toISOString(),
      updated_by: authz.user.id,
    })
    .eq("id", id)
    .eq("organization_id", authz.org.orgId)
    .eq("version", parsed.data.version)
    .select(COLUNAS_DO_RASCUNHO)
    .maybeSingle();
  if (error) {
    return fail("internal_error", "Erro ao atualizar o rascunho.", 500, { requestId });
  }
  // CAS: 0 linhas atualizadas. Se a linha existe na org, alguém salvou antes
  // (ou a versão informada está velha) -> 409 sem sobrescrever; se não existe
  // na org (id inexistente ou de outro tenant) -> 404 uniforme, não 409.
  if (!atualizado) {
    const { data: existente, error: erroLeitura } = await supabase
      .from(TABELA)
      .select("id, version")
      .eq("id", id)
      .eq("organization_id", authz.org.orgId)
      .maybeSingle();
    if (erroLeitura) {
      return fail("internal_error", "Erro ao consultar o rascunho.", 500, { requestId });
    }
    if (!existente) {
      return fail("not_found", "Rascunho não encontrado.", 404, { requestId });
    }
    return fail("state_conflict", "O rascunho foi alterado por outra pessoa. Recarregue e tente de novo.", 409, {
      requestId,
      details: { versao_atual: (existente as unknown as { version: number }).version },
    });
  }

  await audit({
    organizationId: authz.org.orgId,
    actorUserId: authz.user.id,
    action: "fiscal_invoice_draft.updated",
    resourceType: TABELA,
    resourceId: id,
    requestId,
    metadata: {
      versao_antes: parsed.data.version,
      versao_depois: parsed.data.version + 1,
      grupos: Object.keys(parsed.data.payload),
    },
  });

  return ok(atualizado, { requestId });
}

export async function DELETE(_req: NextRequest, { params }: Params): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("agent", { requestId, resource: RECURSO });
  if (!authz.ok) return authz.response;

  const { id } = await params;
  if (!idValido(id)) {
    return fail("not_found", "Rascunho não encontrado.", 404, { requestId });
  }

  const supabase = await createClient();
  const { data, error } = await supabase
    .from(TABELA)
    .delete()
    .eq("id", id)
    .eq("organization_id", authz.org.orgId)
    .select("id, version")
    .maybeSingle();
  if (error) {
    return fail("internal_error", "Erro ao descartar o rascunho.", 500, { requestId });
  }
  if (!data) {
    return fail("not_found", "Rascunho não encontrado.", 404, { requestId });
  }

  await audit({
    organizationId: authz.org.orgId,
    actorUserId: authz.user.id,
    action: "fiscal_invoice_draft.discarded",
    resourceType: TABELA,
    resourceId: id,
    requestId,
    metadata: { versao: (data as unknown as { version: number }).version },
  });

  return ok({ id }, { requestId });
}
