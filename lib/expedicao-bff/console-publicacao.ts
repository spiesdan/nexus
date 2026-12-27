/**
 * Handler compartilhado de publicação/despacho do console
 * (`POST /api/v1/expedicao/orders/:id/publish` e `.../dispatch`).
 *
 * Fluxo fail-closed: sessão de console com escopo → `Idempotency-Key` →
 * corpo JSON estrito (objeto) → gate C-08 em memória (origem lateral, flags de
 * burla, versão/CAS, regras de seleção/separação/conferência) → registro
 * idempotente em `expedicao_outbox` + auditoria com rota/company. Só responde
 * 200 quando não há pendência; pendência → 422/409; indisponibilidade → 503.
 */
import { randomUUID } from "node:crypto";

import type { NextRequest } from "next/server";
import { z } from "zod";

import { audit } from "@/lib/audit";
import { fail, ok } from "@/lib/api/wrappers";
import { autenticarConsole, NO_STORE } from "@/lib/expedicao-bff/console-auth";
import {
  avaliarGateConsole,
  registrarPublicacaoConsole,
  type AcaoGate,
} from "@/lib/expedicao-bff/console-zona";
import { PedidoIndisponivelError } from "@/lib/expedicao-bff/pedidos";
import { lerJsonEstrito } from "@/lib/expedicao-bff/requisicao";

const IDEM_RE = /^[A-Za-z0-9._:-]{8,200}$/;
const corpoSchema = z.object({}).passthrough();

export async function executarPublicacaoConsole(
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
  acao: AcaoGate,
): Promise<Response> {
  const requestId = randomUUID();
  const rota = req.nextUrl.pathname;
  const auth = await autenticarConsole(req, {
    requestId,
    escopo: acao === "publicar" ? "expedicao:manage" : "expedicao:dispatch",
  });
  if (!auth.ok) return auth.response;
  const { sessao } = auth;

  const idempotencyKey = req.headers.get("idempotency-key")?.trim() ?? "";
  if (!IDEM_RE.test(idempotencyKey)) {
    return fail("validation_failed", "Idempotency-Key obrigatório.", 422, {
      requestId,
      headers: NO_STORE,
    });
  }

  const body = await lerJsonEstrito(req, corpoSchema, requestId, 16 * 1024);
  if (!body.ok) return body.response;
  const { id } = await ctx.params;
  const corpo = body.data as Record<string, unknown>;

  const negado = avaliarGateConsole({
    acao,
    orderId: id,
    corpo,
    origemHeader: req.headers.get("x-expedicao-origem"),
    ifMatch: req.headers.get("if-match"),
  });
  if (negado) {
    await audit({
      action: "expedicao.bff_publicacao_negada",
      actorUserId: sessao.userId,
      organizationId: sessao.organizationId,
      resourceType: "order",
      resourceId: id,
      requestId,
      metadata: {
        rota,
        recurso: `order:${id}`,
        company_uuid: sessao.companyUuid,
        resultado: "negado",
        status: negado.status,
        regras: (negado.pendencias ?? []).map((p) => p.regra),
      },
    });
    const codigo =
      negado.status === 503
        ? "unavailable"
        : negado.status === 409
          ? "state_conflict"
          : "gate_publicacao";
    const mensagem =
      negado.status === 503
        ? "Checagem de regras indisponível."
        : negado.status === 409
          ? "Conflito de versão na publicação."
          : "Publicação bloqueada pelo gate.";
    return fail(codigo, mensagem, negado.status, {
      requestId,
      headers: NO_STORE,
      details: { pendencias: negado.pendencias ?? [] },
    });
  }

  const versao =
    typeof corpo.versao === "number"
      ? corpo.versao
      : typeof corpo.version === "number"
        ? corpo.version
        : 1;

  try {
    const resultado = await registrarPublicacaoConsole({
      sessao,
      orderId: id,
      acao,
      versao,
      idempotencyKey,
      requestId,
      rota,
    });
    if (resultado.status === 200 && resultado.data) {
      return ok(resultado.data, { requestId, headers: NO_STORE });
    }
    const codigo =
      resultado.status === 409
        ? "state_conflict"
        : resultado.status === 503
          ? "unavailable"
          : "gate_publicacao";
    return fail(
      codigo,
      resultado.status === 409
        ? "Conflito de idempotência."
        : "Publicação bloqueada pelo gate.",
      resultado.status === 200 ? 422 : resultado.status,
      {
        requestId,
        headers: NO_STORE,
        details: { pendencias: resultado.pendencias ?? [] },
      },
    );
  } catch (erro) {
    if (erro instanceof PedidoIndisponivelError) {
      return fail("unavailable", "Publicação indisponível.", 503, {
        requestId,
        headers: NO_STORE,
      });
    }
    return fail("unavailable", "Publicação indisponível.", 503, {
      requestId,
      headers: NO_STORE,
    });
  }
}
