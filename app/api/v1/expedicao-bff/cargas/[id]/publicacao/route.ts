/**
 * GET /api/v1/expedicao-bff/cargas/:id/publicacao — leitura do gate de
 * publicação da carga (AD-P4.1-03/04, contrato p4.1.2).
 *
 * Devolve `status`, `versao`, `primeira_publicacao` (decisão do servidor),
 * `gate` (equipe + separação + seleção/limite 200; NUNCA checagem Google) e o
 * estado do aviso WhatsApp. Sessão de console (`viewer+`), 404 uniforme por
 * org, `no-store`.
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { ok } from "@/lib/api/wrappers";
import { NO_STORE } from "@/lib/expedicao-bff/console-auth";
import { carregarPublicacaoCargaP4 } from "@/lib/expedicao-bff/p4-1-f2-carga";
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
    mensagemNegado: "Leitura da publicação exige perfil de leitura.",
  });
  if (!auth.ok) return auth.response;
  const { id } = await params;
  try {
    const { publicacao } = await carregarPublicacaoCargaP4({
      organizationId: auth.sessao.organizationId,
      cargaId: id,
    });
    return ok(publicacao, { requestId, headers: NO_STORE });
  } catch (erro) {
    return responderErroP4_1(erro, requestId, {
      mensagemIndisponivel: "Publicação da carga indisponível.",
    });
  }
}
