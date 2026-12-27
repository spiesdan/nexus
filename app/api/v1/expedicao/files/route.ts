/**
 * POST /api/v1/expedicao/files — upload de prova/documento pelo console
 * (G2 P2+, arquivos_provas; legado do BFF v2).
 *
 * Aceita `multipart/form-data` (campo `file`, como o console envia) ou bytes
 * brutos com `Content-Type` + `X-Expedicao-Filename` (mesmo contrato do BFF
 * v2). Regras C-04: allowlist jpeg/png/webp/pdf, magic bytes, 8 MiB, nome
 * sanitizado, remoção de EXIF/GPS, bucket PRIVADO `expedicao-provas`. Campo
 * `disk` diferente de `private` → 422; `?disk=`/`X-Expedicao-Disk` não mudam
 * o destino (sempre privado). Resposta 201 com metadados, nunca o conteúdo.
 */
import { randomUUID } from "node:crypto";

import type { NextRequest } from "next/server";

import { fail, ok } from "@/lib/api/wrappers";
import { enviarArquivoBff } from "@/lib/expedicao-bff/arquivos";
import { LIMITE_ARQUIVO_BYTES } from "@/lib/expedicao-bff/arquivo-seguro";
import { autenticarConsole, NO_STORE } from "@/lib/expedicao-bff/console-auth";
import { lerCorpoComTeto } from "@/lib/expedicao-bff/corpo";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

interface ParteMultipart {
  nome: string | null;
  filename: string | null;
  contentType: string | null;
  bytes: Buffer;
}

function parseMultipart(
  buf: Buffer,
  contentType: string,
): { ok: true; partes: ParteMultipart[] } | { ok: false } {
  const m = /boundary=(?:"([^"]+)"|([^;]+))/i.exec(contentType);
  const boundary = (m?.[1] ?? m?.[2] ?? "").trim();
  if (!boundary || boundary.length > 70) return { ok: false };
  const texto = buf.toString("latin1");
  const segmentos = texto.split(`--${boundary}`);
  if (segmentos.length < 3) return { ok: false };
  const partes: ParteMultipart[] = [];
  for (let i = 1; i < segmentos.length; i += 1) {
    let seg = segmentos[i] ?? "";
    if (seg.startsWith("--")) break;
    if (seg.startsWith("\r\n")) seg = seg.slice(2);
    else if (seg.startsWith("\n")) seg = seg.slice(1);
    if (seg.endsWith("\r\n")) seg = seg.slice(0, -2);
    else if (seg.endsWith("\n")) seg = seg.slice(0, -1);
    const idx = seg.indexOf("\r\n\r\n");
    if (idx < 0) continue;
    const cab = seg.slice(0, idx);
    const corpo = seg.slice(idx + 4);
    const headers = new Map<string, string>();
    for (const linha of cab.split(/\r?\n/)) {
      const p = linha.indexOf(":");
      if (p > 0) headers.set(linha.slice(0, p).trim().toLowerCase(), linha.slice(p + 1).trim());
    }
    const disp = headers.get("content-disposition") ?? "";
    partes.push({
      nome: /\bname="([^"]*)"/i.exec(disp)?.[1] ?? null,
      filename: /\bfilename="([^"]*)"/i.exec(disp)?.[1] ?? null,
      contentType: headers.get("content-type") ?? null,
      bytes: Buffer.from(corpo, "latin1"),
    });
  }
  if (partes.length === 0) return { ok: false };
  return { ok: true, partes };
}

export async function POST(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  const auth = await autenticarConsole(req, { requestId, escopo: "expedicao:write" });
  if (!auth.ok) return auth.response;
  const { sessao } = auth;

  const tipoBruto = (req.headers.get("content-type") ?? "").split(";")[0]?.trim().toLowerCase() ?? "";
  const ehMultipart = tipoBruto === "multipart/form-data";
  const teto = ehMultipart ? LIMITE_ARQUIVO_BYTES + 128 * 1024 : LIMITE_ARQUIVO_BYTES;
  const leitura = await lerCorpoComTeto(req, teto);
  if (!leitura.ok) {
    if (leitura.motivo === "muito_grande") {
      return fail("payload_too_large", "Arquivo excede o limite.", 413, {
        requestId,
        headers: NO_STORE,
      });
    }
    return fail("invalid_request", "Corpo inválido.", 400, { requestId, headers: NO_STORE });
  }

  let bytes: Buffer;
  let mimeDeclarado: string;
  let nome: string;
  if (ehMultipart) {
    const parsed = parseMultipart(leitura.bytes, req.headers.get("content-type") ?? "");
    if (!parsed.ok) {
      return fail("invalid_request", "Multipart inválido.", 400, { requestId, headers: NO_STORE });
    }
    const campoDisk = parsed.partes.find((p) => p.nome === "disk");
    if (campoDisk) {
      const valor = campoDisk.bytes.toString("utf8").trim().toLowerCase();
      if (valor !== "private") {
        return fail("validation_failed", "Disco público não é permitido.", 422, {
          requestId,
          headers: NO_STORE,
        });
      }
    }
    const arquivo =
      parsed.partes.find((p) => p.nome === "file" && p.filename !== null) ??
      parsed.partes.find((p) => p.filename !== null);
    if (!arquivo) {
      return fail("invalid_request", "Arquivo ausente.", 400, { requestId, headers: NO_STORE });
    }
    bytes = arquivo.bytes;
    mimeDeclarado = arquivo.contentType ?? "application/octet-stream";
    nome = arquivo.filename ?? req.headers.get("x-expedicao-filename") ?? "";
  } else {
    bytes = leitura.bytes;
    mimeDeclarado = tipoBruto;
    nome = req.headers.get("x-expedicao-filename") ?? "";
  }

  try {
    const resultado = await enviarArquivoBff({
      sessao,
      bytes,
      mimeDeclarado,
      nome,
      requestId,
    });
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
  } catch {
    return fail("internal_error", "Não foi possível armazenar o arquivo.", 500, {
      requestId,
      headers: NO_STORE,
    });
  }
}
