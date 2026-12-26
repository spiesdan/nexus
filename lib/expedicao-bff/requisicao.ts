/**
 * Parse estrito de corpo JSON do BFF: Content-Type application/json, teto
 * rígido por bytes (`lerCorpoComTeto`) e Zod `.strict()` (campo extra como
 * `organization_id`/`company_uuid`/`role` → 422, nunca aceito).
 */
import type { NextRequest, NextResponse } from "next/server";
import type { ZodType } from "zod";

import { fail } from "@/lib/api/wrappers";

import { lerCorpoComTeto } from "./corpo";
import { NO_STORE } from "./sessao-bff";

export async function lerJsonEstrito<T>(
  req: NextRequest,
  schema: ZodType<T>,
  requestId: string,
  limiteBytes = 4096,
): Promise<{ ok: true; data: T } | { ok: false; response: NextResponse }> {
  const tipo = (req.headers.get("content-type") ?? "").split(";")[0]?.trim().toLowerCase() ?? "";
  if (tipo !== "application/json") {
    return {
      ok: false,
      response: fail("invalid_request", "Content-Type inválido.", 415, {
        requestId,
        headers: NO_STORE,
      }),
    };
  }
  const leitura = await lerCorpoComTeto(req, limiteBytes);
  if (!leitura.ok) {
    if (leitura.motivo === "muito_grande") {
      return {
        ok: false,
        response: fail("payload_too_large", "Payload excede o limite.", 413, {
          requestId,
          headers: NO_STORE,
        }),
      };
    }
    return {
      ok: false,
      response: fail("invalid_request", "Corpo inválido.", 400, {
        requestId,
        headers: NO_STORE,
      }),
    };
  }
  let bruto: unknown;
  try {
    bruto = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(leitura.bytes));
  } catch {
    return {
      ok: false,
      response: fail("invalid_request", "Body JSON inválido.", 400, {
        requestId,
        headers: NO_STORE,
      }),
    };
  }
  const parsed = schema.safeParse(bruto);
  if (!parsed.success) {
    return {
      ok: false,
      response: fail("validation_failed", "Requisição inválida.", 422, {
        requestId,
        headers: NO_STORE,
      }),
    };
  }
  return { ok: true, data: parsed.data };
}
