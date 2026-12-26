/**
 * GET /api/v1/expedicao-bff/files/:id — download por proxy BFF autorizado
 * (P1, C-04): posse pela organização da sessão (outra org → 404 uniforme),
 * sem URL pública, `Content-Disposition: attachment`, `nosniff` e `no-store`.
 */
import { randomUUID } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";

import { fail } from "@/lib/api/wrappers";
import { baixarArquivoBff } from "@/lib/expedicao-bff/arquivos";
import {
  autenticarSessaoBff,
  naoEncontrado,
  NO_STORE,
} from "@/lib/expedicao-bff/sessao-bff";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function GET(
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
): Promise<Response> {
  const requestId = randomUUID();
  const auth = await autenticarSessaoBff(req, { requestId, escopo: "expedicao:read" });
  if (!auth.ok) return auth.response;
  const { sessao } = auth;
  const { id } = await ctx.params;
  if (!UUID_RE.test(id)) return naoEncontrado(requestId);

  try {
    const arquivo = await baixarArquivoBff({ sessao, arquivoId: id, requestId });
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
