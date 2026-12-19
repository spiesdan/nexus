/**
 * GET /api/v1/busca — busca textual híbrida (O-01 / Plano 05).
 *
 * FTS nativo do Postgres (`to_tsvector('simple')`, via `textSearch` do
 * PostgREST) + filtros estruturados (entidade/período/status). Sem embeddings,
 * sem provedor de IA, sem persistência nova. Leitura com RLS do usuário e
 * `organization_id` explícito em cada tabela.
 *
 * O log da consulta nasce como hash + metadados (P-3): o texto digitado NUNCA
 * vai para o log, porque a caixa aceita nome, telefone e CPF.
 */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";
import { z } from "zod";

import { ok, fail } from "@/lib/api/wrappers";
import { registrarConsultaIA } from "@/lib/ai/log-de-consulta";
import { requireRole } from "@/lib/auth/require-role";
import { buscarTextual } from "@/lib/busca/consultas";
import { SECAO_IDS } from "@/lib/busca/comum";
import { carregarFlagsIaFase1 } from "@/lib/ia-fase1/flags";
import { logger } from "@/lib/logger";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

const DATA = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const STATUS = /^[a-z_]{1,40}$/;

const querySchema = z.object({
  q: z.string().trim().min(2).max(120),
  entidade: z.enum(SECAO_IDS).optional(),
  de: z.string().regex(DATA, "de usa YYYY-MM-DD").optional(),
  ate: z.string().regex(DATA, "ate usa YYYY-MM-DD").optional(),
  status: z.string().regex(STATUS, "status inválido").optional(),
  limite: z.coerce.number().int().min(1).max(20).optional().default(5),
});

export async function GET(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("viewer", { requestId, resource: "busca" });
  if (!authz.ok) return authz.response;

  const url = req.nextUrl.searchParams;
  const parsed = querySchema.safeParse({
    q: url.get("q") ?? "",
    entidade: url.get("entidade") || undefined,
    de: url.get("de") || undefined,
    ate: url.get("ate") || undefined,
    status: url.get("status") || undefined,
    limite: url.get("limite") || undefined,
  });
  if (!parsed.success) {
    return fail("validation_failed", "Parâmetros de busca inválidos.", 422, {
      requestId,
      details: parsed.error.flatten().fieldErrors as Record<string, unknown>,
    });
  }
  if (parsed.data.de && parsed.data.ate && parsed.data.de > parsed.data.ate) {
    return fail("validation_failed", "A data inicial não pode ser posterior à final.", 422, {
      requestId,
    });
  }

  const supabase = await createClient();
  const flags = await carregarFlagsIaFase1(supabase, authz.org.orgId);
  if (!flags.o01) {
    return fail("forbidden", "Busca textual desligada para esta organização.", 403, { requestId });
  }

  const inicio = Date.now();
  try {
    const resultado = await buscarTextual(supabase, authz.org.orgId, parsed.data);
    const total = resultado.secoes.reduce((soma, s) => soma + s.itens.length, 0);
    registrarConsultaIA({
      texto: parsed.data.q,
      organizationId: authz.org.orgId,
      userId: authz.user.id,
      role: authz.org.role,
      feature: "o01",
      filtros: {
        ...(parsed.data.entidade ? { entidade: parsed.data.entidade } : {}),
        ...(parsed.data.de ? { de: parsed.data.de } : {}),
        ...(parsed.data.ate ? { ate: parsed.data.ate } : {}),
        ...(parsed.data.status ? { status: parsed.data.status } : {}),
        limite: parsed.data.limite,
      },
      resultCount: total,
    });
    logger.debug("[busca.textual] concluída", {
      organization_id: authz.org.orgId,
      resultados: total,
      falharam: resultado.falharam,
      duracao_ms: Date.now() - inicio,
    });
    return ok(resultado, { requestId });
  } catch (err) {
    // P-3: mensagem de erro do Postgres/PostgREST pode ecoar termo/filtro —
    // o log leva só o nome fixo do erro, nunca `err.message`.
    logger.warn("[busca.textual] falha", {
      organization_id: authz.org.orgId,
      motivo: err instanceof Error ? err.name.slice(0, 80) : "desconhecido",
    });
    return fail("internal_error", "Não consegui buscar agora. Tente de novo em instantes.", 500, {
      requestId,
    });
  }
}
