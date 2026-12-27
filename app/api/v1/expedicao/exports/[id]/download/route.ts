/**
 * GET /api/v1/expedicao/exports/:id/download — download autenticado do arquivo
 * gerado pela exportação (G2 P2+, relatorios_exports).
 *
 * - Proxy da própria organização (console ou sessão `exs_`); outra org,
 *   inexistente ou expirado → 404 uniforme, sem corpo de outra org;
 * - `Cache-Control: private, no-store`, `X-Content-Type-Options: nosniff`,
 *   `Content-Disposition: attachment`; o CSV só contém pedidos da company
 *   da sessão (nunca `company_uuid`/dados de terceiros).
 */
import { randomUUID } from "node:crypto";

import { NextResponse, type NextRequest } from "next/server";

import { audit } from "@/lib/audit";
import { autenticarConsoleOuServico } from "@/lib/expedicao-bff/console-auth";
import { obterExportConsole } from "@/lib/expedicao-bff/relatorios-console";
import { naoEncontrado } from "@/lib/expedicao-bff/sessao-bff";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
): Promise<Response> {
  const requestId = randomUUID();
  const auth = await autenticarConsoleOuServico(req, {
    requestId,
    escopo: "expedicao:read",
  });
  if (!auth.ok) return auth.response;
  const { sessao } = auth;
  const { id } = await ctx.params;

  const registro = obterExportConsole({
    organizationId: sessao.organizationId,
    exportId: id,
  });
  if (!registro) return naoEncontrado(requestId);

  await audit({
    action: "expedicao.bff_arquivo_baixado",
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
      formato: registro.formato,
    },
  });

  return new NextResponse(registro.conteudo, {
    status: 200,
    headers: {
      "Content-Type": registro.mime,
      "Content-Disposition": `attachment; filename="${registro.filename}"`,
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "private, no-store",
      "X-Request-Id": requestId,
    },
  });
}
