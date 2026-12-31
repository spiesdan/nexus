/**
 * Erros e mapeamento HTTP canônico do BFF P4.1 (F1/F2):
 * 403 `forbidden_role`, 404 `not_found` uniforme, 409 `state_conflict`,
 * 422 `validation_failed` / `gate_publicacao`, 503 `unavailable`.
 * Toda resposta carrega `Cache-Control: no-store`.
 */
import type { NextResponse } from "next/server";

import { fail } from "@/lib/api/wrappers";

import type { PendenciaGateP4_1 } from "./contrato-p4-1";
import {
  CargaEstadoConflitoP4Error,
  CargaIndisponivelP4Error,
  CargaNaoEncontradaP4Error,
} from "./p4-1-cargas";
import { NO_STORE } from "./sessao-bff";

export class PedidoNaoEncontradoP4Error extends Error {
  constructor() {
    super("Recurso não encontrado.");
    this.name = "PedidoNaoEncontradoP4Error";
  }
}

export class ValidacaoP4Error extends Error {
  readonly details?: Record<string, unknown>;

  constructor(message: string, details?: Record<string, unknown>) {
    super(message);
    this.name = "ValidacaoP4Error";
    this.details = details;
  }
}

export class GatePublicacaoP4Error extends Error {
  readonly pendencias: PendenciaGateP4_1[];

  constructor(pendencias: PendenciaGateP4_1[]) {
    super("Publicação bloqueada pelo gate.");
    this.name = "GatePublicacaoP4Error";
    this.pendencias = pendencias;
  }
}

export function responderErroP4_1(
  erro: unknown,
  requestId: string,
  opts: { mensagemIndisponivel?: string } = {},
): NextResponse {
  if (erro instanceof CargaNaoEncontradaP4Error || erro instanceof PedidoNaoEncontradoP4Error) {
    return fail("not_found", "Recurso não encontrado.", 404, {
      requestId,
      headers: NO_STORE,
    });
  }
  if (erro instanceof CargaEstadoConflitoP4Error) {
    return fail(
      "state_conflict",
      "O estado da carga mudou; recarregue antes de repetir.",
      409,
      {
        requestId,
        headers: NO_STORE,
        details: {
          status: erro.status,
          ...(erro.pendencias ? { pendencias: erro.pendencias } : {}),
        },
      },
    );
  }
  if (erro instanceof GatePublicacaoP4Error) {
    return fail("gate_publicacao", "Publicação bloqueada por pendências.", 422, {
      requestId,
      headers: NO_STORE,
      details: { pendencias: erro.pendencias },
    });
  }
  if (erro instanceof ValidacaoP4Error) {
    return fail("validation_failed", erro.message, 422, {
      requestId,
      headers: NO_STORE,
      ...(erro.details ? { details: erro.details } : {}),
    });
  }
  if (erro instanceof CargaIndisponivelP4Error) {
    return fail("unavailable", opts.mensagemIndisponivel ?? "Serviço indisponível.", 503, {
      requestId,
      headers: NO_STORE,
    });
  }
  return fail("unavailable", opts.mensagemIndisponivel ?? "Serviço indisponível.", 503, {
    requestId,
    headers: NO_STORE,
  });
}
