/**
 * POST /api/v1/expedicao-bff/files — upload de prova/documento (P1, C-04).
 * Corpo = bytes brutos, `Content-Type` da allowlist (jpeg/png/webp/pdf) e nome
 * em `X-Expedicao-Filename`. Valida magic bytes, tamanho (8 MiB), nome e
 * remove metadados; grava apenas no bucket privado `expedicao-provas`.
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { fail, ok } from "@/lib/api/wrappers";
import {
  enviarArquivoBff,
  type ResultadoEnvioArquivo,
} from "@/lib/expedicao-bff/arquivos";
import { LIMITE_ARQUIVO_BYTES } from "@/lib/expedicao-bff/arquivo-seguro";
import { lerCorpoComTeto } from "@/lib/expedicao-bff/corpo";
import { autenticarSessaoBff, NO_STORE } from "@/lib/expedicao-bff/sessao-bff";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  const auth = await autenticarSessaoBff(req, { requestId, escopo: "expedicao:write" });
  if (!auth.ok) return auth.response;
  const { sessao } = auth;

  const leitura = await lerCorpoComTeto(req, LIMITE_ARQUIVO_BYTES);
  if (!leitura.ok) {
    if (leitura.motivo === "muito_grande") {
      return fail("payload_too_large", "Arquivo excede o limite.", 413, {
        requestId,
        headers: NO_STORE,
      });
    }
    return fail("invalid_request", "Corpo inválido.", 400, { requestId, headers: NO_STORE });
  }

  const mimeDeclarado = req.headers.get("content-type") ?? "";
  const nome = req.headers.get("x-expedicao-filename") ?? "";
  let resultado: ResultadoEnvioArquivo;
  try {
    resultado = await enviarArquivoBff({
      sessao,
      bytes: leitura.bytes,
      mimeDeclarado,
      nome,
      requestId,
    });
  } catch {
    return fail("internal_error", "Não foi possível armazenar o arquivo.", 500, {
      requestId,
      headers: NO_STORE,
    });
  }
  if (!resultado.ok) {
    if (resultado.status === 413) {
      return fail("payload_too_large", "Arquivo excede o limite.", 413, {
        requestId,
        headers: NO_STORE,
      });
    }
    if (resultado.status === 415) {
      return fail("unsupported_media_type", "Tipo de arquivo não permitido.", 415, {
        requestId,
        headers: NO_STORE,
      });
    }
    return fail("validation_failed", "Arquivo inválido.", 422, {
      requestId,
      headers: NO_STORE,
    });
  }
  return ok({ arquivo: resultado.arquivo }, { status: 201, requestId, headers: NO_STORE });
}
