/**
 * Cola HTTP do BFF P4.1 F2: sessão de console + papel mínimo por ação
 * (`PAPEL_MINIMO_POR_ACAO`, decisão do servidor) e `Idempotency-Key` estável.
 */
import type { NextRequest, NextResponse } from "next/server";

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
