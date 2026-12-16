/**
 * POST /api/v1/atividades/bulk — registra a mesma tentativa para até 50
 * contatos (Carteira de Clientes).
 *
 * Reaproveita os campos e as regras de `POST /api/v1/atividades` (tipo,
 * resultado, observacao, ocorrida_em e user_id da sessão). A posse é
 * conferida numa consulta só, filtrando `organization_id` explicitamente:
 * contato anonimizado, ausente ou de outra organização não aborta o lote e
 * entra no balde próprio (retorno por item). Cada tentativa criada recebe a
 * auditoria `commercial_activity.created`, igual à rota single.
 */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";

import { audit } from "@/lib/audit";
import { ApiError } from "@/lib/api/types";
import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { validateRequest } from "@/lib/schemas";
import { atividadeBulkSchema } from "@/lib/schemas/tarefas";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export type StatusDoItemDoLoteDeAtividade =
  | "criado"
  | "ignorado_anonimizado"
  | "nao_encontrado"
  | "erro";

export type ResultadoItemDoLoteDeAtividade = {
  id: string;
  status: StatusDoItemDoLoteDeAtividade;
  /** Presente só quando `status` é "criado". */
  atividade_id?: string;
};

export type BulkAtividadesResult = {
  criados: string[];
  ignorados_anonimizados: string[];
  nao_encontrados: string[];
  erros: string[];
  /** O mesmo resultado na ordem de `ids`, para a tela mostrar por linha. */
  resultados: ResultadoItemDoLoteDeAtividade[];
};

export async function POST(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("agent", { requestId, resource: "commercial_activities" });
  if (!authz.ok) return authz.response;

  let input;
  try {
    input = await validateRequest(atividadeBulkSchema, req);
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
  const organizationId = authz.org.orgId;

  // Posse/tenant numa consulta só: sem o filtro de organization_id um id de
  // outra organização viraria tentativa. O retorno é um mapa para manter a
  // ordem e os baldes de quem não pode receber a tentativa.
  const { data: contatos, error: erroContatos } = await supabase
    .from("contacts")
    .select("id, is_anonymized")
    .eq("organization_id", organizationId)
    .in("id", input.ids);
  if (erroContatos) {
    return fail("internal_error", "Erro ao conferir os contatos.", 500, { requestId });
  }
  const porId = new Map(
    ((contatos ?? []) as { id: string; is_anonymized: boolean | null }[]).map((c) => [c.id, c]),
  );

  const resultado: BulkAtividadesResult = {
    criados: [],
    ignorados_anonimizados: [],
    nao_encontrados: [],
    erros: [],
    resultados: [],
  };
  const ocorridaEmPadrao = new Date().toISOString();

  for (const id of input.ids) {
    const contato = porId.get(id);
    if (!contato) {
      resultado.nao_encontrados.push(id);
      resultado.resultados.push({ id, status: "nao_encontrado" });
      continue;
    }
    if (contato.is_anonymized) {
      resultado.ignorados_anonimizados.push(id);
      resultado.resultados.push({ id, status: "ignorado_anonimizado" });
      continue;
    }

    // Mesmo insert da rota single; user_id vem da sessão, nunca do corpo.
    const { data: atividade, error: erroInsert } = await supabase
      .from("commercial_activities")
      .insert({
        organization_id: organizationId,
        contact_id: id,
        tipo: input.tipo,
        resultado: input.resultado ?? null,
        observacao: input.observacao ?? null,
        user_id: authz.user.id,
        ocorrida_em: input.ocorrida_em ?? ocorridaEmPadrao,
      })
      .select("id")
      .single();
    if (erroInsert || !atividade) {
      resultado.erros.push(id);
      resultado.resultados.push({ id, status: "erro" });
      continue;
    }

    const atividadeId = (atividade as { id: string }).id;
    await audit({
      organizationId,
      actorUserId: authz.user.id,
      action: "commercial_activity.created",
      resourceType: "commercial_activities",
      resourceId: atividadeId,
      requestId,
    });
    resultado.criados.push(id);
    resultado.resultados.push({ id, status: "criado", atividade_id: atividadeId });
  }

  return ok(resultado, { requestId });
}
