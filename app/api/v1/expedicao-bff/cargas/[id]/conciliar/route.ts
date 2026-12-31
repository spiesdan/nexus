/**
 * POST /api/v1/expedicao-bff/cargas/:id/conciliar — AD-P4.1-07.
 *
 * Conciliação é ato separado de fechar a carga: `manager+` (`conciliar`) com
 * `Idempotency-Key` e corpo estrito; só carga `concluida` (senão 409); dá baixa
 * pedido a pedido no que foi confirmado (chave determinística) e devolve o
 * resumo por pedido (`baixado`/`em_aberto`). Nada é conciliado por omissão.
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";
import { z } from "zod";

import { ok } from "@/lib/api/wrappers";
import { NO_STORE } from "@/lib/expedicao-bff/console-auth";
import { conciliarCargaP4 } from "@/lib/expedicao-bff/p4-1-f2-carga";
import { responderErroP4_1 } from "@/lib/expedicao-bff/p4-1-erros";
import {
  autenticarConsoleComPapel,
  validarIdempotencyKeyP4,
} from "@/lib/expedicao-bff/p4-1-http";
import { lerJsonEstrito } from "@/lib/expedicao-bff/requisicao";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const confirmacaoSchema = z
  .object({
    order_id: z.string().uuid(),
    pago: z.boolean(),
    valor_recebido_cents: z.number().int().positive().nullable().optional(),
    pago_em: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/, "data YYYY-MM-DD")
      .nullable()
      .optional(),
    meio_pagamento: z.string().trim().max(60).nullable().optional(),
    observacao: z.string().trim().max(500).nullable().optional(),
  })
  .strict();

const corpoSchema = z
  .object({
    confirmacoes: z.array(confirmacaoSchema).max(500),
  })
  .strict();

type Params = { params: Promise<{ id: string }> };

export async function POST(req: NextRequest, { params }: Params): Promise<Response> {
  const requestId = randomUUID();
  const auth = await autenticarConsoleComPapel(req, {
    requestId,
    acao: "conciliar",
    escopo: "expedicao:write",
    mensagemNegado: "Conciliar o fechamento exige perfil de gestor.",
  });
  if (!auth.ok) return auth.response;
  const idem = validarIdempotencyKeyP4(req, requestId);
  if (idem) return idem;

  const body = await lerJsonEstrito(req, corpoSchema, requestId, 32_768);
  if (!body.ok) return body.response;
  const { id } = await params;
  try {
    const { conciliacao } = await conciliarCargaP4({
      organizationId: auth.sessao.organizationId,
      usuarioId: auth.sessao.userId,
      cargaId: id,
      confirmacoes: body.data.confirmacoes,
      requestId,
      rota: req.nextUrl.pathname,
    });
    return ok(conciliacao, { requestId, headers: NO_STORE });
  } catch (erro) {
    return responderErroP4_1(erro, requestId, {
      mensagemIndisponivel: "Conciliação da carga indisponível.",
    });
  }
}
