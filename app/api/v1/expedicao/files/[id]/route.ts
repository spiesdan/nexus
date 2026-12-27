/**
 * GET/PATCH/DELETE /api/v1/expedicao/files/:id — arquivo/prova do console
 * (G2 P2+, arquivos_provas).
 *
 * - Posse pela organização da sessão; arquivo de outra org ou inexistente →
 *   404 uniforme (mesmo corpo e mesmos cabeçalhos), sem revelar existência;
 * - GET: proxy autenticado com `attachment`, `nosniff` e `no-store`;
 * - PATCH: só metadados (`nome`), corpo estrito; nunca muda bucket/visibilidade;
 *   a checagem de posse vem antes do corpo (cross-org → 404 uniforme);
 * - DELETE: remoção lógica (`status=removido`); a partir daí o download some.
 */
import { randomUUID } from "node:crypto";

import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";

import { fail, ok } from "@/lib/api/wrappers";
import {
  alterarArquivoBff,
  arquivoAtivoDaOrg,
  baixarArquivoBff,
  removerArquivoBff,
} from "@/lib/expedicao-bff/arquivos";
import { autenticarConsole, NO_STORE } from "@/lib/expedicao-bff/console-auth";
import { lerJsonEstrito } from "@/lib/expedicao-bff/requisicao";
import { naoEncontrado } from "@/lib/expedicao-bff/sessao-bff";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const patchSchema = z
  .object({
    nome: z.string().trim().min(1).max(180).optional(),
  })
  .strict();

function idValidoOu404(id: string, requestId: string): Response | null {
  if (UUID_RE.test(id)) return null;
  return naoEncontrado(requestId);
}

export async function GET(
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
): Promise<Response> {
  const requestId = randomUUID();
  const auth = await autenticarConsole(req, { requestId, escopo: "expedicao:read" });
  if (!auth.ok) return auth.response;
  const { id } = await ctx.params;
  const invalido = idValidoOu404(id, requestId);
  if (invalido) return invalido;

  try {
    const arquivo = await baixarArquivoBff({
      sessao: auth.sessao,
      arquivoId: id,
      requestId,
    });
    if (!arquivo) return naoEncontrado(requestId);
    const nomeSeguro = arquivo.nome_sanitizado.replace(/["\\\r\n]/g, "_");
    return new NextResponse(new Uint8Array(arquivo.bytes), {
      status: 200,
      headers: {
        "Content-Type": arquivo.mime,
        "Content-Disposition": `attachment; filename="${nomeSeguro}"`,
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "private, no-store",
        "X-Request-Id": requestId,
      },
    });
  } catch {
    return fail("internal_error", "Não foi possível ler o arquivo.", 500, {
      requestId,
      headers: NO_STORE,
    });
  }
}

export async function PATCH(
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
): Promise<Response> {
  const requestId = randomUUID();
  const auth = await autenticarConsole(req, { requestId, escopo: "expedicao:write" });
  if (!auth.ok) return auth.response;
  const { sessao } = auth;
  const { id } = await ctx.params;
  const invalido = idValidoOu404(id, requestId);
  if (invalido) return invalido;

  // Posse primeiro: cross-org/inexistente responde 404 uniforme antes de
  // qualquer validação de corpo (não confirma existência nem formato).
  if (!(await arquivoAtivoDaOrg({ sessao, arquivoId: id }))) {
    return naoEncontrado(requestId);
  }

  const body = await lerJsonEstrito(req, patchSchema, requestId, 4096);
  if (!body.ok) return body.response;

  try {
    const alterado = await alterarArquivoBff({
      sessao,
      arquivoId: id,
      nome: body.data.nome,
      requestId,
      rota: req.nextUrl.pathname,
    });
    if (!alterado) return naoEncontrado(requestId);
    return ok({ arquivo: alterado }, { requestId, headers: NO_STORE });
  } catch {
    return fail("internal_error", "Não foi possível alterar o arquivo.", 500, {
      requestId,
      headers: NO_STORE,
    });
  }
}

export async function DELETE(
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
): Promise<Response> {
  const requestId = randomUUID();
  const auth = await autenticarConsole(req, { requestId, escopo: "expedicao:write" });
  if (!auth.ok) return auth.response;
  const { id } = await ctx.params;
  const invalido = idValidoOu404(id, requestId);
  if (invalido) return invalido;

  try {
    const removido = await removerArquivoBff({
      sessao: auth.sessao,
      arquivoId: id,
      requestId,
      rota: req.nextUrl.pathname,
    });
    if (!removido) return naoEncontrado(requestId);
    return ok({ arquivo: removido }, { requestId, headers: NO_STORE });
  } catch {
    return fail("internal_error", "Não foi possível remover o arquivo.", 500, {
      requestId,
      headers: NO_STORE,
    });
  }
}
