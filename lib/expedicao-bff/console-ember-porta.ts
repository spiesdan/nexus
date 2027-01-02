/**
 * PORTA DO CONSOLE EMBER (`/app/expedicao/console`) — mesma origem do Nexus.
 *
 * A entrada canônica do console novo é `https://crm.billhigiene.tech/app/expedicao/console`
 * (nunca o subdomínio da zona). A porta é um route handler Node que:
 *  - fica atrás de flag + allowlist de organização (`EXPEDICAO_CONSOLE_EMBER_ENABLED`
 *    e `EXPEDICAO_CONSOLE_EMBER_ORGS`), devolvendo **404 uniforme** quando
 *    desligada, sem org autorizada, sem vínculo/papel, org inativa ou conexão
 *    `expedicao_conexoes.ativa !== true`;
 *  - exige SEMPRE sessão Nexus viva (`getUser()` via `loadAuthUser`, MFA em dia,
 *    vínculo/papel na org ativa e conexão ativa) no documento — um cookie opaco
 *    `nexus_session` ainda não expirado NUNCA basta sozinho (envelope único,
 *    decisão do dono 02/01/2027 §1-A); sem sessão Nexus → `/login?next=...`;
 *  - no GET do documento, se não houver `nexus_session` válido para o usuário/org
 *    (MFA fingerprint + revogação + expiração conferidos ao vivo), emite um novo
 *    reutilizando `console-p3.ts` (token >=256 bits, só SHA-256 no banco, cookie
 *    host-only HttpOnly/Secure/SameSite=Strict/Path=/ por 20 min — nunca Domain);
 *  - faz proxy interno somente GET/HEAD para `http://expedicao-console:4200`
 *    (rede `expedicao-bff`): `/` e caminhos sem extensão → `index.html` (SPA
 *    fallback, `no-store`); assets com hash → `public, max-age=31536000, immutable`;
 *    nunca repassa `Set-Cookie` nem headers de cache/CORS do upstream;
 *  - aplica CSP e cabeçalhos de segurança em TODAS as respostas, nega Bearer/API
 *    key (`403`), métodos diferentes de GET/HEAD (`405`) e caminho com travessia
 *    ou percent-encoding (`400`/`414`).
 *
 * Sem log de token, cookie, query, corpo ou PII. Sem migration/segredo novo.
 */
import { createHash, randomUUID, timingSafeEqual } from "node:crypto";

import type { NextRequest, NextResponse } from "next/server";
import { NextResponse as RespostaNext } from "next/server";

import { audit } from "@/lib/audit";
import { loadAuthUser, mfaEmDivida, resolveActiveOrg } from "@/lib/auth/server";
import { roleAtLeast } from "@/lib/auth/types";
import { bloqueioPorCobranca } from "@/lib/billing/gate-servidor";
import { env } from "@/lib/env";
import { createAdminClient } from "@/lib/supabase/admin";

import {
  aplicarCookieSessao,
  CONSOLE_TTL_SEGUNDOS,
  COOKIE_SESSAO_P3,
  gerarTokenSessao,
  hashTokenSessao,
  lerTokenCookie,
  tokenSessaoFormatoValido,
} from "./console-p3";
import { temFatorPendente, verificarUsuarioMfa, type ResultadoUsuarioMfa } from "./console-mfa";
import { mapearPapelSso } from "./sso";

export const PREFIXO_PORTA_CONSOLE_EMBER = "/app/expedicao/console";
export const URL_UPSTREAM_CONSOLE_EMBER = "http://expedicao-console:4200";
export const TIMEOUT_UPSTREAM_MS = 4000;
export const CSP_CONSOLE_EMBER =
  "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'";
export const CACHE_ASSET_IMUTAVEL = "public, max-age=31536000, immutable";

const MAX_CAMINHO = 512;
const MAX_SEGMENTOS = 32;
const MAX_SEGMENTO = 128;
const SEGMENTO_RE = /^[A-Za-z0-9_~@+-][A-Za-z0-9._~@+-]*$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const TEXTO_NAO_ENCONTRADO = "Não encontrado.";
const TEXTO_NAO_PERMITIDO = "Acesso negado.";
const TEXTO_METODO = "Método não permitido.";
const TEXTO_INVALIDO = "Requisição inválida.";
const TEXTO_URI_LONGA = "URI longa demais.";
const TEXTO_UPSTREAM = "Console indisponível.";
const TEXTO_SERVICO = "Serviço indisponível.";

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

export interface CaminhoConsoleValidado {
  ok: true;
  /** `true` = documento (index.html / SPA fallback); `false` = asset com extensão. */
  ehDocumento: boolean;
  /** Caminho no upstream (`/index.html` ou `/<resto>`). */
  caminhoUpstream: string;
  /** Asset com fingerprint (cache imutável). */
  assetHasheado: boolean;
}

export type ResultadoCaminhoConsole =
  | CaminhoConsoleValidado
  | { ok: false; status: 400 | 404 | 414 };

/**
 * Valida o subcaminho do console (pathname bruto + params decodificados).
 * Rejeita percent-encoding, barra invertida, controles, dot-segments,
 * segmentos vazios, caracteres fora da allowlist e excesso de tamanho.
 */
export function validarCaminhoConsole(
  pathname: string,
  params?: readonly string[],
): ResultadoCaminhoConsole {
  if (pathname.length > MAX_CAMINHO + PREFIXO_PORTA_CONSOLE_EMBER.length) {
    return { ok: false, status: 414 };
  }
  if (
    pathname.includes("%") ||
    pathname.includes("\\") ||
    /[\u0000-\u0020\u007f]/.test(pathname) ||
    pathname.includes("//")
  ) {
    return { ok: false, status: 400 };
  }
  if (
    pathname !== PREFIXO_PORTA_CONSOLE_EMBER &&
    !pathname.startsWith(`${PREFIXO_PORTA_CONSOLE_EMBER}/`)
  ) {
    return { ok: false, status: 404 };
  }

  const restoBruto = pathname.slice(PREFIXO_PORTA_CONSOLE_EMBER.length);
  if (restoBruto.length > MAX_CAMINHO) return { ok: false, status: 414 };

  const resto = restoBruto.replace(/^\//, "").replace(/\/$/, "");
  const partes = resto === "" ? [] : resto.split("/");
  if (partes.length > MAX_SEGMENTOS) return { ok: false, status: 414 };

  for (const parte of partes) {
    if (
      parte === "" ||
      parte === "." ||
      parte === ".." ||
      parte.length > MAX_SEGMENTO ||
      !SEGMENTO_RE.test(parte)
    ) {
      return { ok: false, status: parte.length > MAX_SEGMENTO ? 414 : 400 };
    }
  }

  // Os params do Next chegam decodificados: um `%2f`/`%2e%2e` pode virar
  // segmento com barra/dot e não pode escapar da validação do pathname.
  if (params) {
    if (params.length !== partes.length || params.length > MAX_SEGMENTOS) {
      return { ok: false, status: 400 };
    }
    for (let i = 0; i < params.length; i++) {
      const p = params[i] ?? "";
      if (
        p === "" ||
        p === "." ||
        p === ".." ||
        p.length > MAX_SEGMENTO ||
        p.includes("%") ||
        p.includes("/") ||
        p.includes("\\") ||
        /[\u0000-\u0020\u007f]/.test(p) ||
        p !== partes[i]
      ) {
        return { ok: false, status: p.length > MAX_SEGMENTO ? 414 : 400 };
      }
    }
  }

  if (partes.length === 0) {
    return { ok: true, ehDocumento: true, caminhoUpstream: "/index.html", assetHasheado: false };
  }

  const ultimo = partes[partes.length - 1]!;
  const temExtensao = /\.[A-Za-z0-9]+$/.test(ultimo);
  if (!temExtensao) {
    // Ember router cuida da rota no cliente; o servidor serve o index.
    return { ok: true, ehDocumento: true, caminhoUpstream: "/index.html", assetHasheado: false };
  }

  const caminhoUpstream = `/${partes.join("/")}`;
  const assetHasheado =
    partes[0] === "assets" && /-[A-Za-z0-9_-]{8,}\.[A-Za-z0-9]+$/.test(ultimo);
  return { ok: true, ehDocumento: false, caminhoUpstream, assetHasheado };
}

function iguaisSeguro(a: string, b: string): boolean {
  const ha = createHash("sha256").update(a, "utf8").digest();
  const hb = createHash("sha256").update(b, "utf8").digest();
  return timingSafeEqual(ha, hb);
}

function aplicarCabecalhosSeguranca(
  res: NextResponse,
  requestId: string,
  cache: "no-store" | "imutavel",
): void {
  res.headers.set("Content-Security-Policy", CSP_CONSOLE_EMBER);
  res.headers.set("X-Content-Type-Options", "nosniff");
  res.headers.set("Referrer-Policy", "no-referrer");
  res.headers.set("X-Request-Id", requestId);
  // Sem CORS: a porta é same-origin; nenhum Access-Control-* é emitido.
  res.headers.delete("Access-Control-Allow-Origin");
  if (cache === "imutavel") {
    res.headers.set("Cache-Control", CACHE_ASSET_IMUTAVEL);
    res.headers.delete("Pragma");
    res.headers.delete("Expires");
  } else {
    res.headers.set("Cache-Control", "no-store");
    res.headers.set("Pragma", "no-cache");
    res.headers.set("Expires", "0");
  }
}

function respostaTexto(
  status: number,
  texto: string,
  requestId: string,
  semCorpo: boolean,
  extraHeaders?: Record<string, string>,
): NextResponse {
  const res = new RespostaNext(semCorpo ? null : texto, {
    status,
    headers: { "Content-Type": "text/plain; charset=utf-8" },
  });
  aplicarCabecalhosSeguranca(res, requestId, "no-store");
  if (extraHeaders) {
    for (const [k, v] of Object.entries(extraHeaders)) res.headers.set(k, v);
  }
  return res;
}

function naoEncontrado(requestId: string, semCorpo: boolean): NextResponse {
  return respostaTexto(404, TEXTO_NAO_ENCONTRADO, requestId, semCorpo);
}

function redirecionarLogin(
  req: NextRequest,
  destino: "/login" | "/login/mfa",
  pathname: string,
  requestId: string,
): NextResponse {
  const url = new URL(destino, req.url);
  url.searchParams.set("next", pathname);
  const res = RespostaNext.redirect(url, 307);
  aplicarCabecalhosSeguranca(res, requestId, "no-store");
  return res;
}

interface SessaoAbertaRow {
  id: string;
  organization_id: string;
  user_id: string;
  expira_em: string;
  revogado_em: string | null;
  mfa_hash: string | null;
}

async function sessaoOpacaValida(
  admin: ReturnType<typeof createAdminClient>,
  token: string,
  alvo: { organizationId: string; userId: string },
  mfa: Extract<ResultadoUsuarioMfa, { ok: true }>,
): Promise<boolean> {
  if (!tokenSessaoFormatoValido(token)) return false;
  const { data, error } = await admin
    .from("expedicao_console_sessoes")
    .select("id, organization_id, user_id, expira_em, revogado_em, mfa_hash")
    .eq("token_hash", hashTokenSessao(token))
    .maybeSingle();
  if (error) return false;
  const row = data as SessaoAbertaRow | null;
  if (
    !row ||
    row.organization_id !== alvo.organizationId ||
    row.user_id !== alvo.userId ||
    row.revogado_em !== null ||
    new Date(row.expira_em).getTime() <= Date.now()
  ) {
    return false;
  }
  if (row.mfa_hash == null) return mfa.fatores.length === 0;
  return iguaisSeguro(row.mfa_hash, mfa.fingerprint);
}

async function proxyUpstream(
  metodo: "GET" | "HEAD",
  caminhoUpstream: string,
): Promise<{ ok: true; upstream: Response } | { ok: false }> {
  try {
    const upstream = await fetch(`${URL_UPSTREAM_CONSOLE_EMBER}${caminhoUpstream}`, {
      method: metodo,
      redirect: "manual",
      cache: "no-store",
      signal: AbortSignal.timeout(TIMEOUT_UPSTREAM_MS),
    });
    return { ok: true, upstream };
  } catch {
    return { ok: false };
  }
}

export interface OpcoesPortaConsoleEmber {
  /** Params decodificados da rota catch-all (`[...caminho]`); ausente na rota raiz. */
  caminho?: readonly string[];
}

/**
 * Pipeline único das rotas `GET/HEAD /app/expedicao/console` e
 * `/app/expedicao/console/[...caminho]`.
 */
export async function tratarRequisicaoPortaConsoleEmber(
  req: NextRequest,
  opcoes: OpcoesPortaConsoleEmber = {},
): Promise<NextResponse> {
  const requestId = randomUUID();
  const metodo = (req.method || "GET").toUpperCase();
  const semCorpo = metodo === "HEAD";

  try {
    // 1) Flag + allowlist global: desligada/vazia = 404 uniforme para todos.
    const habilitada = portaConsoleEmberHabilitada(env.EXPEDICAO_CONSOLE_EMBER_ENABLED);
    const allowlist = allowlistConsoleEmber(env.EXPEDICAO_CONSOLE_EMBER_ORGS);
    if (!habilitada || allowlist.size === 0) {
      return naoEncontrado(requestId, semCorpo);
    }

    // 2) Só GET/HEAD atravessam.
    if (metodo !== "GET" && metodo !== "HEAD") {
      return respostaTexto(405, TEXTO_METODO, requestId, false, { Allow: "GET, HEAD" });
    }

    // 3) Caminho seguro: travessia/encoded/limites antes de qualquer auth/proxy.
    const validado = validarCaminhoConsole(req.nextUrl.pathname, opcoes.caminho);
    if (!validado.ok) {
      const texto =
        validado.status === 414
          ? TEXTO_URI_LONGA
          : validado.status === 404
            ? TEXTO_NAO_ENCONTRADO
            : TEXTO_INVALIDO;
      return respostaTexto(validado.status, texto, requestId, semCorpo);
    }

    // 4) Bearer/API key em rota de página do console: 403 (nunca autentica).
    if ((req.headers.get("authorization") ?? "").trim().length > 0) {
      return respostaTexto(403, TEXTO_NAO_PERMITIDO, requestId, semCorpo);
    }

    // 5) Envelope único: SEMPRE exige sessão Nexus viva (getUser via
    //    loadAuthUser). Cookie opaco nexus_session sozinho nunca abre a porta.
    const usuario = await loadAuthUser();
    if (!usuario) {
      return redirecionarLogin(req, "/login", req.nextUrl.pathname, requestId);
    }
    if (await mfaEmDivida()) {
      return redirecionarLogin(req, "/login/mfa", req.nextUrl.pathname, requestId);
    }

    const org = await resolveActiveOrg(usuario);
    if (!org) return naoEncontrado(requestId, semCorpo);

    const vinculo = usuario.organizations.find((o) => o.organization_id === org.orgId);
    const estadoOrg = vinculo?.status ?? null;
    if (
      !vinculo ||
      estadoOrg === "suspended" ||
      estadoOrg === "canceled" ||
      estadoOrg === "cancelled"
    ) {
      return naoEncontrado(requestId, semCorpo);
    }

    if (!allowlist.has(org.orgId.trim().toLowerCase())) {
      return naoEncontrado(requestId, semCorpo);
    }

    if (await bloqueioPorCobranca(org.orgId, req.nextUrl.pathname)) {
      return naoEncontrado(requestId, semCorpo);
    }

    const admin = createAdminClient();
    const [membroRes, conexaoRes, mfa] = await Promise.all([
      admin
        .from("user_organizations")
        .select("role, accepted_at, revoked_at")
        .eq("organization_id", org.orgId)
        .eq("user_id", usuario.id)
        .maybeSingle(),
      admin
        .from("expedicao_conexoes")
        .select("ativa")
        .eq("organization_id", org.orgId)
        .maybeSingle(),
      verificarUsuarioMfa(admin, usuario.id),
    ]);

    const membro = membroRes.error
      ? null
      : (membroRes.data as { role: string; accepted_at: string | null; revoked_at: string | null } | null);
    if (!membro || !membro.accepted_at || membro.revoked_at !== null) {
      return naoEncontrado(requestId, semCorpo);
    }
    if (!roleAtLeast(membro.role, "viewer") || !mapearPapelSso(membro.role)) {
      return naoEncontrado(requestId, semCorpo);
    }

    const conexao = conexaoRes.error
      ? null
      : (conexaoRes.data as { ativa: boolean | null } | null);
    if (!conexao || conexao.ativa !== true) {
      return naoEncontrado(requestId, semCorpo);
    }

    if (!mfa.ok) {
      if (mfa.kind === "indisponivel") {
        return respostaTexto(503, TEXTO_SERVICO, requestId, semCorpo);
      }
      return redirecionarLogin(req, "/login", req.nextUrl.pathname, requestId);
    }
    if (temFatorPendente(mfa.fatores)) {
      return redirecionarLogin(req, "/login/mfa", req.nextUrl.pathname, requestId);
    }

    // 6) Sessão opaca: só no GET do documento. Se já houver cookie válido para
    //    este usuário/org (e MFA fingerprint atual), reusa; senão emite/renova.
    let emitir: { token: string; expiraEm: string } | null = null;
    if (metodo === "GET" && validado.ehDocumento) {
      const tokenAtual = lerTokenCookie(req);
      const valida = await sessaoOpacaValida(
        admin,
        tokenAtual,
        { organizationId: org.orgId, userId: usuario.id },
        mfa,
      );
      if (!valida) {
        emitir = {
          token: gerarTokenSessao(),
          expiraEm: new Date(Date.now() + CONSOLE_TTL_SEGUNDOS * 1000).toISOString(),
        };
      }
    }

    // 7) Proxy interno (sem encaminhar cookie/Authorization do cliente).
    const respostaUpstream = await proxyUpstream(metodo === "HEAD" ? "HEAD" : "GET", validado.caminhoUpstream);
    if (!respostaUpstream.ok) {
      return respostaTexto(502, TEXTO_UPSTREAM, requestId, semCorpo);
    }
    const upstream = respostaUpstream.upstream;
    if (upstream.status < 200 || upstream.status >= 300) {
      if (upstream.status === 404) return naoEncontrado(requestId, semCorpo);
      return respostaTexto(502, TEXTO_UPSTREAM, requestId, semCorpo);
    }

    let corpo: ArrayBuffer | null = null;
    if (metodo === "GET") {
      try {
        corpo = await upstream.arrayBuffer();
      } catch {
        return respostaTexto(502, TEXTO_UPSTREAM, requestId, semCorpo);
      }
    }

    // Emite a sessão opaca só depois do upstream 2xx: erro de console não
    // polui expedicao_console_sessoes nem devolve cookie.
    if (emitir) {
      const inserido = await admin.from("expedicao_console_sessoes").insert({
        organization_id: org.orgId,
        user_id: usuario.id,
        token_hash: hashTokenSessao(emitir.token),
        expira_em: emitir.expiraEm,
        mfa_hash: mfa.fingerprint,
      });
      if (inserido.error) {
        return respostaTexto(503, TEXTO_SERVICO, requestId, semCorpo);
      }
      // Log universal da emissão da sessão (sem token/PII; audit é best-effort
      // para não derrubar a navegação se o gravador de auditoria falhar).
      await audit({
        action: "expedicao.console_ember_sessao_emitida",
        actorUserId: usuario.id,
        organizationId: org.orgId,
        requestId,
        metadata: { via: "porta_console_ember" },
      }).catch(() => undefined);
    }

    const contentTypeUpstream = upstream.headers.get("content-type");
    const contentType =
      contentTypeUpstream && contentTypeUpstream.trim().length > 0
        ? contentTypeUpstream
        : validado.ehDocumento
          ? "text/html; charset=utf-8"
          : "application/octet-stream";

    const res = new RespostaNext(semCorpo ? null : corpo, { status: 200 });
    res.headers.set("Content-Type", contentType);
    aplicarCabecalhosSeguranca(
      res,
      requestId,
      !validado.ehDocumento && validado.assetHasheado ? "imutavel" : "no-store",
    );
    // Nenhum Set-Cookie do upstream é copiado; só o nosso cookie host-only.
    if (emitir) aplicarCookieSessao(res, emitir.token, emitir.expiraEm);
    return res;
  } catch {
    // Fail-closed sem vazar detalhe/token/PII; headers de segurança sempre.
    return respostaTexto(503, TEXTO_SERVICO, requestId, semCorpo);
  }
}

/** Exporta o nome do cookie para testes/docs sem duplicar a string. */
export const COOKIE_PORTA_CONSOLE_EMBER = COOKIE_SESSAO_P3;
