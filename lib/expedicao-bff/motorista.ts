/**
 * Motorista no BFF P2+ da Expedição (`/api/v1/expedicao/driver/**`, 0401).
 *
 * - Bearer `ndm_...`: sessão de dispositivo guardada só por SHA-256 em
 *   `expedicao_driver_dispositivos` (org+driver+expiração+revogação). Logout
 *   revoga a linha; reuso/expiração → 401. A credencial é só no servidor e
 *   nunca aparece na resposta (nem `ndm_`, nem token Fleetbase).
 * - Bearer opaco de motorista Fleetbase (`G2_DRIVER_TOKEN_*`): repassado SÓ
 *   no header Authorization para `GET /v1/orders` na zona AGPL pela origem
 *   padrão validada (sem SSRF/DNS privado/redirect); a zona já aplica o escopo
 *   do motorista (A1 vê a própria carga; A2 não vê a de A1). A resposta é
 *   sanitizada, sem chaves de token/segredo e sem ecoar o Bearer.
 * - Tenant/company nunca vêm de header/query/body; troca de organização é
 *   sempre negada (403) depois de autenticar.
 */
import { createHash } from "node:crypto";
import type { NextRequest, NextResponse } from "next/server";

import { fail } from "@/lib/api/wrappers";
import { bloqueioPorCobranca } from "@/lib/billing/gate-servidor";
import { env } from "@/lib/env";
import { createAdminClient } from "@/lib/supabase/admin";

import {
  ClienteZonaIndisponivelError,
  ClienteZonaRespostaInvalidaError,
  criarClienteZona,
} from "./cliente-zona";
import { NO_STORE_CONSOLE } from "./console-sessao";

export const PREFIXO_DISPOSITIVO_MOTORISTA = "ndm_";
const PREFIXO_NDM_RE = /^ndm_[A-Za-z0-9_-]{8,480}$/;
const BEARER_RE = /^Bearer\s+(\S+)$/i;

export interface DispositivoMotorista {
  id: string;
  organizationId: string;
  driverId: string;
  expiraEm: string;
}

export type AutenticacaoMotorista =
  | { ok: true; tipo: "dispositivo"; dispositivo: DispositivoMotorista }
  | { ok: true; tipo: "fleetbase"; token: string }
  | { ok: false; response: NextResponse };

interface DispositivoRow {
  id: string;
  organization_id: string;
  driver_id: string;
  expira_em: string;
  revogado_em: string | null;
}

export function hashTokenMotorista(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

function lerBearer(req: Pick<NextRequest, "headers">): string | null {
  const bruto = req.headers.get("authorization")?.trim() ?? "";
  const m = BEARER_RE.exec(bruto);
  const token = m?.[1] ?? null;
  if (!token || token.length > 1024) return null;
  return token;
}

function naoAutenticado(requestId: string): NextResponse {
  return fail("unauthenticated", "Credencial inválida.", 401, {
    requestId,
    headers: NO_STORE_CONSOLE,
  });
}

export async function autenticarMotoristaBff(
  req: NextRequest,
  opts: { requestId: string; permitirFleetbase?: boolean; caminho?: string },
): Promise<AutenticacaoMotorista> {
  const { requestId, permitirFleetbase = true, caminho } = opts;
  const token = lerBearer(req);
  if (!token) return { ok: false, response: naoAutenticado(requestId) };

  if (token.startsWith(PREFIXO_DISPOSITIVO_MOTORISTA)) {
    if (!PREFIXO_NDM_RE.test(token)) {
      return { ok: false, response: naoAutenticado(requestId) };
    }
    const admin = createAdminClient();
    const { data, error } = await admin
      .from("expedicao_driver_dispositivos")
      .select("id, organization_id, driver_id, expira_em, revogado_em")
      .eq("token_hash", hashTokenMotorista(token))
      .maybeSingle();
    if (error) {
      return {
        ok: false,
        response: fail("unavailable", "Sessão do motorista indisponível.", 503, {
          requestId,
          headers: NO_STORE_CONSOLE,
        }),
      };
    }
    const row = data as DispositivoRow | null;
    if (!row || row.revogado_em !== null || new Date(row.expira_em).getTime() <= Date.now()) {
      return { ok: false, response: naoAutenticado(requestId) };
    }
    if (await bloqueioPorCobranca(row.organization_id, caminho ?? req.nextUrl.pathname)) {
      return {
        ok: false,
        response: fail("tenant_suspended", "Assinatura vencida. Regularize o pagamento.", 403, {
          requestId,
          headers: NO_STORE_CONSOLE,
        }),
      };
    }
    return {
      ok: true,
      tipo: "dispositivo",
      dispositivo: {
        id: row.id,
        organizationId: row.organization_id,
        driverId: row.driver_id,
        expiraEm: row.expira_em,
      },
    };
  }

  if (!permitirFleetbase) return { ok: false, response: naoAutenticado(requestId) };
  if (token.length < 8 || /[\s\u0000-\u001f]/.test(token)) {
    return { ok: false, response: naoAutenticado(requestId) };
  }
  return { ok: true, tipo: "fleetbase", token };
}

const CHAVES_SENSIVEIS = /token|secret|senha|password|authorization|credencial|credential|api[_-]?key/i;

function sanitizar(valor: unknown, tokenEco: string | null): unknown {
  if (typeof valor === "string") {
    return tokenEco && valor === tokenEco ? undefined : valor;
  }
  if (Array.isArray(valor)) return valor.map((v) => sanitizar(v, tokenEco));
  if (valor && typeof valor === "object") {
    const saida: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(valor as Record<string, unknown>)) {
      if (CHAVES_SENSIVEIS.test(k)) continue;
      const limpo = sanitizar(v, tokenEco);
      if (limpo !== undefined) saida[k] = limpo;
    }
    return saida;
  }
  return valor;
}

export type ResultadoPedidosMotorista =
  | { ok: true; pedidos: unknown }
  | { ok: false; status: 401 | 403 | 404 | 503; codigo: string; mensagem: string };

async function clienteZonaPadrao() {
  const origem = env.EXPEDICAO_ZONA_ORIGEM_PADRAO.trim();
  if (!origem) throw new ClienteZonaIndisponivelError();
  return criarClienteZona({ origem });
}

/** Cargas do motorista Fleetbase (token opaco) via zona; nunca devolve o token. */
export async function buscarPedidosMotoristaNaZona(
  token: string,
): Promise<ResultadoPedidosMotorista> {
  try {
    const cliente = await clienteZonaPadrao();
    const resp = await cliente.requisitar({
      method: "GET",
      caminho: "/v1/orders",
      headers: { authorization: `Bearer ${token}` },
    });
    if (resp.status === 401 || resp.status === 403) {
      return { ok: false, status: 401, codigo: "unauthenticated", mensagem: "Credencial inválida." };
    }
    if (resp.status === 404) {
      return { ok: false, status: 404, codigo: "not_found", mensagem: "Recurso não encontrado." };
    }
    if (resp.status !== 200 || resp.json === null || typeof resp.json !== "object") {
      return {
        ok: false,
        status: 503,
        codigo: "unavailable",
        mensagem: "Ordens do motorista indisponíveis.",
      };
    }
    const corpo = resp.json as Record<string, unknown>;
    const bruto = "data" in corpo ? corpo.data : corpo;
    return { ok: true, pedidos: sanitizar(bruto ?? [], token) };
  } catch (erro) {
    if (
      erro instanceof ClienteZonaIndisponivelError ||
      erro instanceof ClienteZonaRespostaInvalidaError
    ) {
      return {
        ok: false,
        status: 503,
        codigo: "unavailable",
        mensagem: "Ordens do motorista indisponíveis.",
      };
    }
    return {
      ok: false,
      status: 503,
      codigo: "unavailable",
      mensagem: "Ordens do motorista indisponíveis.",
    };
  }
}

/** Confere o token Fleetbase contra a zona (chamada mínima) sem expor o token. */
export async function tokenFleetbaseValidoNaZona(token: string): Promise<boolean | null> {
  const r = await buscarPedidosMotoristaNaZona(token);
  if (r.ok) return true;
  if (r.status === 401 || r.status === 403) return false;
  return null;
}

/** Revoga a sessão de dispositivo (logout idempotente); false se inválida/expirada. */
export async function revogarDispositivoMotorista(input: {
  dispositivo: DispositivoMotorista;
  motivo?: string;
}): Promise<boolean> {
  const admin = createAdminClient();
  const motivo = (input.motivo ?? "logout").trim().slice(0, 200) || "logout";
  const { data, error } = await admin
    .from("expedicao_driver_dispositivos")
    .update({ revogado_em: new Date().toISOString(), revogado_motivo: motivo })
    .eq("id", input.dispositivo.id)
    .eq("organization_id", input.dispositivo.organizationId)
    .is("revogado_em", null)
    .select("id")
    .maybeSingle();
  return !error && Boolean(data);
}
