/**
 * GET /api/v1/shipments/mapa — leitura agregada das cargas ativas (B1-1/F1).
 *
 * Rota ESTÁTICA ao lado de `[id]/route.ts`: o segmento `mapa` tem precedência
 * sobre o dinâmico `[id]` no App Router (o teste de precedência vive em
 * `app/api/v1/shipments/mapa/route.test.ts`).
 *
 * Somente leitura, `viewer`+, RLS via `createClient()` + `organization_id`
 * explícito em toda tabela, nenhum service role, nenhuma migration (F1).
 */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";

import { interpretarFiltrosDoMapa } from "@/lib/api/expedicao-lista";
import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { env } from "@/lib/env";
import { carregarMapaDasCargas } from "@/lib/expedicao/mapa";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("viewer", { requestId, resource: "shipments" });
  if (!authz.ok) return authz.response;

  const interpretado = interpretarFiltrosDoMapa(req.nextUrl.searchParams);
  if (!interpretado.ok) {
    return fail("validation_failed", interpretado.message, 422, {
      requestId,
      details: interpretado.details,
    });
  }
  const filtros = interpretado.filtros;

  const supabase = await createClient();
  const { cargas, total, erro } = await carregarMapaDasCargas(
    supabase,
    authz.org.orgId,
    filtros,
  );
  if (erro) return fail("internal_error", erro, 500, { requestId });

  return ok(
    {
      cargas,
      gps_sem_sinal_minutos: env.GPS_SEM_SINAL_MINUTOS,
      gerado_em: new Date().toISOString(),
    },
    {
      requestId,
      meta: {
        total,
        pagina: filtros.pagina,
        limite: filtros.limite,
        tem_mais: filtros.pagina * filtros.limite < total,
        truncada: total > cargas.length,
      },
    },
  );
}
