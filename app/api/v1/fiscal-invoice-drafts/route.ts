/**
 * GET  /api/v1/fiscal-invoice-drafts — lista os rascunhos da organização.
 * POST /api/v1/fiscal-invoice-drafts — cria um rascunho (version 1).
 *
 * Rascunho de NF-e de venda avulsa (0390) em tabela PRÓPRIA: não é nota
 * fiscal, não chama emissão/SEFAZ, não insere em `invoices`/`fiscal_jobs` e
 * não reserva numeração/série. Leitura viewer+; criação agent+; o org vem só
 * de `authz.org.orgId`, nunca do corpo.
 */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";

import { audit } from "@/lib/audit";
import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { criarFiscalInvoiceDraftSchema } from "@/lib/schemas/fiscal-invoice-drafts";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

const TABELA = "fiscal_invoice_drafts";
const RECURSO = "fiscal-invoice-drafts";
export const COLUNAS_DO_RASCUNHO =
  "id, payload, version, created_by, updated_by, created_at, updated_at";

export async function GET(_req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("viewer", { requestId, resource: RECURSO });
  if (!authz.ok) return authz.response;

  const supabase = await createClient();
  const { data, error } = await supabase
    .from(TABELA)
    .select(COLUNAS_DO_RASCUNHO)
    .eq("organization_id", authz.org.orgId)
    .order("updated_at", { ascending: false })
    .limit(100);
  if (error) {
    return fail("internal_error", "Erro ao listar os rascunhos.", 500, { requestId });
  }

  return ok(data ?? [], { requestId });
}

export async function POST(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("agent", { requestId, resource: RECURSO });
  if (!authz.ok) return authz.response;

  const parsed = criarFiscalInvoiceDraftSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return fail("validation_failed", "Payload do rascunho inválido.", 422, {
      requestId,
      details: parsed.error.flatten().fieldErrors as Record<string, unknown>,
    });
  }

  const supabase = await createClient();
  const { data, error } = await supabase
    .from(TABELA)
    .insert({
      organization_id: authz.org.orgId,
      payload: parsed.data.payload,
      created_by: authz.user.id,
      updated_by: authz.user.id,
      version: 1,
    })
    .select(COLUNAS_DO_RASCUNHO)
    .single();
  if (error || !data) {
    return fail("internal_error", "Erro ao salvar o rascunho.", 500, { requestId });
  }

  const rascunho = data as unknown as { id: string };
  await audit({
    organizationId: authz.org.orgId,
    actorUserId: authz.user.id,
    action: "fiscal_invoice_draft.created",
    resourceType: TABELA,
    resourceId: rascunho.id,
    requestId,
    metadata: {
      versao: 1,
      grupos: Object.keys(parsed.data.payload),
    },
  });

  return ok(data, { requestId, status: 201 });
}
