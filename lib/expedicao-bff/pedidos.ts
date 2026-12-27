/**
 * Consumo real do BFF de domínio para ordens (P1, A-03b + C-08):
 *  - `buscarPedidoBff` obtém (ou reutiliza) o token curto Fleetbase só no
 *    servidor, chama a zona pela origem validada (IP fixado/TLS/sem redirect)
 *    e devolve o pedido SANITIZADO — token/segredo nunca saem na resposta;
 *    recurso de outra company (404/403 da zona ou `company_uuid` divergente)
 *    vira `null` para 404 uniforme;
 *  - `publicarPedidoBff` passa primeiro pelo gate fail-closed (complemento
 *    Nexus), assina grant curto e só então chama a publicação da zona, com
 *    idempotência em `expedicao_outbox` (replay devolve o mesmo resultado,
 *    sem segundo efeito).
 */
import { z } from "zod";

import { audit } from "@/lib/audit";
import { createAdminClient } from "@/lib/supabase/admin";

import {
  carregarConexaoOrg,
  ClienteZonaIndisponivelError,
  ClienteZonaRespostaInvalidaError,
  criarClienteZona,
  origemDaConexao,
  type TransporteZona,
} from "./cliente-zona";
import {
  assinarAutorizacaoGate,
  avaliarGatePublicacao,
  GateIndisponivelError,
  verificarComplementoGateHttp,
  type PendenciaPublicacao,
  type VerificadorComplementoGate,
} from "./gate-publicacao";
import type { SessaoSsoValidada } from "./sessao";
import {
  obterTokenFleetbase,
  TokenFleetbaseIndisponivelError,
  TokenFleetbaseNaoAutorizadoError,
} from "./token-fleetbase";

export class PedidoIndisponivelError extends Error {
  constructor(message = "Ordens da Expedição indisponíveis.") {
    super(message);
    this.name = "PedidoIndisponivelError";
  }
}

const ORDER_ID_RE = /^[A-Za-z0-9_-]{1,120}$/;

export function orderIdValido(orderId: string): boolean {
  return typeof orderId === "string" && ORDER_ID_RE.test(orderId);
}

const CHAVES_SENSIVEIS = new Set([
  "token",
  "access_token",
  "refresh_token",
  "api_key",
  "apikey",
  "secret",
  "password",
  "senha",
  "authorization",
  "credential",
  "credencial",
  "credencial_cifrada",
]);

export function sanitizarDadosExpedicao(valor: unknown): unknown {
  if (Array.isArray(valor)) return valor.map(sanitizarDadosExpedicao);
  if (valor && typeof valor === "object") {
    const saida: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(valor as Record<string, unknown>)) {
      if (CHAVES_SENSIVEIS.has(k.toLowerCase())) continue;
      if (/token|secret|senha|password|credencial/i.test(k)) continue;
      saida[k] = sanitizarDadosExpedicao(v);
    }
    return saida;
  }
  return valor;
}

export interface OpcoesPedido {
  transporte?: TransporteZona;
  resolverDns?: (host: string) => Promise<string[]>;
  verificadorComplemento?: VerificadorComplementoGate;
  agoraMs?: number;
}

async function clienteComToken(sessao: SessaoSsoValidada, opts: OpcoesPedido) {
  const token = await obterTokenFleetbase(sessao, {
    agoraMs: opts.agoraMs,
    transporte: opts.transporte,
    resolverDns: opts.resolverDns,
  });
  const conexao = await carregarConexaoOrg(sessao.organizationId, sessao.companyUuid);
  const origem = origemDaConexao(conexao);
  const cliente = await criarClienteZona({
    origem,
    transporte: opts.transporte,
    resolverDns: opts.resolverDns,
  });
  return { cliente, token: token.token };
}

export async function buscarPedidoBff(input: {
  sessao: SessaoSsoValidada;
  orderId: string;
  opts?: OpcoesPedido;
}): Promise<unknown | null> {
  const { sessao, orderId } = input;
  if (!orderIdValido(orderId)) return null;
  const opts = input.opts ?? {};
  try {
    const { cliente, token } = await clienteComToken(sessao, opts);
    const resp = await cliente.requisitar({
      method: "GET",
      caminho: `/v1/orders/${encodeURIComponent(orderId)}`,
      headers: { authorization: `Bearer ${token}` },
    });
    if (resp.status === 404 || resp.status === 403) return null;
    if (resp.status !== 200) throw new PedidoIndisponivelError();
    const corpo = resp.json;
    if (!corpo || typeof corpo !== "object") throw new PedidoIndisponivelError();
    const registro = corpo as Record<string, unknown>;
    if (
      typeof registro.company_uuid === "string" &&
      registro.company_uuid !== sessao.companyUuid
    ) {
      return null;
    }
    return sanitizarDadosExpedicao(registro);
  } catch (erro) {
    if (erro instanceof TokenFleetbaseNaoAutorizadoError) throw erro;
    if (erro instanceof PedidoIndisponivelError) throw erro;
    if (
      erro instanceof TokenFleetbaseIndisponivelError ||
      erro instanceof ClienteZonaIndisponivelError ||
      erro instanceof ClienteZonaRespostaInvalidaError
    ) {
      throw new PedidoIndisponivelError();
    }
    throw new PedidoIndisponivelError();
  }
}

export type ResultadoPublicacaoBff =
  | { ok: true; status: 200; data: unknown }
  | {
      ok: false;
      status: 401 | 403 | 404 | 409 | 422 | 503;
      codigo: string;
      pendencias?: PendenciaPublicacao[];
    };

interface OutboxRow {
  id: string;
  status: string;
  payload: { resposta?: unknown } | null;
}

export async function publicarPedidoBff(input: {
  sessao: SessaoSsoValidada;
  orderId: string;
  versao: number;
  idempotencyKey: string;
  requestId: string;
  opts?: OpcoesPedido;
}): Promise<ResultadoPublicacaoBff> {
  const { sessao, orderId, versao, idempotencyKey, requestId } = input;
  if (!orderIdValido(orderId)) return { ok: false, status: 404, codigo: "not_found" };
  const opts = input.opts ?? {};
  const admin = createAdminClient();

  // Gate fail-closed antes de qualquer chamada de publicação/outbox.
  const verificador = opts.verificadorComplemento ?? verificarComplementoGateHttp;
  let estado;
  try {
    estado = await verificador({
      organizationId: sessao.organizationId,
      companyUuid: sessao.companyUuid,
      orderId,
      acao: "publicar",
      versaoInformada: versao,
    });
  } catch {
    estado = { complementoDisponivel: false, versaoAtual: null, pendencias: null };
  }
  const avaliacao = avaliarGatePublicacao({
    acao: "publicar",
    pendencias: estado.pendencias,
    complementoDisponivel: estado.complementoDisponivel,
    versaoAtual: estado.versaoAtual,
    versaoInformada: versao,
  });
  if (!avaliacao.ok) {
    await audit({
      action: "expedicao.bff_publicacao_negada",
      actorUserId: sessao.userId,
      organizationId: sessao.organizationId,
      resourceType: "order",
      resourceId: orderId,
      requestId,
      metadata: {
        status: avaliacao.status,
        regras: avaliacao.pendencias.map((p) => p.regra),
      },
    });
    const codigo =
      avaliacao.status === 503
        ? "unavailable"
        : avaliacao.status === 409
          ? "state_conflict"
          : "unprocessable_entity";
    return {
      ok: false,
      status: avaliacao.status,
      codigo,
      pendencias: avaliacao.pendencias,
    };
  }

  // Idempotência: replay de chave já enviada devolve a mesma resposta.
  const { data: existenteData, error: erroExistente } = await admin
    .from("expedicao_outbox")
    .select("id, status, payload")
    .eq("organization_id", sessao.organizationId)
    .eq("idempotency_key", idempotencyKey)
    .maybeSingle();
  if (erroExistente) throw new PedidoIndisponivelError();
  const existente = existenteData as OutboxRow | null;
  if (existente) {
    if (existente.status === "enviado" && existente.payload?.resposta !== undefined) {
      return { ok: true, status: 200, data: sanitizarDadosExpedicao(existente.payload.resposta) };
    }
    return { ok: false, status: 409, codigo: "state_conflict" };
  }

  const { data: claimData, error: erroClaim } = await admin
    .from("expedicao_outbox")
    .insert({
      organization_id: sessao.organizationId,
      idempotency_key: idempotencyKey,
      operacao: "publicar_order",
      payload: { order_id: orderId, versao, acao: "publicar" },
      status: "pendente",
    })
    .select("id")
    .maybeSingle();
  if (erroClaim) {
    if (erroClaim.code === "23505") return { ok: false, status: 409, codigo: "state_conflict" };
    throw new PedidoIndisponivelError();
  }
  if (!claimData) throw new PedidoIndisponivelError();
  const outboxId = (claimData as { id: string }).id;

  let grant: string;
  try {
    grant = assinarAutorizacaoGate({
      organizationId: sessao.organizationId,
      companyUuid: sessao.companyUuid,
      orderId,
      acao: "publicar",
      versao,
      agora: opts.agoraMs ? Math.floor(opts.agoraMs / 1000) : undefined,
    }).grant;
  } catch (erro) {
    if (erro instanceof GateIndisponivelError) {
      return { ok: false, status: 503, codigo: "unavailable" };
    }
    throw new PedidoIndisponivelError();
  }

  try {
    const { cliente, token } = await clienteComToken(sessao, opts);
    const resp = await cliente.requisitar({
      method: "POST",
      caminho: `/v1/orders/${encodeURIComponent(orderId)}/publish`,
      headers: {
        authorization: `Bearer ${token}`,
        "x-nexus-gate": grant,
      },
      body: { versao },
    });
    if (resp.status === 404) {
      await admin
        .from("expedicao_outbox")
        .update({ status: "falha", ultimo_erro: "zona_404" })
        .eq("organization_id", sessao.organizationId)
        .eq("id", outboxId);
      return { ok: false, status: 404, codigo: "not_found" };
    }
    if (resp.status === 409) {
      await admin
        .from("expedicao_outbox")
        .update({ status: "falha", ultimo_erro: "zona_409" })
        .eq("organization_id", sessao.organizationId)
        .eq("id", outboxId);
      return { ok: false, status: 409, codigo: "state_conflict" };
    }
    if (resp.status === 401) return { ok: false, status: 401, codigo: "unauthenticated" };
    if (resp.status === 403) return { ok: false, status: 403, codigo: "forbidden_role" };
    if (resp.status < 200 || resp.status >= 300) {
      await admin
        .from("expedicao_outbox")
        .update({ status: "falha", ultimo_erro: `zona_${resp.status}` })
        .eq("organization_id", sessao.organizationId)
        .eq("id", outboxId);
      return { ok: false, status: 503, codigo: "unavailable" };
    }
    const resposta = sanitizarDadosExpedicao(resp.json ?? {});
    await admin
      .from("expedicao_outbox")
      .update({ status: "enviado", payload: { order_id: orderId, versao, resposta } })
      .eq("organization_id", sessao.organizationId)
      .eq("id", outboxId);
    await audit({
      action: "expedicao.bff_publicacao_autorizada",
      actorUserId: sessao.userId,
      organizationId: sessao.organizationId,
      resourceType: "order",
      resourceId: orderId,
      requestId,
      metadata: { versao, idempotency_key: idempotencyKey },
    });
    return { ok: true, status: 200, data: resposta };
  } catch (erro) {
    if (erro instanceof TokenFleetbaseNaoAutorizadoError) {
      return { ok: false, status: 403, codigo: "forbidden_role" };
    }
    await admin
      .from("expedicao_outbox")
      .update({ status: "falha", ultimo_erro: "zona_indisponivel" })
      .eq("organization_id", sessao.organizationId)
      .eq("id", outboxId);
    return { ok: false, status: 503, codigo: "unavailable" };
  }
}

/** Validação do corpo estrito do PATCH/publish (uso nas rotas). */
export const corpoPublicacaoSchema = z.object({ versao: z.number().int().nonnegative() }).strict();
