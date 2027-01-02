/**
 * POST /api/v1/expedicao/console/logout — P3.1a.
 * Exige Origin exato e, quando há sessão, CSRF por sessão antes de qualquer
 * efeito; revoga a linha e limpa o cookie com os mesmos atributos. Idempotente
 * e sem revelar se a sessão existia. A linha é localizada pelo token_hash
 * (organization_id não vem do request; o revogado_em vale só para a linha).
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { env } from "@/lib/env";
import {
  portaConsoleEmberHabilitada,
  respostaNaoEncontradaConsole,
} from "@/lib/expedicao-bff/console-ember-escopo";
import {
  limparCookieSessao,
  lerTokenCookie,
  NO_STORE_P3,
  origemExataConsole,
  requestTemTenantOuQueryLivre,
  respostaTenantInvalido,
  tokenSessaoFormatoValido,
  validarCsrfSessao,
  hashTokenSessao,
} from "@/lib/expedicao-bff/console-p3";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  // Flag do console Ember desligada → 404 uniforme (mesmo formato da porta),
  // sem efeito. Ligada, o logout segue idempotente como antes: revoga a
  // própria linha pelo token e limpa o cookie, sem depender da allowlist
  // (sair é sempre permitido e não vaza dado).
  if (!portaConsoleEmberHabilitada(env.EXPEDICAO_CONSOLE_EMBER_ENABLED)) {
    return respostaNaoEncontradaConsole(requestId);
  }
  if (requestTemTenantOuQueryLivre(req)) return respostaTenantInvalido(requestId);
  const origem = origemExataConsole(req, requestId);
  if (!origem.ok) return origem.response;

  const token = lerTokenCookie(req);
  const temToken = tokenSessaoFormatoValido(token);
  if (temToken) {
    const csrf = validarCsrfSessao(req, token, requestId);
    if (!csrf.ok) return csrf.response;
  }

  if (temToken) {
    const admin = createAdminClient();
    const { error } = await admin
      .from("expedicao_console_sessoes")
      .update({ revogado_em: new Date().toISOString(), revogado_motivo: "logout" })
      .eq("token_hash", hashTokenSessao(token))
      .is("revogado_em", null);
    if (error) {
      await audit({
        action: "expedicao.console_logout_falhou",
        requestId,
        metadata: { motivo: "erro_revogacao" },
      });
    }
  }

  const res = ok({ ok: true }, { requestId, headers: NO_STORE_P3 });
  limparCookieSessao(res);
  return res;
}
