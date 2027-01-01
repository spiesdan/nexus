/**
 * Páginas e rotas públicas da Expedição (0401, contrato G2 `publico`):
 *
 *  - Tracking público: `consultarTrackingPublico({ numero, token })` devolve o
 *    escopo mínimo (status agregado/eventos) ou `null` para 404 uniforme
 *    (número inexistente, token de outra company, token inválido). Nunca
 *    devolve GPS/coordenadas, identidade/contato de motorista ou cliente,
 *    token, URL de storage nem marca Fleetbase.
 *  - Inspeção pública: `consultarInspecaoPublica({ token })` exige token forte
 *    (hash SHA-256 em `expedicao_inspecoes_publicas`); token fraco/ausente/
 *    expirado → `null` (401/403/404). O formulário não expõe storage privado.
 *  - `verificarPinTrackingPublico` e `enviarRespostaInspecao` são a base dos
 *    POSTs; toda negação é indistinguível (404/401 uniforme) e sem eco de
 *    marcador de outra company.
 */
import { createHash, timingSafeEqual } from "node:crypto";

import { checkRateLimit } from "@/lib/ai/dispatcher/rate-limit";
import { ipDoCliente } from "@/lib/http/ip-do-cliente";
import { createAdminClient } from "@/lib/supabase/admin";

import { P4208IndisponivelError, P4208MuitasRequisicoesError } from "./p4-2-08-erros";
import {
  consultarZonaPublicoP4208,
  estadoFlagRastreioP4208,
  numeroPublicoP4208Valido,
  pinPublicoP4208Valido,
  tokenPublicoP4208Valido,
  verificarPinZonaPublicoP4208,
  type TrackingPublicoP4208,
} from "./p4-2-08-publico";

/**
 * Shape público do tracking (P4.2-08 §4.2): o mínimo garantido
 * `{numero,status,atualizado_em,eventos}` continua igual para as linhas
 * legadas/G2; os extras opcionais (`em_rota`, `expira_em`, `janela`,
 * `instrucoes`, `provas`, `marca`, condicionais legais) vêm só da zona e
 * passam antes pela allowlist fechada `validarPayloadPublicoP4208`.
 */
export type TrackingPublico = TrackingPublicoP4208;

export interface InspecaoPublica {
  formulario: { titulo: string; descricao: string };
  pode_responder: boolean;
}

const TOKEN_FORTE_RE = /^[A-Za-z0-9._-]{32,200}$/;
const STATUS_PERMITIDOS = new Set(["preparando", "em_rota", "entregue", "cancelado"]);
const TOKEN_LEGADO_MIN = 8;
const TOKEN_LEGADO_MAX = 512;

export function hashTokenPublico(valor: string): string {
  return createHash("sha256").update(valor, "utf8").digest("hex");
}

export type RotaPublicaPost = "tracking_verify" | "inspection_resposta";
/** Rotas públicas com limitador próprio (POSTs + o GET do tracking P4.2-08). */
export type RotaPublicaRate = RotaPublicaPost | "tracking_get";

/** Balde global dos POSTs públicos (tracking/verify + inspection/resposta). */
export const GLOBAL_PUBLICO_POST_POR_MINUTO = 5_000;
const JANELA_GLOBAL_POST_SEG = 60;

/**
 * Teto por credencial (número/token em hash) por minuto, somado ao limite por
 * IP da rota: um NAT compartilhado não estoura o balde da credencial no
 * primeiro erro, mas quem rotaciona `X-Forwarded-For` a cada tentativa não
 * passa do teto da credencial.
 *
 * `tracking_get` é o ÚNICO ponto de rate do GET do tracking (B-01): roda
 * sempre no handler, com os buckets `exp:publico:get:...` (global 5000/min,
 * IP 120/min, número 60/min); o proxy não consome `tracking_get` e nenhum
 * header pula esta checagem. `inspection_get` continua no proxy.
 */
export const LIMITE_CREDENCIAL_POR_ROTA: Record<RotaPublicaRate, number> = {
  tracking_verify: 15,
  inspection_resposta: 30,
  tracking_get: 60,
};

function hashCurtoPublico(valor: string): string {
  return createHash("sha256").update(valor, "utf8").digest("hex").slice(0, 24);
}

function segundosAteVirarJanela(janelaSec: number): number {
  return Math.max(1, janelaSec - (Math.floor(Date.now() / 1000) % janelaSec));
}

/**
 * Rate limit dos POSTs públicos (SEG-1400-01) em três camadas, na ordem:
 *
 *  1. global (`exp:publico:post:global`, 5000/min) — não depende de header
 *     nenhum e muda a ordem de grandeza contra botnet;
 *  2. por IP + rota via `ipDoCliente` (primeiro salto do XFF ou `x-real-ip`).
 *     Sem IP não há balde por IP — nada de balde compartilhado "local": o
 *     global e o por credencial continuam valendo. A mesma janela por IP vale
 *     para número A, B ou inexistente;
 *  3. por credencial (`numero` no verify, 15/min; `token` na resposta,
 *     30/min) em SHA-256 truncado — trocar `X-Forwarded-For` a cada tentativa
 *     NÃO zera o contador; o valor cru nunca entra na chave nem em log.
 *
 * Qualquer camada estourada devolve `permitido: false` e o chamador responde
 * 429 com `Retry-After` (segundos até virar a janela) e headers públicos.
 */
export async function consumirLimitePublico(
  headers: Headers,
  rota: RotaPublicaRate,
  limite: number,
  janelaSec: number,
  credencial?: string | null,
): Promise<{ permitido: boolean; retryAfterSec: number }> {
  // GET do tracking usa os mesmos buckets do proxy (`exp:publico:get:...`);
  // POSTs seguem em `exp:publico:post:...`.
  const prefixo = rota === "tracking_get" ? "get" : "post";
  const global = await checkRateLimit(
    `exp:publico:${prefixo}:global`,
    GLOBAL_PUBLICO_POST_POR_MINUTO,
    JANELA_GLOBAL_POST_SEG,
  );
  if (!global.allowed) {
    return { permitido: false, retryAfterSec: segundosAteVirarJanela(JANELA_GLOBAL_POST_SEG) };
  }

  const ip = ipDoCliente(headers);
  if (ip) {
    const porIp = await checkRateLimit(
      `exp:publico:${prefixo}:${rota}:ip:${hashCurtoPublico(ip)}`,
      limite,
      janelaSec,
    );
    if (!porIp.allowed) {
      return { permitido: false, retryAfterSec: segundosAteVirarJanela(janelaSec) };
    }
  }

  const cred = typeof credencial === "string" ? credencial.trim() : "";
  if (cred.length > 0) {
    const porCredencial = await checkRateLimit(
      `exp:publico:${prefixo}:${rota}:cred:${hashCurtoPublico(cred)}`,
      LIMITE_CREDENCIAL_POR_ROTA[rota],
      janelaSec,
    );
    if (!porCredencial.allowed) {
      return { permitido: false, retryAfterSec: segundosAteVirarJanela(janelaSec) };
    }
  }

  return { permitido: true, retryAfterSec: 0 };
}

/** Headers obrigatórios das respostas públicas (ADV-PUB-08 + P4.2-08 C-02). */
export const HEADERS_PUBLICOS = {
  "Cache-Control": "no-store",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
} as const;

function hashesIguais(a: string, b: string): boolean {
  if (typeof a !== "string" || typeof b !== "string") return false;
  if (!/^[0-9a-f]{64}$/.test(a) || !/^[0-9a-f]{64}$/.test(b)) return false;
  return timingSafeEqual(Buffer.from(a, "hex"), Buffer.from(b, "hex"));
}

interface TrackingRow {
  numero: string;
  token_hash: string;
  pin_hash: string | null;
  status: string;
  atualizado_em: string | null;
  eventos: unknown;
  organization_id: string;
}

interface InspecaoRow {
  id: string;
  organization_id: string;
  token_hash: string;
  titulo: string;
  descricao: string;
  status: string;
  expira_em: string | null;
}


function normalizarEventos(bruto: unknown): Array<{ descricao: string; criado_em: string | null }> {
  if (!Array.isArray(bruto)) return [];
  return bruto
    .filter((e): e is Record<string, unknown> => typeof e === "object" && e !== null)
    .slice(0, 50)
    .map((e) => ({
      descricao: typeof e.descricao === "string" ? e.descricao.slice(0, 240) : "",
      criado_em: typeof e.criado_em === "string" ? e.criado_em.slice(0, 40) : null,
    }))
    .filter((e) => e.descricao.length > 0);
}

/** Linha legada G2 (`expedicao_tracking_publico`) da tabela do Supabase. */
async function lerLinhaTrackingLegada(numero: string): Promise<TrackingRow | null> {
  const admin = createAdminClient();
  const { data, error } = await admin
    .from("expedicao_tracking_publico")
    .select("numero, token_hash, pin_hash, status, atualizado_em, eventos, organization_id")
    .eq("numero", numero)
    .maybeSingle();
  if (error || !data) return null;
  return data as TrackingRow;
}

function linhaLegadaParaTracking(row: TrackingRow): TrackingPublico {
  const status = STATUS_PERMITIDOS.has(row.status) ? row.status : "em_rota";
  return {
    numero: row.numero,
    status,
    atualizado_em: row.atualizado_em ?? null,
    eventos: normalizarEventos(row.eventos),
  };
}

/**
 * P4.2-08 §4.3 (condição vinculante do #20): o legado Supabase SÓ responde
 * quando a organização está DESLIGADA na zona (`p4_2_08_rastreio=false` ou
 * sem conexão que permita ligar o módulo). Nunca após o 404 uniforme de link
 * expirado/revogado/token/PIN errado com a flag ligada — nesses casos
 * `estadoFlagRastreioP4208` devolve `ligado` e o resultado é `null` (404
 * uniforme). Estado indeterminado (zona/credencial fora) → 503 fail-closed,
 * sem fallback silencioso.
 */
async function consultarTrackingLegadoComTravaDeFlag(
  numero: string,
  token: string,
): Promise<TrackingPublico | null> {
  const row = await lerLinhaTrackingLegada(numero);
  if (!row) return null;
  if (!hashesIguais(row.token_hash, hashTokenPublico(token))) return null;
  const estado = await estadoFlagRastreioP4208(row.organization_id);
  if (estado === "ligado") return null;
  if (estado === "indisponivel") throw new P4208IndisponivelError();
  return linhaLegadaParaTracking(row);
}

/**
 * Consulta pública do tracking (GET /public/tracking/:numero).
 *
 * Ordem P4.2-08: tenta primeiro a zona (`consultar` assinado com HMAC
 * `X-Expedicao-P4208` e `ip_hmac`); 200 volta revalidado pela allowlist §4.2;
 * 429 → `P4208MuitasRequisicoesError` (a rota responde 429 + Retry-After);
 * 503/config/transporte → `P4208IndisponivelError` (503, sem fallback);
 * 404 uniforme (ou BFF sem segredo HMAC) → só cai no legado Supabase se a
 * organização estiver desligada na zona. `null` = 404 uniforme.
 */
export async function consultarTrackingPublico(input: {
  numero: string;
  token: string | null | undefined;
  pin?: string | null;
  comprovantePin?: string | null;
  headers?: Headers;
}): Promise<TrackingPublico | null> {
  const numero = typeof input.numero === "string" ? input.numero.trim() : "";
  const token = typeof input.token === "string" ? input.token.trim() : "";
  // Limite do legado G2 preservado (8..512 chars, qualquer charset); token
  // fora do formato da zona (charset `[A-Za-z0-9._~-]`/≤200) pula a zona e vai
  // direto ao legado com a trava de flag — nunca 503/404 por formato legado.
  if (!numeroPublicoP4208Valido(numero) || token.length < TOKEN_LEGADO_MIN || token.length > TOKEN_LEGADO_MAX) {
    return null;
  }

  if (tokenPublicoP4208Valido(token)) {
    const zona = await consultarZonaPublicoP4208({
      numero,
      token,
      pin: input.pin ?? null,
      comprovantePin: input.comprovantePin ?? null,
      ...(input.headers ? { headers: input.headers } : {}),
    });
    if (zona.tipo === "ok") return zona.tracking;
    if (zona.tipo === "muitas_requisicoes") throw new P4208MuitasRequisicoesError(zona.retryAfterSec);
    if (zona.tipo === "indisponivel") throw new P4208IndisponivelError();
  }
  return consultarTrackingLegadoComTravaDeFlag(numero, token);
}

async function verificarPinLegadoComTravaDeFlag(
  numero: string,
  pin: string,
): Promise<{ numero: string } | null> {
  if (!pinPublicoP4208Valido(pin)) return null;
  const row = await lerLinhaTrackingLegada(numero);
  if (!row || !row.pin_hash) return null;
  if (!hashesIguais(row.pin_hash, hashTokenPublico(pin))) return null;
  const estado = await estadoFlagRastreioP4208(row.organization_id);
  if (estado === "ligado") return null;
  if (estado === "indisponivel") throw new P4208IndisponivelError();
  return { numero: row.numero };
}

/**
 * PIN do tracking público (POST /public/tracking/:numero/verify).
 *
 * Com `token` (link P4.2-08): chama `verificar-pin` da zona com HMAC e, no
 * sucesso, devolve o `comprovantePin`/`expiraEm` que a rota grava em cookie
 * HttpOnly (nunca em JSON/log). Sem `token` ou 404 uniforme da zona: legado
 * com a trava de flag (PIN 6 dígitos `^\d{6}$`, hash SHA-256 da linha G2).
 * PIN ausente/malformado/errado e número inexistente respondem `null` (404
 * uniforme); 429/503 sobem como `P4208MuitasRequisicoesError`/
 * `P4208IndisponivelError`.
 */
export async function verificarPinTrackingPublico(input: {
  numero: string;
  pin: string;
  token?: string | null;
  headers?: Headers;
}): Promise<{ numero: string; comprovantePin?: string; expiraEm?: string } | null> {
  const numero = typeof input.numero === "string" ? input.numero.trim() : "";
  const pin = typeof input.pin === "string" ? input.pin.trim() : "";
  if (!numeroPublicoP4208Valido(numero)) return null;
  const token = typeof input.token === "string" ? input.token.trim() : "";
  if (tokenPublicoP4208Valido(token)) {
    const zona = await verificarPinZonaPublicoP4208({
      numero,
      token,
      pin: pinPublicoP4208Valido(pin) ? pin : null,
      ...(input.headers ? { headers: input.headers } : {}),
    });
    if (zona.tipo === "ok") {
      return { numero, comprovantePin: zona.comprovantePin, expiraEm: zona.expiraEm };
    }
    if (zona.tipo === "muitas_requisicoes") throw new P4208MuitasRequisicoesError(zona.retryAfterSec);
    if (zona.tipo === "indisponivel") throw new P4208IndisponivelError();
  }
  return verificarPinLegadoComTravaDeFlag(numero, pin);
}

export async function consultarInspecaoPublica(input: {
  token: string | null | undefined;
  org?: string | null;
}): Promise<InspecaoPublica | null> {
  const token = typeof input.token === "string" ? input.token.trim() : "";
  if (!TOKEN_FORTE_RE.test(token)) return null;

  // ADV-PUB-03: o `?org=` vai na MESMA consulta via embed do FK
  // `expedicao_inspecoes_publicas.organization_id -> organizations(id)`.
  // Antes, token existente + org divergente fazia uma 2ª query em
  // `organizations` só para comparar o slug, enquanto token inexistente
  // parava na 1ª — diferença de um round trip que virava oráculo de tempo.
  // Com `!inner`, os dois 404 (e o 200 com org certa) fazem 1 consulta só.
  const org = typeof input.org === "string" ? input.org.trim() : "";
  const admin = createAdminClient();
  let consulta = admin
    .from("expedicao_inspecoes_publicas")
    .select(
      "id, organization_id, token_hash, titulo, descricao, status, expira_em, organizations!inner(slug)",
    )
    .eq("token_hash", hashTokenPublico(token));
  if (org.length > 0) consulta = consulta.eq("organizations.slug", org);
  const { data, error } = await consulta.maybeSingle();
  if (error || !data) return null;
  const row = data as InspecaoRow;
  if (row.status !== "ativa") return null;
  if (row.expira_em && new Date(row.expira_em).getTime() <= Date.now()) return null;
  return {
    formulario: {
      titulo: (row.titulo ?? "").slice(0, 120) || "Inspeção",
      descricao: (row.descricao ?? "").slice(0, 2000),
    },
    pode_responder: true,
  };
}

/** Resposta do formulário público: só token forte de inspeção ativa grava. */
export async function enviarRespostaInspecao(input: {
  token: string;
  resposta: string;
  texto?: string | null;
}): Promise<{ id: string } | null> {
  const token = typeof input.token === "string" ? input.token.trim() : "";
  if (!TOKEN_FORTE_RE.test(token)) return null;
  const resposta = typeof input.resposta === "string" ? input.resposta.trim().slice(0, 2000) : "";
  if (resposta.length === 0) return null;
  const texto =
    typeof input.texto === "string" && input.texto.trim().length > 0
      ? input.texto.trim().slice(0, 4000)
      : null;

  const admin = createAdminClient();
  const { data, error } = await admin
    .from("expedicao_inspecoes_publicas")
    .select("id, organization_id, status, expira_em")
    .eq("token_hash", hashTokenPublico(token))
    .maybeSingle();
  if (error || !data) return null;
  const row = data as Pick<InspecaoRow, "id" | "organization_id" | "status" | "expira_em">;
  if (row.status !== "ativa") return null;
  if (row.expira_em && new Date(row.expira_em).getTime() <= Date.now()) return null;

  const { data: inserido, error: erroInsert } = await admin
    .from("expedicao_inspecao_respostas")
    .insert({
      organization_id: row.organization_id,
      inspecao_id: row.id,
      resposta,
      texto,
    })
    .select("id")
    .maybeSingle();
  if (erroInsert || !inserido) return null;
  return { id: (inserido as { id: string }).id };
}
