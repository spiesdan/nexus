/**
 * GET/PUT /api/v1/expedicao-bff/settings/:categoria — P4.2-09 (`p4209-v1`).
 *
 * GET: valores efetivos da categoria + `sobrescritos` (`viewer+`).
 * PUT: atualização parcial pela allowlist estrita da zona (`manager+`,
 * `expedicao:manage`), `Idempotency-Key` obrigatório, corpo JSON objeto com
 * chaves de tenant/protótipo bloqueadas no BFF; o resto da validação (catálogo,
 * faixas, tipos, chaves secretas) é da zona e volta em `erros` por campo.
 * Categoria fora do formato/desconhecida → 404 `categoria_desconhecida`.
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { autenticarConsole } from "@/lib/expedicao-bff/console-auth";
import {
  categoriaP4209Valida,
  erroP4209,
  lerObjetoEstritoP4209,
  responderZonaP4209,
  respostaCategoriaDesconhecidaP4209,
  validarIdempotencyKeyP4209,
} from "@/lib/expedicao-bff/p4-2-09-http";
import {
  atualizarCategoriaSettingsP4209,
  obterCategoriaSettingsP4209,
} from "@/lib/expedicao-bff/p4-2-09-settings";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type Params = { params: Promise<{ categoria: string }> };

export async function GET(req: NextRequest, { params }: Params): Promise<Response> {
  const requestId = randomUUID();
  const auth = await autenticarConsole(req, { requestId, escopo: "expedicao:read" });
  if (!auth.ok) return auth.response;
  const { categoria } = await params;
  if (!categoriaP4209Valida(categoria)) return respostaCategoriaDesconhecidaP4209(requestId);
  return responderZonaP4209(obterCategoriaSettingsP4209(auth.sessao, categoria), requestId);
}

export async function PUT(req: NextRequest, { params }: Params): Promise<Response> {
  const requestId = randomUUID();
  const auth = await autenticarConsole(req, { requestId, escopo: "expedicao:manage" });
  if (!auth.ok) return auth.response;
  const { categoria } = await params;
  if (!categoriaP4209Valida(categoria)) return respostaCategoriaDesconhecidaP4209(requestId);
  const idem = validarIdempotencyKeyP4209(req, requestId);
  if (idem) return idem;
  const body = await lerObjetoEstritoP4209(req, requestId, { bloquearChavesProibidas: true });
  if (!body.ok) return body.response;
  if (Object.keys(body.corpo).length === 0) {
    return erroP4209("payload_invalido", "Envie um objeto JSON com chave e valor.", 422, requestId);
  }
  return responderZonaP4209(
    atualizarCategoriaSettingsP4209(auth.sessao, categoria, body.corpo),
    requestId,
  );
}
