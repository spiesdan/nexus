/**
 * GET /api/v1/expedicao-bff/cargas/:id/romaneio — romaneio em PDF por rota
 * autenticada same-origin do BFF (AD-P4.1-07; nunca URL pública).
 *
 * Papel `manager+` (`gerar_pdf`); `no-store`; audita `shipment.romaneio_gerado`;
 * carga de outra org/inexistente → 404 uniforme. PDF único da carga (mesmo com
 * distribuição multi-veículo) com a marca do tenant.
 */
import { randomUUID } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";

import { gerarRomaneioPdfP4 } from "@/lib/expedicao-bff/p4-1-f2-carga";
import { responderErroP4_1 } from "@/lib/expedicao-bff/p4-1-erros";
import { autenticarConsoleComPapel } from "@/lib/expedicao-bff/p4-1-http";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type Params = { params: Promise<{ id: string }> };

export async function GET(req: NextRequest, { params }: Params): Promise<Response> {
  const requestId = randomUUID();
  const auth = await autenticarConsoleComPapel(req, {
    requestId,
    acao: "gerar_pdf",
    escopo: "expedicao:read",
    mensagemNegado: "Gerar o romaneio em PDF exige perfil de gestor.",
  });
  if (!auth.ok) return auth.response;
  const { id } = await params;
  try {
    const { nome, buffer } = await gerarRomaneioPdfP4({
      organizationId: auth.sessao.organizationId,
      usuarioId: auth.sessao.userId,
      cargaId: id,
      requestId,
      rota: req.nextUrl.pathname,
    });
    const nomeSeguro = nome.replace(/[^A-Za-z0-9._-]/g, "-");
    return new NextResponse(new Uint8Array(buffer), {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `inline; filename="${nomeSeguro}"`,
        "Cache-Control": "no-store",
        "X-Request-Id": requestId,
      },
    });
  } catch (erro) {
    return responderErroP4_1(erro, requestId, {
      mensagemIndisponivel: "Romaneio indisponível.",
    });
  }
}
