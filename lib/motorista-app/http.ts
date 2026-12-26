/**
 * HTTP do namespace `/api/v1/motorista-app/*`: envelope canônico do Nexus,
 * `Cache-Control: no-store` sempre, leitura de JSON com teto e IP confiável.
 *
 * O app AGPL fala só este namespace; nenhum formato Fleetbase (`errors[]`) é
 * produzido no servidor — o fork adapta o adapter para `{ data }` / `{ error }`.
 */
import { createHash } from "node:crypto";
import type { NextResponse } from "next/server";

import { fail, ok, type ApiSuccess } from "@/lib/api/wrappers";

export const NO_STORE = "no-store";

export function okApp<T>(
  data: T,
  opts: {
    status?: 200 | 201 | 204 | 503;
    meta?: ApiSuccess<unknown>["meta"];
    requestId?: string;
    headers?: Record<string, string>;
  } = {},
): NextResponse<ApiSuccess<T>> {
  const res = ok(data, opts);
  res.headers.set("Cache-Control", NO_STORE);
  return res;
}

export function failApp(
  code: string,
  message: string,
  status: number,
  opts: { details?: unknown; requestId?: string; headers?: Record<string, string> } = {},
): NextResponse {
  const res = fail(code, message, status, opts);
  res.headers.set("Cache-Control", NO_STORE);
  return res;
}

export type JsonLimitado<T = unknown> =
  | { ok: true; data: T }
  | { ok: false; status: number; code: string; message: string };

export async function lerJsonLimitado<T = unknown>(
  req: Request,
  maxBytes: number,
): Promise<JsonLimitado<T>> {
  const declarado = req.headers.get("content-length");
  if (declarado && Number.isFinite(Number(declarado)) && Number(declarado) > maxBytes) {
    return {
      ok: false,
      status: 413,
      code: "payload_too_large",
      message: "Corpo da requisição muito grande.",
    };
  }
  const texto = await req.text().catch(() => null);
  if (texto === null) {
    return { ok: false, status: 422, code: "validation_failed", message: "Corpo JSON obrigatório." };
  }
  if (texto.length > maxBytes) {
    return {
      ok: false,
      status: 413,
      code: "payload_too_large",
      message: "Corpo da requisição muito grande.",
    };
  }
  if (!texto.trim()) {
    return { ok: false, status: 422, code: "validation_failed", message: "Corpo JSON obrigatório." };
  }
  try {
    return { ok: true, data: JSON.parse(texto) as T };
  } catch {
    return { ok: false, status: 400, code: "invalid_json", message: "JSON inválido." };
  }
}

export function ipDaRequisicao(req: Request): string | null {
  const encaminhado = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  if (encaminhado) return encaminhado;
  return req.headers.get("x-real-ip")?.trim() || null;
}

export function hashDeIp(ip: string | null): string {
  return createHash("sha256").update(ip ?? "sem-ip").digest("hex").slice(0, 32);
}

export function userAgentDaRequisicao(req: Request): string | null {
  return req.headers.get("user-agent")?.slice(0, 500) ?? null;
}
