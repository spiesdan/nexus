/**
 * GET/PUT /api/v1/expedicao-bff/cargas/:id/fechamento — AD-P4.1-07.
 *
 * GET (`viewer+`) devolve `{ data: fechamentoP4_1 }` (pedidos, 8 linhas em
 * `_cents`, totais/diferença calculados no servidor, estado de conciliação e
 * caminhos same-origin dos PDFs). PUT (`manager+`, `gravar_fechamento`) grava
 * o que foi contado/conferido com corpo estrito + `Idempotency-Key`; as somas
 * jamais vêm do corpo e diferença ≠ 0 é aviso, não bloqueio. 409/404/422/403
 * canônicos, `no-store`.
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";
import { z } from "zod";

import { ok } from "@/lib/api/wrappers";
import { NO_STORE } from "@/lib/expedicao-bff/console-auth";
import { linhasDoCaixaSchema } from "@/lib/expedicao-bff/contrato-p4-1";
import {
  carregarFechamentoCargaP4,
  gravarFechamentoCargaP4,
} from "@/lib/expedicao-bff/p4-1-f2-carga";
import { responderErroP4_1 } from "@/lib/expedicao-bff/p4-1-erros";
import {
  autenticarConsoleComPapel,
  validarIdempotencyKeyP4,
} from "@/lib/expedicao-bff/p4-1-http";
import { lerJsonEstrito } from "@/lib/expedicao-bff/requisicao";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const corpoSchema = z
  .object({
    linhas: linhasDoCaixaSchema.strict(),
    conferidos: z.array(z.string().uuid()).max(500),
    conferente_nome: z.string().trim().max(120).nullable().optional(),
    observacao: z.string().trim().max(2000).nullable().optional(),
  })
  .strict();

type Params = { params: Promise<{ id: string }> };

export async function GET(req: NextRequest, { params }: Params): Promise<Response> {
  const requestId = randomUUID();
  const auth = await autenticarConsoleComPapel(req, {
    requestId,
    acao: "ler",
    escopo: "expedicao:read",
    mensagemNegado: "Leitura do fechamento exige perfil de leitura.",
  });
  if (!auth.ok) return auth.response;
  const { id } = await params;
  try {
    const { fechamento } = await carregarFechamentoCargaP4({
      organizationId: auth.sessao.organizationId,
      cargaId: id,
    });
    return ok(fechamento, { requestId, headers: NO_STORE });
  } catch (erro) {
    return responderErroP4_1(erro, requestId, {
      mensagemIndisponivel: "Fechamento da carga indisponível.",
    });
  }
}

export async function PUT(req: NextRequest, { params }: Params): Promise<Response> {
  const requestId = randomUUID();
  const auth = await autenticarConsoleComPapel(req, {
    requestId,
    acao: "gravar_fechamento",
    escopo: "expedicao:write",
    mensagemNegado: "Gravar o fechamento exige perfil de gestor.",
  });
  if (!auth.ok) return auth.response;
  const idem = validarIdempotencyKeyP4(req, requestId);
  if (idem) return idem;

  const body = await lerJsonEstrito(req, corpoSchema, requestId, 16_384);
  if (!body.ok) return body.response;
  const { id } = await params;
  try {
    const { fechamento } = await gravarFechamentoCargaP4({
      organizationId: auth.sessao.organizationId,
      usuarioId: auth.sessao.userId,
      cargaId: id,
      linhas: body.data.linhas,
      conferidos: body.data.conferidos,
      conferenteNome: body.data.conferente_nome ?? null,
      observacao: body.data.observacao ?? null,
      requestId,
      rota: req.nextUrl.pathname,
    });
    return ok(fechamento, { requestId, headers: NO_STORE });
  } catch (erro) {
    return responderErroP4_1(erro, requestId, {
      mensagemIndisponivel: "Fechamento da carga indisponível.",
    });
  }
}
