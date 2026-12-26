/**
 * POST /api/internal/expedicao/sso/exchange — troca interna da asserção SSO
 * curta Nexus→Expedição por uma sessão curta do BFF (P1, A-03, C-01/C-03).
 *
 * Regras duras:
 *  - só servidor-a-servidor: header `x-internal-secret` constante comparado em
 *    tempo constante com `EXPEDICAO_SSO_SERVICE_SECRET` (atual, mínimo 32
 *    chars) ou com `EXPEDICAO_SSO_SERVICE_SECRET_PREVIOUS` opcional durante a
 *    janela de rotação (também >= 32; nunca substitui o atual ausente/<32,
 *    que é 503 fail-closed, sem fallback INTERNAL_SECRET). Sem cookie/sessão;
 *    fica em `/api/internal/` (allowlist de borda) com auth própria na rota;
 *  - rate limit/anti-flood ANTES de conferir segredo, auditar ou ler o body:
 *    balde por hash do header apresentado + IP (quando há proxy); segredo
 *    inválido/ausente passa por balde próprio (por hash e fallback agregado
 *    de inválidos) e auditoria limitada, respondendo 429 sem body/DB/audit em
 *    excesso (funciona inclusive sem X-Forwarded-For);
 *  - o corpo é só `{ assertion }` (`.strict()`): `organization_id`,
 *    `company_uuid`, `role`, `scope` no body são rejeitados, nunca aceitos;
 *  - a asserção é validada por `validarAssercaoSso` (alg assimétrico
 *    allowlist, kid, assinatura, iss/aud/exp ≤60 s/nbf/jti/scope fechado):
 *    qualquer falha → 401 uniforme auditado, sem token e sem detalhe do motivo;
 *  - tenant/claims são conferidos contra o banco (nunca contra o body):
 *    `expedicao_conexoes` precisa estar ativa e com o mesmo `company_uuid`;
 *    `user_organizations` precisa ter membership aceita, não revogada e com
 *    papel atual mapeando para o MESMO papel+scope da asserção (papel
 *    rebaixado/removido ou claim trocado → 401);
 *  - anti-replay one-time: insert atômico do `jti` em `expedicao_sso_replay`;
 *    segundo uso (unique `jti`, inclusive concorrente) → 401 auditado;
 *  - só então emite token opaco curto (20 min) e grava só o SHA-256 em
 *    `expedicao_sso_sessoes`; o token volta apenas ao chamador de serviço,
 *    nunca é logado nem auditado; resposta com `Cache-Control: no-store`.
 */
import { createHash, randomUUID, timingSafeEqual } from "node:crypto";
import type { NextRequest, NextResponse } from "next/server";
import { z } from "zod";

import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { authRateLimited } from "@/lib/auth/rate-limit";
import { lerCorpoComTeto } from "@/lib/expedicao-bff/corpo";
import {
  AssercaoInvalidaError,
  SSO_SESSAO_TTL_SEGUNDOS,
  SsoIndisponivelError,
  gerarTokenSessao,
  hashTokenSessao,
  mapearPapelSso,
  mesmoEscopo,
  validarAssercaoSso,
} from "@/lib/expedicao-bff/sso";
import { env } from "@/lib/env";
import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "no-store" } as const;
const LIMITE_CORPO_BYTES = 16 * 1024;
const SEGREDO_MINIMO = 32;

const bodySchema = z.object({ assertion: z.string().min(20).max(8192) }).strict();

interface ConexaoRow {
  company_uuid: string;
  ativa: boolean;
}
interface MembroRow {
  role: string;
  accepted_at: string | null;
  revoked_at: string | null;
}

interface SegredosServico {
  atual: string;
  anterior: string | null;
}

/** Configuração fail-closed: atual é obrigatório (>=32); previous, se presente, também >=32. */
function segredosDeServico(): SegredosServico | null {
  const atual = env.EXPEDICAO_SSO_SERVICE_SECRET?.trim() ?? "";
  const anterior = env.EXPEDICAO_SSO_SERVICE_SECRET_PREVIOUS?.trim() ?? "";
  if (atual.length < SEGREDO_MINIMO) return null;
  if (anterior.length > 0 && anterior.length < SEGREDO_MINIMO) return null;
  return { atual, anterior: anterior.length > 0 ? anterior : null };
}

function iguaisTempoConstante(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

function segredoConfere(header: string | null, segredos: SegredosServico): boolean {
  const recebido = header?.trim() ?? "";
  if (recebido.length === 0) return false;
  // Compara com os dois candidatos sem curto-circuito dependente do segredo.
  const confereAtual = iguaisTempoConstante(segredos.atual, recebido);
  const confereAnterior = segredos.anterior
    ? iguaisTempoConstante(segredos.anterior, recebido)
    : false;
  return confereAtual || confereAnterior;
}

function hashDoCabecalho(header: string | null): string {
  return createHash("sha256")
    .update(header?.trim() || "ausente", "utf8")
    .digest("hex")
    .slice(0, 24);
}

function respostaRateLimited(requestId: string): NextResponse {
  return fail("rate_limited", "Muitas requisições.", 429, {
    requestId,
    headers: { ...NO_STORE, "Retry-After": "60" },
  });
}

export async function POST(req: NextRequest): Promise<NextResponse> {
  const requestId = randomUUID();
  const headerSegredo = req.headers.get("x-internal-secret");
  const hashHeader = hashDoCabecalho(headerSegredo);

  const segredos = segredosDeServico();
  if (!segredos) {
    logger.error("expedicao.sso.servico_indisponivel", { request_id: requestId });
    return fail("unavailable", "Troca SSO indisponível.", 503, {
      requestId,
      headers: NO_STORE,
    });
  }
  if (!segredoConfere(headerSegredo, segredos)) {
    // F-1 (segredo inválido/ausente): baldes próprios ANTES de audit/DB/body —
    // por hash do header apresentado + fallback agregado (funciona sem XFF).
    if (
      (await authRateLimited("expedicao_sso_exchange_invalid", `hdr:${hashHeader}`, {
        ip: 120,
        id: 30,
        windowSec: 60,
      })) ||
      (await authRateLimited("expedicao_sso_exchange_invalid_global", "fallback", {
        ip: 300,
        id: 120,
        windowSec: 60,
      }))
    ) {
      return respostaRateLimited(requestId);
    }
    const auditBloqueado = await authRateLimited(
      "expedicao_sso_exchange_invalid_audit",
      "invalid",
      { ip: 20, id: 10, windowSec: 60 },
    );
    if (!auditBloqueado) {
      void audit({
        action: "expedicao.sso_assertion_invalid",
        requestId,
        metadata: { motivo: "service_secret_invalido" },
      });
    }
    return fail("unauthenticated", "Credencial de serviço inválida.", 401, {
      requestId,
      headers: NO_STORE,
    });
  }

  // Segredo válido: throttle precoce só por IP (quando há proxy) antes de ler
  // o body; sem XFF o limite por chamador real (org/sub) vem após validar a
  // asserção — nunca pelo hash constante do segredo único.
  if (
    await authRateLimited("expedicao_sso_exchange_pre", null, {
      ip: 300,
      windowSec: 60,
    })
  ) {
    return respostaRateLimited(requestId);
  }

  const tipoConteudo = (req.headers.get("content-type") ?? "").split(";")[0]?.trim().toLowerCase() ?? "";
  if (tipoConteudo !== "application/json") {
    return fail("invalid_request", "Content-Type inválido.", 415, { requestId, headers: NO_STORE });
  }
  const leitura = await lerCorpoComTeto(req, LIMITE_CORPO_BYTES);
  if (!leitura.ok) {
    if (leitura.motivo === "muito_grande") {
      return fail("invalid_request", "Payload excede o limite.", 413, {
        requestId,
        headers: NO_STORE,
      });
    }
    logger.error("expedicao.sso.corpo_leitura_falhou", { request_id: requestId });
    return fail("invalid_request", "Corpo inválido.", 400, { requestId, headers: NO_STORE });
  }
  let bruto: unknown;
  try {
    bruto = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(leitura.bytes));
  } catch {
    return fail("invalid_request", "Body JSON inválido.", 400, { requestId, headers: NO_STORE });
  }
  const parsed = bodySchema.safeParse(bruto);
  if (!parsed.success) {
    return fail("validation_failed", "Requisição inválida.", 422, {
      requestId,
      headers: NO_STORE,
    });
  }

  let validada: ReturnType<typeof validarAssercaoSso>;
  try {
    validada = validarAssercaoSso(parsed.data.assertion);
  } catch (erro) {
    if (erro instanceof SsoIndisponivelError) {
      logger.error("expedicao.sso.servico_indisponivel", { request_id: requestId });
      return fail("unavailable", "Troca SSO indisponível.", 503, {
        requestId,
        headers: NO_STORE,
      });
    }
    const motivo = erro instanceof AssercaoInvalidaError ? erro.motivo : "desconhecido";
    if (
      await authRateLimited("expedicao_sso_exchange_assertion_invalid", "assertion", {
        ip: 300,
        id: 120,
        windowSec: 60,
      })
    ) {
      return respostaRateLimited(requestId);
    }
    const auditBloqueado = await authRateLimited(
      "expedicao_sso_exchange_invalid_audit",
      "invalid",
      { ip: 20, id: 10, windowSec: 60 },
    );
    if (!auditBloqueado) {
      void audit({
        action: "expedicao.sso_assertion_invalid",
        requestId,
        metadata: { motivo },
      });
    }
    return fail("unauthenticated", "Asserção inválida.", 401, { requestId, headers: NO_STORE });
  }
  const { claims, kid } = validada;

  // F-1 (chamador válido): limite por identificador REAL (org + subject da
  // asserção verificada) + IP, antes de DB/audit/sessão.
  if (
    await authRateLimited("expedicao_sso_exchange", `org:${claims.org_id}:sub:${claims.sub}`, {
      ip: 300,
      id: 120,
      windowSec: 60,
    })
  ) {
    return respostaRateLimited(requestId);
  }

  const admin = createAdminClient();

  // Company da org vem do mapa do banco (nunca do body); claim trocada → 401.
  const { data: conexaoData, error: erroConexao } = await admin
    .from("expedicao_conexoes")
    .select("company_uuid, ativa")
    .eq("organization_id", claims.org_id)
    .maybeSingle();
  if (erroConexao) {
    logger.error("expedicao.sso.conexao_lookup_error", {
      request_id: requestId,
      code: erroConexao.code,
    });
    return fail("internal_error", "Não foi possível validar a asserção.", 500, {
      requestId,
      headers: NO_STORE,
    });
  }
  const conexao = conexaoData as ConexaoRow | null;
  if (!conexao || !conexao.ativa || conexao.company_uuid !== claims.company_uuid) {
    void audit({
      action: "expedicao.sso_claim_mismatch",
      organizationId: claims.org_id,
      actorUserId: claims.sub,
      requestId,
      metadata: { motivo: "company_divergente" },
    });
    return fail("unauthenticated", "Asserção inválida.", 401, { requestId, headers: NO_STORE });
  }

  // Papel atual no banco: rebaixado/removido ou claim trocado → 401 imediato.
  const { data: membroData, error: erroMembro } = await admin
    .from("user_organizations")
    .select("role, accepted_at, revoked_at")
    .eq("user_id", claims.sub)
    .eq("organization_id", claims.org_id)
    .maybeSingle();
  if (erroMembro) {
    logger.error("expedicao.sso.membro_lookup_error", {
      request_id: requestId,
      code: erroMembro.code,
    });
    return fail("internal_error", "Não foi possível validar a asserção.", 500, {
      requestId,
      headers: NO_STORE,
    });
  }
  const membro = membroData as MembroRow | null;
  const mapeado = membro ? mapearPapelSso(membro.role) : null;
  if (
    !membro ||
    !membro.accepted_at ||
    membro.revoked_at !== null ||
    !mapeado ||
    mapeado.papel !== claims.role ||
    !mesmoEscopo(mapeado.scope, claims.scope)
  ) {
    void audit({
      action: "expedicao.sso_claim_mismatch",
      organizationId: claims.org_id,
      actorUserId: claims.sub,
      requestId,
      metadata: { motivo: "papel_ou_membro_divergente" },
    });
    return fail("unauthenticated", "Asserção inválida.", 401, { requestId, headers: NO_STORE });
  }

  // Anti-replay atômico: o unique (jti) decide a corrida; segundo uso = 401.
  const { data: replayGravado, error: erroReplay } = await admin
    .from("expedicao_sso_replay")
    .insert({
      organization_id: claims.org_id,
      jti: claims.jti,
      kid,
      subject: claims.sub,
      expira_em: new Date(claims.exp * 1000).toISOString(),
    })
    .select("id")
    .maybeSingle();
  if (erroReplay) {
    if (erroReplay.code === "23505") {
      void audit({
        action: "expedicao.sso_replay",
        organizationId: claims.org_id,
        actorUserId: claims.sub,
        requestId,
        metadata: { motivo: "jti_reutilizado" },
      });
      return fail("unauthenticated", "Asserção inválida.", 401, { requestId, headers: NO_STORE });
    }
    logger.error("expedicao.sso.replay_insert_error", {
      request_id: requestId,
      code: erroReplay.code,
    });
    return fail("internal_error", "Não foi possível validar a asserção.", 500, {
      requestId,
      headers: NO_STORE,
    });
  }
  if (!replayGravado) {
    return fail("internal_error", "Não foi possível validar a asserção.", 500, {
      requestId,
      headers: NO_STORE,
    });
  }

  const token = gerarTokenSessao();
  const expiraEmSeg = Math.floor(Date.now() / 1000) + SSO_SESSAO_TTL_SEGUNDOS;
  const expiraEmIso = new Date(expiraEmSeg * 1000).toISOString();
  const { data: sessaoData, error: erroSessao } = await admin
    .from("expedicao_sso_sessoes")
    .insert({
      organization_id: claims.org_id,
      token_hash: hashTokenSessao(token),
      user_id: claims.sub,
      papel: claims.role,
      company_uuid: claims.company_uuid,
      scope: claims.scope,
      kid,
      jti: claims.jti,
      expira_em: expiraEmIso,
    })
    .select("id")
    .maybeSingle();
  if (erroSessao || !sessaoData) {
    logger.error("expedicao.sso.sessao_insert_error", {
      request_id: requestId,
      code: erroSessao?.code ?? "sem_linha",
    });
    return fail("internal_error", "Não foi possível emitir a sessão.", 500, {
      requestId,
      headers: NO_STORE,
    });
  }

  void audit({
    action: "expedicao.sso_token_emitido",
    organizationId: claims.org_id,
    actorUserId: claims.sub,
    resourceType: "expedicao_sso_sessoes",
    resourceId: (sessaoData as { id: string }).id,
    requestId,
    metadata: {
      kid,
      papel: claims.role,
      scope: claims.scope,
      expires_in: SSO_SESSAO_TTL_SEGUNDOS,
    },
  });

  return ok(
    {
      token,
      token_type: "expedicao_sessao",
      expires_in: SSO_SESSAO_TTL_SEGUNDOS,
      expira_em: expiraEmIso,
    },
    { requestId, headers: NO_STORE },
  );
}
