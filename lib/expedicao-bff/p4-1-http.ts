/**
 * Cola HTTP do BFF P4.1 F2: sessão de console + papel mínimo por ação
 * (`PAPEL_MINIMO_POR_ACAO`, decisão do servidor) e `Idempotency-Key` estável.
 */
import { createHash } from "node:crypto";
import type { NextRequest, NextResponse } from "next/server";

import { checkRateLimit } from "@/lib/ai/dispatcher/rate-limit";
import { fail } from "@/lib/api/wrappers";

import { autenticarConsole, NO_STORE } from "./console-auth";
import { papelPermitido, type AcaoP4_1 } from "./contrato-p4-1";
import type { SessaoSsoValidada } from "./sessao";
import type { ScopeSso } from "./sso";

export const IDEM_RE = /^[A-Za-z0-9._:-]{8,200}$/;

export async function autenticarConsoleComPapel(
  req: NextRequest,
  opts: {
    requestId: string;
    acao: AcaoP4_1;
    escopo: ScopeSso;
    permitirQuery?: readonly string[];
    mensagemNegado?: string;
  },
): Promise<
  | { ok: true; sessao: SessaoSsoValidada }
  | { ok: false; response: NextResponse }
> {
  const auth = await autenticarConsole(req, {
    requestId: opts.requestId,
    escopo: opts.escopo,
    ...(opts.permitirQuery ? { permitirQuery: opts.permitirQuery } : {}),
  });
  if (!auth.ok) return { ok: false, response: auth.response };
  if (!papelPermitido(auth.sessao.papel, opts.acao)) {
    return {
      ok: false,
      response: fail(
        "forbidden_role",
        opts.mensagemNegado ?? "Permissão insuficiente para esta ação.",
        403,
        { requestId: opts.requestId, headers: NO_STORE },
      ),
    };
  }
  return { ok: true, sessao: auth.sessao };
}

export function validarIdempotencyKeyP4(
  req: NextRequest,
  requestId: string,
): NextResponse | null {
  const chave = req.headers.get("idempotency-key")?.trim() ?? "";
  if (!IDEM_RE.test(chave)) {
    return fail("validation_failed", "Idempotency-Key obrigatório.", 422, {
      requestId,
      headers: NO_STORE,
    });
  }
  return null;
}

/** Teto por sessão/org para leituras que podem chamar a API Google paga (SEG-02). */
export const LIMITE_USO_CARO_POR_MINUTO = 30;

export async function limitarUsoCaroP4(input: {
  organizationId: string;
  usuarioId: string;
  acao: "enderecos" | "mapa";
  requestId: string;
}): Promise<NextResponse | null> {
  const ident = createHash("sha256")
    .update(`${input.organizationId}:${input.usuarioId}`, "utf8")
    .digest("hex")
    .slice(0, 32);
  const r = await checkRateLimit(
    `expedicao:p4:${input.acao}:${ident}`,
    LIMITE_USO_CARO_POR_MINUTO,
    60,
  );
  if (r.allowed) return null;
  return fail(
    "rate_limited",
    "Muitas requisições de mapa/endereço. Tente novamente em instantes.",
    429,
    { requestId: input.requestId, headers: { ...NO_STORE, "Retry-After": "60" } },
  );
}
