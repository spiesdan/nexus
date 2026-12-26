/**
 * Guard único da superfície bearer do app motorista (`/api/v1/motorista-app/*`).
 *
 * ─── O que este arquivo garante ─────────────────────────────────────────────
 *
 * 1. Fail-closed: sem service role, 500; sem Bearer, 401; formato inválido não
 *    consulta banco; hash desconhecido, revogado, expirado e escopo errado têm
 *    códigos estáveis.
 * 2. Limite duplo antes do banco: por IP global do namespace (quando há IP
 *    confiável) e por hash da credencial. Rotas de mutação ainda aplicam limite
 *    por credencial+rota (`limitarRotaMotorista`).
 * 3. Checks AO VIVO: membership ativa com papel `motorista`, vínculo ativo em
 *    `fleet_drivers` com o mesmo user/org/driver da credencial, organização
 *    ativa e gate de cobrança quando o kill-switch está ligado. Rebaixar,
 *    remover vínculo ou suspender a org nega no próximo request.
 * 4. Cookie de sessão do console é ignorado; `getUser`/`requireRole` não são
 *    fallback. Identidade vem SEMPRE do token, nunca de body/query/header.
 */
import type { NextRequest } from "next/server";

import { checkRateLimit } from "@/lib/ai/dispatcher/rate-limit";
import { isServiceRoleConfigured } from "@/lib/audit";
import { lerConfiguracaoBilling } from "@/lib/billing/config";
import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";

import { ESCOPO_MOTORISTA, formatoDeTokenValido, hashDaCredencial } from "./credencial";
import { failApp, hashDeIp, ipDaRequisicao } from "./http";

export interface ContextoMotorista {
  organizationId: string;
  userId: string;
  driverId: string;
  credentialId: string;
  tokenHash: string;
  driver: { id: string; nome: string; telefone: string | null };
  organization: { id: string; nome: string; timezone: string; locale: string };
}

export type ResultadoGuard =
  | { ok: true; ctx: ContextoMotorista }
  | { ok: false; response: ReturnType<typeof failApp> };

const LIMITE_IP_POR_MIN = 600;
const LIMITE_TOKEN_POR_MIN = 240;
const INTERVALO_LAST_SEEN_MS = 60_000;

interface LinhaCredencial {
  id: string;
  organization_id: string;
  user_id: string;
  driver_id: string;
  scope: string;
  expires_at: string;
  revoked_at: string | null;
  last_seen_at: string | null;
}

export async function requireMotoristaApp(
  req: NextRequest,
  opts: { requestId: string; rota?: string },
): Promise<ResultadoGuard> {
  const { requestId } = opts;
  if (!isServiceRoleConfigured()) {
    return {
      ok: false,
      response: failApp(
        "internal_error",
        "Instalação sem service role — credencial do app motorista indisponível.",
        500,
        { requestId },
      ),
    };
  }

  const ip = ipDaRequisicao(req);
  if (ip) {
    const porIp = await checkRateLimit(`motorista:ip:${hashDeIp(ip)}`, LIMITE_IP_POR_MIN, 60);
    if (!porIp.allowed) {
      return {
        ok: false,
        response: failApp(
          "rate_limited",
          "Muitas requisições. Tente de novo em instantes.",
          429,
          { requestId, headers: { "Retry-After": "60" } },
        ),
      };
    }
  }

  const autorizacao = req.headers.get("authorization");
  const bearer = autorizacao ? /^Bearer\s+(\S+)$/i.exec(autorizacao.trim())?.[1] : null;
  if (!bearer || !formatoDeTokenValido(bearer)) {
    return {
      ok: false,
      response: failApp("unauthenticated", "Credencial inválida.", 401, { requestId }),
    };
  }

  const tokenHash = hashDaCredencial(bearer);
  const porToken = await checkRateLimit(`motorista:token:${tokenHash}`, LIMITE_TOKEN_POR_MIN, 60);
  if (!porToken.allowed) {
    return {
      ok: false,
      response: failApp(
        "rate_limited",
        "Muitas requisições desta credencial. Tente de novo em instantes.",
        429,
        { requestId, headers: { "Retry-After": "60" } },
      ),
    };
  }

  const admin = createAdminClient();
  const { data: credencial, error: erroCred } = await admin
    .from("motorista_app_credentials")
    .select("id, organization_id, user_id, driver_id, scope, expires_at, revoked_at, last_seen_at")
    .eq("token_hash", tokenHash)
    .maybeSingle();

  if (erroCred) {
    logger.error("[motorista-app] falha ao conferir credencial", {
      requestId,
      error: codigoSeguroDoErro(erroCred),
    });
    return {
      ok: false,
      response: failApp("internal_error", "Erro ao conferir credencial.", 500, { requestId }),
    };
  }
  if (!credencial) {
    return {
      ok: false,
      response: failApp("unauthenticated", "Credencial inválida.", 401, { requestId }),
    };
  }

  const linha = credencial as unknown as LinhaCredencial;
  if (linha.revoked_at) {
    return {
      ok: false,
      response: failApp(
        "token_revoked",
        "Esta credencial foi revogada. Entre novamente no app.",
        401,
        { requestId },
      ),
    };
  }
  if (Date.parse(linha.expires_at) <= Date.now()) {
    return {
      ok: false,
      response: failApp(
        "token_expired",
        "Sua sessão expirou. Entre novamente no app.",
        401,
        { requestId },
      ),
    };
  }
  if (linha.scope !== ESCOPO_MOTORISTA) {
    return {
      ok: false,
      response: failApp("forbidden_scope", "Escopo insuficiente.", 403, { requestId }),
    };
  }

  const { data: vinculo, error: erroVinculo } = await admin
    .from("user_organizations")
    .select("role")
    .eq("organization_id", linha.organization_id)
    .eq("user_id", linha.user_id)
    .is("revoked_at", null)
    .maybeSingle();
  if (erroVinculo) {
    logger.error("[motorista-app] falha ao ler vínculo", {
      requestId,
      error: codigoSeguroDoErro(erroVinculo),
    });
    return {
      ok: false,
      response: failApp("internal_error", "Erro ao conferir vínculo.", 500, { requestId }),
    };
  }
  if (!vinculo || (vinculo as { role?: string }).role !== "motorista") {
    return {
      ok: false,
      response: failApp("forbidden_role", "Acesso não permitido.", 403, { requestId }),
    };
  }

  const { data: driver, error: erroDriver } = await admin
    .from("fleet_drivers")
    .select("id, nome, telefone, user_id, ativo")
    .eq("organization_id", linha.organization_id)
    .eq("id", linha.driver_id)
    .eq("user_id", linha.user_id)
    .eq("ativo", true)
    .maybeSingle();
  if (erroDriver) {
    logger.error("[motorista-app] falha ao ler vínculo de motorista", {
      requestId,
      error: codigoSeguroDoErro(erroDriver),
    });
    return {
      ok: false,
      response: failApp("internal_error", "Erro ao conferir motorista.", 500, { requestId }),
    };
  }
  if (!driver) {
    return {
      ok: false,
      response: failApp(
        "driver_not_linked",
        "Esta conta não está vinculada a um motorista ativo.",
        403,
        { requestId },
      ),
    };
  }

  const { data: org, error: erroOrg } = await admin
    .from("organizations")
    .select("id, display_name, timezone, locale, status")
    .eq("id", linha.organization_id)
    .maybeSingle();
  if (erroOrg) {
    logger.error("[motorista-app] falha ao ler organização", {
      requestId,
      error: codigoSeguroDoErro(erroOrg),
    });
    return {
      ok: false,
      response: failApp("internal_error", "Erro ao conferir organização.", 500, { requestId }),
    };
  }
  const linhaOrg = org as unknown as {
    id: string;
    display_name: string;
    timezone: string;
    locale: string;
    status: string;
  } | null;
  if (!linhaOrg || linhaOrg.status !== "active") {
    return {
      ok: false,
      response: failApp("tenant_suspended", "Organização indisponível.", 403, { requestId }),
    };
  }

  if (lerConfiguracaoBilling().killSwitchGate) {
    const { data: bloqueia, error: erroBilling } = await admin.rpc("fn_billing_gate_bloqueia", {
      p_org: linha.organization_id,
    });
    if (erroBilling) {
      logger.error("[motorista-app] falha no gate de cobrança", {
        requestId,
        error: codigoSeguroDoErro(erroBilling),
      });
      return {
        ok: false,
        response: failApp("internal_error", "Erro ao conferir assinatura.", 500, { requestId }),
      };
    }
    if (bloqueia === true) {
      return {
        ok: false,
        response: failApp("tenant_suspended", "Organização indisponível.", 403, { requestId }),
      };
    }
  }

  // Observabilidade com throttle: não vira uma escrita por request.
  const ultimo = linha.last_seen_at ? Date.parse(linha.last_seen_at) : 0;
  if (!ultimo || Date.now() - ultimo >= INTERVALO_LAST_SEEN_MS) {
    try {
      await admin
        .from("motorista_app_credentials")
        .update({ last_seen_at: new Date().toISOString(), ...(ip ? { last_seen_ip: ip } : {}) })
        .eq("id", linha.id)
        .eq("organization_id", linha.organization_id);
    } catch {
      // Observabilidade não derruba request válido.
    }
  }

  const linhaDriver = driver as unknown as {
    id: string;
    nome: string;
    telefone: string | null;
  };

  return {
    ok: true,
    ctx: {
      organizationId: linha.organization_id,
      userId: linha.user_id,
      driverId: linha.driver_id,
      credentialId: linha.id,
      tokenHash,
      driver: { id: linhaDriver.id, nome: linhaDriver.nome, telefone: linhaDriver.telefone ?? null },
      organization: {
        id: linhaOrg.id,
        nome: linhaOrg.display_name,
        timezone: linhaOrg.timezone,
        locale: linhaOrg.locale,
      },
    },
  };
}

/** Limite adicional por credencial+rota; devolve segundos para `Retry-After` ou null. */
export async function limitarRotaMotorista(
  ctx: ContextoMotorista,
  rota: string,
  limite: number,
  janelaSeg: number,
): Promise<number | null> {
  const resultado = await checkRateLimit(
    `motorista:rota:${ctx.credentialId}:${rota}`,
    limite,
    janelaSeg,
  );
  return resultado.allowed ? null : janelaSeg;
}

function codigoSeguroDoErro(erro: { code?: string; message?: string }): string {
  return erro.code ?? "db_error";
}
