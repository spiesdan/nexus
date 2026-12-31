/**
 * GET /api/v1/expedicao-bff/cargas/:id/timeline — AD-P4.1-08.
 *
 * Devolve `{ data: eventoP4_1[] }` com rótulos humanos (auditoria + estado +
 * avisos WhatsApp enfileirado/enviado/falhou), ator opcional e nenhum payload
 * cru/PII. Sessão de console (`viewer+`), tenant só da sessão, 404 uniforme
 * por org, `no-store`.
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { ok } from "@/lib/api/wrappers";
import { NO_STORE } from "@/lib/expedicao-bff/console-auth";
import { carregarTimelineCargaP4 } from "@/lib/expedicao-bff/p4-1-f2-carga";
import { responderErroP4_1 } from "@/lib/expedicao-bff/p4-1-erros";
import { autenticarConsoleComPapel } from "@/lib/expedicao-bff/p4-1-http";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type Params = { params: Promise<{ id: string }> };

export async function GET(req: NextRequest, { params }: Params): Promise<Response> {
  const requestId = randomUUID();
  const auth = await autenticarConsoleComPapel(req, {
    requestId,
    acao: "ler",
    escopo: "expedicao:read",
    mensagemNegado: "Leitura da timeline exige perfil de leitura.",
  });
  if (!auth.ok) return auth.response;
  const { id } = await params;
  try {
    const { eventos } = await carregarTimelineCargaP4({
      organizationId: auth.sessao.organizationId,
      cargaId: id,
    });
    return ok(eventos, { requestId, headers: NO_STORE });
  } catch (erro) {
    return responderErroP4_1(erro, requestId, {
      mensagemIndisponivel: "Timeline da carga indisponível.",
    });
  }
}
