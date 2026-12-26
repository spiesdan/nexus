/**
 * POST /api/v1/expedicao/webhooks/fleetbase/[rota] — ingress dedicado de
 * webhooks da zona Expedição (P1, C-05).
 *
 * Regras duras:
 *  - sem cookie/sessão (allowlist pública própria em `lib/auth/public-paths.ts`),
 *    auth é a assinatura HMAC do corpo bruto com o segredo do endpoint;
 *  - a organização vem SEMPRE do endpoint resolvido pelo hash do token opaco
 *    da rota — nunca de `company_uuid`/`organization_id` do payload;
 *  - só `X-Fleetbase-Signature` (`t`, `v1`); o header legado `Signature` é
 *    ignorado; timestamp fora de ±300 s → 401; forjado/segredo errado → 401;
 *  - inbox idempotente `(organization_id, event_id)`: mesmo id + mesmo hash =
 *    replay 200 sem efeito; mesmo id + hash diferente = conflito auditado e
 *    descartado (200, sem efeito);
 *  - resposta uniforme 404 para rota inativa/inexistente; 401 uniforme para
 *    qualquer falha de assinatura; payload limitado; `Cache-Control: no-store`.
 */
import { randomUUID } from "node:crypto";
import type { NextRequest, NextResponse } from "next/server";

import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { authRateLimited } from "@/lib/auth/rate-limit";
import { lerCorpoComTeto } from "@/lib/expedicao-bff/corpo";
import { decifrarSegredo, deBytea } from "@/lib/expedicao-bff/cripto";
import {
  decidirEventoRepetido,
  hashDoCorpo,
  hashDoTokenRota,
  lerEnvelopeEvento,
  LIMITE_CORPO_BYTES,
  verificarAssinaturaFleetbase,
} from "@/lib/expedicao-bff/webhook";
import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

interface EndpointRow {
  id: string;
  organization_id: string;
  ativo: boolean;
  segredo_cifrado: unknown;
  segredo_iv: unknown;
  segredo_tag: unknown;
  segredo_kid: string;
}

interface RouteCtx {
  params: Promise<{ rota: string }>;
}

const NO_STORE = { "Cache-Control": "no-store" } as const;

export async function POST(req: NextRequest, ctx: RouteCtx): Promise<NextResponse> {
  const requestId = randomUUID();
  const { rota } = await ctx.params;
  if (!rota || rota.length < 20 || rota.length > 200) {
    return fail("not_found", "Endpoint não encontrado.", 404, { requestId, headers: NO_STORE });
  }
  const rotaHash = hashDoTokenRota(rota);

  // Rate limit por IP e por rota (o token da rota é hasheado; nunca vai para chave de bucket).
  if (
    await authRateLimited("expedicao_webhook", `rota:${rotaHash.slice(0, 24)}`, {
      ip: 300,
      id: 120,
      windowSec: 60,
    })
  ) {
    return fail("rate_limited", "Muitas requisições.", 429, {
      requestId,
      headers: { ...NO_STORE, "Retry-After": "60" },
    });
  }

  const admin = createAdminClient();
  const { data: endpointData, error: erroEndpoint } = await admin
    .from("expedicao_webhook_endpoints")
    .select("id, organization_id, ativo, segredo_cifrado, segredo_iv, segredo_tag, segredo_kid")
    .eq("rota_token_hash", rotaHash)
    .maybeSingle();
  if (erroEndpoint) {
    logger.error("expedicao.webhook.endpoint_lookup_error", { request_id: requestId });
    return fail("internal_error", "Não foi possível processar o evento.", 500, { requestId, headers: NO_STORE });
  }
  const endpoint = endpointData as EndpointRow | null;
  if (!endpoint || !endpoint.ativo) {
    return fail("not_found", "Endpoint não encontrado.", 404, { requestId, headers: NO_STORE });
  }
  const organizationId = endpoint.organization_id;

  // Company da org vem do mapa de conexão (nunca do payload) e precisa existir:
  // sem mapa não há company válida para receber o evento → 404 uniforme, sem
  // criação implícita de org/company.
  const { data: conexaoData, error: erroConexao } = await admin
    .from("expedicao_conexoes")
    .select("company_uuid")
    .eq("organization_id", organizationId)
    .maybeSingle();
  if (erroConexao) {
    logger.error("expedicao.webhook.conexao_lookup_error", { request_id: requestId });
    return fail("internal_error", "Não foi possível processar o evento.", 500, { requestId, headers: NO_STORE });
  }
  const companyUuid = (conexaoData as { company_uuid?: string } | null)?.company_uuid ?? null;
  if (!companyUuid) {
    return fail("not_found", "Endpoint não encontrado.", 404, { requestId, headers: NO_STORE });
  }

  const tipoConteudo = (req.headers.get("content-type") ?? "").split(";")[0]?.trim().toLowerCase() ?? "";
  if (tipoConteudo !== "application/json") {
    return fail("invalid_request", "Content-Type inválido.", 415, { requestId, headers: NO_STORE });
  }

  // F-1: precheck de Content-Length + leitura por stream com teto, devolvendo os
  // bytes brutos para HMAC/hash (sem round-trip UTF-8).
  const leitura = await lerCorpoComTeto(req, LIMITE_CORPO_BYTES);
  if (!leitura.ok) {
    if (leitura.motivo === "muito_grande") {
      return fail("invalid_request", "Payload excede o limite.", 413, {
        requestId,
        headers: NO_STORE,
      });
    }
    logger.error("expedicao.webhook.corpo_leitura_falhou", { request_id: requestId });
    return fail("invalid_request", "Corpo inválido.", 400, { requestId, headers: NO_STORE });
  }
  const corpo = leitura.bytes;

  const cabecalho = req.headers.get("x-fleetbase-signature");
  let segredo: string;
  try {
    segredo = decifrarSegredo(
      deBytea({
        cifrado: endpoint.segredo_cifrado,
        iv: endpoint.segredo_iv,
        tag: endpoint.segredo_tag,
        kid: endpoint.segredo_kid,
      }),
      organizationId,
    );
  } catch {
    // Cifra indisponível/chave errada: falha fechada sem detalhar ao cliente.
    logger.error("expedicao.webhook.segredo_indisponivel", {
      request_id: requestId,
      organization_id: organizationId,
      endpoint_id: endpoint.id,
    });
    return fail("internal_error", "Ingress indisponível.", 503, { requestId, headers: NO_STORE });
  }

  const verificacao = verificarAssinaturaFleetbase({ cabecalho, corpo, segredo });
  if (!verificacao.ok) {
    void audit({
      action: "expedicao.webhook_invalid_signature",
      organizationId,
      resourceType: "expedicao_webhook_endpoints",
      resourceId: endpoint.id,
      requestId,
      metadata: { motivo: verificacao.motivo },
    });
    return fail("unauthenticated", "Assinatura inválida.", 401, { requestId, headers: NO_STORE });
  }

  const envelope = lerEnvelopeEvento(corpo);
  if (!envelope.ok) {
    return fail("invalid_request", "Evento inválido.", 400, { requestId, headers: NO_STORE });
  }
  const { id: eventId, event: eventType, companyUuid: companyDoCorpo } = envelope.evento;
  if (companyDoCorpo && companyDoCorpo !== companyUuid) {
    // Payload tentando apontar para outra company: rejeita e audita, zero efeito.
    void audit({
      action: "expedicao.webhook_divergencia_empresa",
      organizationId,
      resourceType: "expedicao_webhook_endpoints",
      resourceId: endpoint.id,
      requestId,
      metadata: { event_type: eventType, motivo: "company_uuid_divergente" },
    });
    return fail("unauthenticated", "Assinatura inválida.", 401, { requestId, headers: NO_STORE });
  }
  const payloadHash = hashDoCorpo(corpo);

  const { data: gravado, error: erroInsert } = await admin
    .from("expedicao_webhook_inbox")
    .insert({
      organization_id: organizationId,
      endpoint_id: endpoint.id,
      event_id: eventId,
      event_type: eventType,
      payload_hash: payloadHash,
    })
    .select("id")
    .maybeSingle();

  if (erroInsert) {
    if (erroInsert.code !== "23505") {
      logger.error("expedicao.webhook.inbox_insert_error", {
        request_id: requestId,
        code: erroInsert.code,
      });
      return fail("internal_error", "Não foi possível registrar o evento.", 500, {
        requestId,
        headers: NO_STORE,
      });
    }
    // F-2: 23505 só é replay/conflito se a linha original for PROVADA pelo
    // select (mesma org+event_id). Erro de leitura ou linha nula → 500, nunca
    // um "replay" por ausência.
    const { data: existente, error: erroSelect } = await admin
      .from("expedicao_webhook_inbox")
      .select("id, payload_hash")
      .eq("organization_id", organizationId)
      .eq("event_id", eventId)
      .maybeSingle();
    if (erroSelect) {
      logger.error("expedicao.webhook.inbox_reconcile_error", {
        request_id: requestId,
        code: erroSelect.code,
      });
      return fail("internal_error", "Não foi possível registrar o evento.", 500, {
        requestId,
        headers: NO_STORE,
      });
    }
    const linha = existente as { id: string; payload_hash: string } | null;
    if (!linha) {
      logger.error("expedicao.webhook.inbox_reconcile_missing", { request_id: requestId });
      return fail("internal_error", "Não foi possível registrar o evento.", 500, {
        requestId,
        headers: NO_STORE,
      });
    }
    const decisao = decidirEventoRepetido({
      hashExistente: linha.payload_hash,
      hashRecebido: payloadHash,
    });
    if (decisao === "conflito") {
      void audit({
        action: "expedicao.webhook_conflito",
        organizationId,
        resourceType: "expedicao_webhook_inbox",
        resourceId: linha.id,
        requestId,
        metadata: { event_type: eventType, motivo: "mesmo_event_id_payload_diferente" },
      });
    }
    return ok({ duplicado: true, conflito: decisao === "conflito" }, { requestId, headers: NO_STORE });
  }
  if (!gravado) {
    return fail("internal_error", "Não foi possível registrar o evento.", 500, {
      requestId,
      headers: NO_STORE,
    });
  }

  void audit({
    action: "expedicao.webhook_recebido",
    organizationId,
    resourceType: "expedicao_webhook_inbox",
    resourceId: (gravado as { id: string }).id,
    requestId,
    metadata: { event_type: eventType },
  });

  return ok({ recebido: true, duplicado: false }, { requestId, headers: NO_STORE });
}

// F-6/ADV-WH-11: o ingress só aceita POST; métodos de leitura/remoção respondem
// 405 explícito (sem efeito, sem cache, Allow: POST).
function metodoNaoPermitido(): NextResponse {
  return fail("method_not_allowed", "Método não permitido.", 405, {
    requestId: randomUUID(),
    headers: { ...NO_STORE, Allow: "POST" },
  });
}

export function GET(): NextResponse {
  return metodoNaoPermitido();
}
export function DELETE(): NextResponse {
  return metodoNaoPermitido();
}
export function PUT(): NextResponse {
  return metodoNaoPermitido();
}
export function PATCH(): NextResponse {
  return metodoNaoPermitido();
}
