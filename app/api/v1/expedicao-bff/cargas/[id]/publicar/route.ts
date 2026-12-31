/**
 * POST /api/v1/expedicao-bff/cargas/:id/publicar — publica a rota pelo BFF.
 *
 * Gate fail-closed SEM "checagem Google": equipe (motorista), separação dos
 * pedidos, versão/CAS (`{ versao }` estrito) e seleção/limite 200. Papel
 * `agent+` (`publicar`), `Idempotency-Key`, corpo estrito; só atualiza a carga
 * ainda em `montando` (CAS no UPDATE → 409 se mudou), audita
 * `shipment.rota.iniciada` e dispara o aviso WhatsApp da 1ª publicação
 * (best-effort, sem desfazer a publicação confirmada). Relê do servidor.
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";
import { z } from "zod";

import { ok } from "@/lib/api/wrappers";
import { NO_STORE } from "@/lib/expedicao-bff/console-auth";
import { publicarCargaP4 } from "@/lib/expedicao-bff/p4-1-f2-carga";
import { responderErroP4_1 } from "@/lib/expedicao-bff/p4-1-erros";
import {
  autenticarConsoleComPapel,
  validarIdempotencyKeyP4,
} from "@/lib/expedicao-bff/p4-1-http";
import { lerJsonEstrito } from "@/lib/expedicao-bff/requisicao";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const corpoSchema = z
  .object({ versao: z.number().int().nonnegative() })
  .strict();

type Params = { params: Promise<{ id: string }> };

export async function POST(req: NextRequest, { params }: Params): Promise<Response> {
  const requestId = randomUUID();
  const auth = await autenticarConsoleComPapel(req, {
    requestId,
    acao: "publicar",
    escopo: "expedicao:write",
    mensagemNegado: "Publicar a rota exige perfil de operador ou gestor.",
  });
  if (!auth.ok) return auth.response;
  const idem = validarIdempotencyKeyP4(req, requestId);
  if (idem) return idem;

  const body = await lerJsonEstrito(req, corpoSchema, requestId, 4096);
  if (!body.ok) return body.response;
  const { id } = await params;
  try {
    const resultado = await publicarCargaP4({
      organizationId: auth.sessao.organizationId,
      usuarioId: auth.sessao.userId,
      cargaId: id,
      versao: body.data.versao,
      requestId,
      rota: req.nextUrl.pathname,
    });
    return ok(resultado.publicacao, {
      requestId,
      headers: NO_STORE,
      meta: { avisados: resultado.avisados },
    });
  } catch (erro) {
    return responderErroP4_1(erro, requestId, {
      mensagemIndisponivel: "Publicação da carga indisponível.",
    });
  }
}
