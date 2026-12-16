/**
 * POST /api/v1/contacts/carteira/bulk — status rápido em massa na Carteira.
 *
 * Até 50 contatos por lote (mesmo teto de `contacts/bulk-tag`). Reaproveita o
 * `patchContactHandler` por item: escopo de `organization_id` explícito, guarda
 * LGPD de anonimizado, validação do vocabulário de status e audit
 * `contact.carteira_status_changed` ficam numa regra só. Contato anonimizado,
 * ausente ou de outra organização não aborta o lote: entra no balde próprio e
 * o retorno é por item.
 */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";

import { ApiError } from "@/lib/api/types";
import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { contactCarteiraBulkSchema, validateRequest } from "@/lib/schemas";
import { createClient } from "@/lib/supabase/server";

import { patchContactHandler } from "../../_handler";

export const dynamic = "force-dynamic";

export type StatusDoItemDoLote =
  | "atualizado"
  | "ignorado_anonimizado"
  | "nao_encontrado";

export type ResultadoItemDoLote = {
  id: string;
  status: StatusDoItemDoLote;
};

export type BulkCarteiraResult = {
  atualizados: string[];
  ignorados_anonimizados: string[];
  nao_encontrados: string[];
  /** O mesmo resultado na ordem de `ids`, para a tela mostrar por linha. */
  resultados: ResultadoItemDoLote[];
};

export async function POST(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("agent", { requestId, resource: "contacts" });
  if (!authz.ok) return authz.response;
  const user = authz.user;
  const activeOrg = authz.org;

  let input;
  try {
    input = await validateRequest(contactCarteiraBulkSchema, req);
  } catch (err) {
    if (err instanceof ApiError) {
      return fail(err.code, err.message, err.status, {
        details: err.details as Record<string, unknown> | undefined,
        requestId,
      });
    }
    return fail("internal_error", "Erro interno.", 500, { requestId });
  }

  const supabase = await createClient();
  const ctx = {
    organization_id: activeOrg.orgId,
    actor: { type: "user" as const, id: user.id },
    requestId,
  };
  const resultado: BulkCarteiraResult = {
    atualizados: [],
    ignorados_anonimizados: [],
    nao_encontrados: [],
    resultados: [],
  };

  for (const id of input.ids) {
    try {
      // A organização vem do authz e o update do handler repete o filtro;
      // contato de outro tenant não é encontrado e não é tocado.
      await patchContactHandler(supabase, ctx, id, {
        carteira_status: input.carteira_status,
      });
      resultado.atualizados.push(id);
      resultado.resultados.push({ id, status: "atualizado" });
    } catch (err) {
      if (err instanceof ApiError && err.code === "lgpd_anonymization_irreversible") {
        resultado.ignorados_anonimizados.push(id);
        resultado.resultados.push({ id, status: "ignorado_anonimizado" });
        continue;
      }
      if (err instanceof ApiError && err.code === "not_found") {
        resultado.nao_encontrados.push(id);
        resultado.resultados.push({ id, status: "nao_encontrado" });
        continue;
      }
      return fail("internal_error", "Erro interno.", 500, { requestId });
    }
  }

  return ok(resultado, { requestId });
}
