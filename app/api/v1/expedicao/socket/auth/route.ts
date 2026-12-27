/**
 * GET /api/v1/expedicao/socket/auth — token curto do SocketCluster da zona
 * para a sessão de console (G2 SOCK).
 *
 * O JWT HS256 (5 min) é cunhado só no servidor com a chave do SocketCluster
 * (`EXPEDICAO_SOCKET_AUTH_KEY` ou `SOCKETCLUSTER_AUTH_KEY`, >=32 chars), preso
 * à company da sessão (`cid`), com `kind=api`, sem `adm` e com os escopos do
 * papel. Sem chave configurada → 503 fail-closed. Resposta `no-store`; o token
 * nunca é logado nem auditado.
 *
 * LIC-03/rótulo branco: `iss: "fleetbase-api"` e `aud: "fleetbase-socket"` NÃO
 * são marca visível — são os valores fixos que o validador de claims do
 * SocketCluster da zona exige (`socket/lib/rules.js`: TOKEN_ISSUER /
 * TOKEN_AUDIENCE; qualquer outro valor é recusado com `bad_iss`/`bad_aud`).
 * O token só trafega no corpo JSON autenticado da sessão de console; a
 * resposta não exibe nome/logo de terceiro.
 */
import { createHmac, randomUUID } from "node:crypto";

import type { NextRequest } from "next/server";

import { fail, ok } from "@/lib/api/wrappers";
import { autenticarConsole, NO_STORE } from "@/lib/expedicao-bff/console-auth";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const TTL_SEGUNDOS = 300;

function b64url(valor: Buffer | string): string {
  return Buffer.from(valor).toString("base64url");
}

function chaveSocket(): string {
  const propria = (process.env.EXPEDICAO_SOCKET_AUTH_KEY ?? "").trim();
  if (propria) return propria;
  return (process.env.SOCKETCLUSTER_AUTH_KEY ?? "").trim();
}

export async function GET(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  const auth = await autenticarConsole(req, { requestId, escopo: "expedicao:read" });
  if (!auth.ok) return auth.response;
  const { sessao } = auth;

  const chave = chaveSocket();
  if (chave.length < 32) {
    return fail("unavailable", "Socket da Expedição indisponível.", 503, {
      requestId,
      headers: NO_STORE,
    });
  }

  const agora = Math.floor(Date.now() / 1000);
  const claims = {
    iss: "fleetbase-api",
    aud: "fleetbase-socket",
    jti: randomUUID(),
    sub: sessao.userId,
    kind: "api",
    iat: agora,
    nbf: agora,
    exp: agora + TTL_SEGUNDOS,
    env: "live",
    ids: [],
    adm: false,
    cid: sessao.companyUuid,
    scp: sessao.scope,
  };
  const header = b64url(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const payload = b64url(JSON.stringify(claims));
  const assinatura = createHmac("sha256", chave).update(`${header}.${payload}`).digest("base64url");
  return ok(
    { token: `${header}.${payload}.${assinatura}`, expires_in: TTL_SEGUNDOS },
    { requestId, headers: NO_STORE },
  );
}
