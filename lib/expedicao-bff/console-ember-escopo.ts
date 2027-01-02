/**
 * Escopo do console Ember (flag + allowlist + 404 uniforme) compartilhado
 * entre a porta `/app/expedicao/console` e as APIs `/api/v1/expedicao/console/**`.
 *
 * Fonte única da regra: `EXPEDICAO_CONSOLE_EMBER_ENABLED` (só `true` liga) e
 * `EXPEDICAO_CONSOLE_EMBER_ORGS` (UUIDs separados por vírgula; vazio = ninguém).
 * O 404 é sempre o mesmo (`text/plain`, `Não encontrado.`, `no-store`, mesmos
 * headers de segurança), sem revelar existência da rota/console.
 */
import type { NextResponse } from "next/server";
import { NextResponse as RespostaNext } from "next/server";

import { env } from "@/lib/env";

export const CSP_CONSOLE_EMBER =
  "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'";

export const TEXTO_NAO_ENCONTRADO = "Não encontrado.";
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** Allowlist de organizações (UUIDs separados por vírgula; vazio = ninguém). */
export function allowlistConsoleEmber(valor: string | null | undefined): Set<string> {
  const out = new Set<string>();
  for (const item of (valor ?? "").split(",")) {
    const id = item.trim().toLowerCase();
    if (id && UUID_RE.test(id)) out.add(id);
  }
  return out;
}

export function portaConsoleEmberHabilitada(valor: string | null | undefined): boolean {
  return (valor ?? "").trim().toLowerCase() === "true";
}

/**
 * A organização (SEMPRE da sessão/org ativa, nunca de body/query/header) está
 * na allowlist atual? Fail-closed: org ausente/inválida/allowlist vazia → false.
 */
export function consoleEmberOrgAutorizada(orgId: string | null | undefined): boolean {
  if (!orgId) return false;
  return allowlistConsoleEmber(env.EXPEDICAO_CONSOLE_EMBER_ORGS).has(orgId.trim().toLowerCase());
}

/** 404 uniforme da porta e das APIs do console (mesmo formato/headers). */
export function respostaNaoEncontradaConsole(requestId: string, semCorpo = false): NextResponse {
  const res = new RespostaNext(semCorpo ? null : TEXTO_NAO_ENCONTRADO, {
    status: 404,
    headers: { "Content-Type": "text/plain; charset=utf-8" },
  });
  res.headers.set("Content-Security-Policy", CSP_CONSOLE_EMBER);
  res.headers.set("X-Content-Type-Options", "nosniff");
  res.headers.set("Referrer-Policy", "no-referrer");
  res.headers.set("X-Request-Id", requestId);
  res.headers.delete("Access-Control-Allow-Origin");
  res.headers.set("Cache-Control", "no-store");
  res.headers.set("Pragma", "no-cache");
  res.headers.set("Expires", "0");
  return res;
}
