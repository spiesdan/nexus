/**
 * POST /api/v1/expedicao/reports/export — gera um CSV/JSON privado e efêmero
 * com os pedidos da própria organização (G2 P2+, relatorios_exports).
 *
 * - Aceita sessão de console (cookie) ou sessão de serviço `exs_` (Bearer)
 *   com escopo `expedicao:write` (viewer/driver → 403);
 * - Qualquer `query_config` (SQL, joins, tabelas/colunas livres) → 422: só
 *   formato e filtros opcionais são aceitos, e `company_uuid`/`organization_id`
 *   no corpo são ignorados (nunca viram tenant nem aparecem na resposta);
 * - As linhas vêm da lista de pedidos da company da sessão (token curto só no
 *   servidor); o arquivo só é baixado pelo proxy autenticado da mesma org;
 * - Registra auditoria positiva com rota/company/recurso.
 */
import { randomUUID } from "node:crypto";

import type { NextRequest } from "next/server";
import { z } from "zod";

import { audit } from "@/lib/audit";
import { fail, ok } from "@/lib/api/wrappers";
import { autenticarConsoleOuServico, NO_STORE } from "@/lib/expedicao-bff/console-auth";
import {
  ZonaNegadaError,
  listarPedidosConsole,
} from "@/lib/expedicao-bff/console-zona";
import { PedidoIndisponivelError } from "@/lib/expedicao-bff/pedidos";
import { registrarExportConsole } from "@/lib/expedicao-bff/relatorios-console";
import { lerJsonEstrito } from "@/lib/expedicao-bff/requisicao";
import { TokenFleetbaseNaoAutorizadoError } from "@/lib/expedicao-bff/token-fleetbase";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const corpoSchema = z
  .object({
    tipo: z.literal("export").optional(),
    formato: z.enum(["csv", "json"]).optional(),
    // Aceitos no corpo, porém ignorados: tenant vem só da sessão.
    company_uuid: z.unknown().optional(),
    organization_id: z.unknown().optional(),
    filtros: z.unknown().optional(),
  })
  .strict();

export async function POST(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  const auth = await autenticarConsoleOuServico(req, {
    requestId,
    escopo: "expedicao:write",
  });
  if (!auth.ok) return auth.response;
  const { sessao } = auth;

  const body = await lerJsonEstrito(req, corpoSchema, requestId, 16 * 1024);
  if (!body.ok) return body.response;
  const formato = body.data.formato ?? "csv";

  try {
    const pedidos = await listarPedidosConsole({ sessao, limite: 100 });
    const registro = registrarExportConsole({
      organizationId: sessao.organizationId,
      companyUuid: sessao.companyUuid,
      formato,
      pedidos,
    });
    await audit({
      action: "expedicao.console_relatorio_exportado",
      actorUserId: sessao.userId,
      organizationId: sessao.organizationId,
      resourceType: "expedicao_report_exports",
      resourceId: registro.id,
      requestId,
      metadata: {
        rota: req.nextUrl.pathname,
        recurso: `export:${registro.id}`,
        company_uuid: sessao.companyUuid,
        resultado: "ok",
        formato,
      },
    });
    return ok(
      {
        id: registro.id,
        formato,
        status: "concluido",
        criado_em: new Date(registro.criadoEm).toISOString(),
      },
      { status: 201, requestId, headers: NO_STORE },
    );
  } catch (erro) {
    if (erro instanceof TokenFleetbaseNaoAutorizadoError || erro instanceof ZonaNegadaError) {
      return fail("forbidden_role", "Permissão insuficiente.", 403, {
        requestId,
        headers: NO_STORE,
      });
    }
    if (erro instanceof PedidoIndisponivelError) {
      return fail("unavailable", "Relatórios da Expedição indisponíveis.", 503, {
        requestId,
        headers: NO_STORE,
      });
    }
    return fail("unavailable", "Relatórios da Expedição indisponíveis.", 503, {
      requestId,
      headers: NO_STORE,
    });
  }
}
