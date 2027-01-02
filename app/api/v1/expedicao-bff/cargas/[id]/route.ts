/**
 * GET   /api/v1/expedicao-bff/cargas/[id] — detalhe da carga (Recorte 1 leitura).
 * PATCH /api/v1/expedicao-bff/cargas/[id] — status/equipe (Recorte 2 escrita;
 * mesma regra de `PATCH /api/v1/shipments/:id`: transições, equipe, separação,
 * gate Google, carga concluída só equipe por manager, cancelar em rota exige
 * manager). `Idempotency-Key` + CSRF/Origin (`expedicao:write`).
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { ok } from "@/lib/api/wrappers";
import {
  buscarCargaConsole,
  CARGAS_CONSOLE_HEADERS,
  chavesDeQueryCargas,
  comHeadersCargasConsole,
  respostaErroInternoCargas,
  respostaNaoEncontradoCargas,
  respostaValidacaoCargas,
} from "@/lib/expedicao-bff/cargas-console";
import {
  atualizarCargaEscrita,
  cargaPatchEscritaSchema,
  validarIdempotencyKeyCargaEscrita,
} from "@/lib/expedicao-bff/cargas-escrita";
import {
  respostaPapelNegadoCargaEscrita,
  responderEscritaComIdempotencia,
  temQueryCargaEscrita,
} from "@/lib/expedicao-bff/cargas-escrita-http";
import { autenticarConsole } from "@/lib/expedicao-bff/console-auth";
import { lerJsonEstrito } from "@/lib/expedicao-bff/requisicao";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
): Promise<Response> {
  const requestId = randomUUID();
  const auth = await autenticarConsole(req, {
    requestId,
    escopo: "expedicao:read",
    // O detalhe não aceita query: chaves desconhecidas caem no 422 `validacao`
    // do handler, não no 400 do guard.
    permitirQuery: chavesDeQueryCargas(req),
  });
  if (!auth.ok) return comHeadersCargasConsole(auth.response);

  if ([...req.nextUrl.searchParams.keys()].length > 0) {
    return comHeadersCargasConsole(respostaValidacaoCargas(requestId));
  }

  const { id } = await ctx.params;
  try {
    const detalhe = await buscarCargaConsole({
      organizationId: auth.sessao.organizationId,
      id,
    });
    if (!detalhe) {
      return comHeadersCargasConsole(respostaNaoEncontradoCargas(requestId));
    }
    return comHeadersCargasConsole(
      ok(detalhe, { requestId, headers: { ...CARGAS_CONSOLE_HEADERS } }),
    );
  } catch {
    return comHeadersCargasConsole(
      respostaErroInternoCargas(requestId, "Não foi possível carregar a carga."),
    );
  }
}

export async function PATCH(
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
): Promise<Response> {
  const requestId = randomUUID();
  const auth = await autenticarConsole(req, {
    requestId,
    escopo: "expedicao:write",
    permitirQuery: chavesDeQueryCargas(req),
  });
  if (!auth.ok) return comHeadersCargasConsole(auth.response);
  if (auth.sessao.papel !== "agent" && auth.sessao.papel !== "manager") {
    return respostaPapelNegadoCargaEscrita(
      requestId,
      "Alterar carga exige perfil de operador ou gestor.",
    );
  }
  if (temQueryCargaEscrita(req)) {
    return comHeadersCargasConsole(respostaValidacaoCargas(requestId));
  }
  const idemInvalido = validarIdempotencyKeyCargaEscrita(req, requestId);
  if (idemInvalido) return comHeadersCargasConsole(idemInvalido);

  const leitura = await lerJsonEstrito(req, cargaPatchEscritaSchema, requestId, 16 * 1024);
  if (!leitura.ok) return comHeadersCargasConsole(leitura.response);
  const chave = (req.headers.get("idempotency-key") ?? "").trim();
  const { id } = await ctx.params;

  return responderEscritaComIdempotencia({
    requestId,
    organizationId: auth.sessao.organizationId,
    endpoint: "PATCH /api/v1/expedicao-bff/cargas/:id",
    chave,
    payloadHash: { method: "PATCH", path: req.nextUrl.pathname, body: leitura.data },
    executar: async () => ({
      status: 200,
      data: await atualizarCargaEscrita({
        organizationId: auth.sessao.organizationId,
        usuarioId: auth.sessao.userId,
        gerente: auth.sessao.papel === "manager",
        cargaId: id,
        dados: leitura.data,
        requestId,
        rota: req.nextUrl.pathname,
      }),
    }),
  });
}
