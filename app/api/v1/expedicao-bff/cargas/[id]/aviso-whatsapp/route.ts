/**
 * GET /api/v1/expedicao-bff/cargas/:id/aviso-whatsapp — AD-P4.1-04.
 *
 * Estado agregado dos avisos da carga (`shipment_notices`) decidido pelo
 * servidor: `{ data: avisoWhatsapp | null }`. Sem avisos → `null` (o bloco não
 * aparece); qualquer `falhou` prevalece com motivo, sem telefone/PII. Sessão
 * de console (`viewer+`), 404 uniforme por org, `no-store`.
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { ok } from "@/lib/api/wrappers";
import { NO_STORE } from "@/lib/expedicao-bff/console-auth";
import { carregarAvisoWhatsappP4 } from "@/lib/expedicao-bff/p4-1-f2-carga";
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
    mensagemNegado: "Aviso da carga exige perfil de leitura.",
  });
  if (!auth.ok) return auth.response;
  const { id } = await params;
  try {
    const { aviso } = await carregarAvisoWhatsappP4({
      organizationId: auth.sessao.organizationId,
      cargaId: id,
    });
    return ok(aviso, { requestId, headers: NO_STORE });
  } catch (erro) {
    return responderErroP4_1(erro, requestId, {
      mensagemIndisponivel: "Aviso da carga indisponível.",
    });
  }
}
