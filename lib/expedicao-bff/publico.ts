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

export interface TrackingPublico {
  numero: string;
  status: string;
  atualizado_em: string | null;
  eventos: Array<{ descricao: string; criado_em: string | null }>;
}

export interface InspecaoPublica {
  formulario: { titulo: string; descricao: string };
  pode_responder: boolean;
}

const NUMERO_RE = /^[A-Za-z0-9._-]{4,80}$/;
const PIN_RE = /^\d{6}$/;
const TOKEN_FORTE_RE = /^[A-Za-z0-9._-]{32,200}$/;
const TOKEN_MAX = 512;
const STATUS_PERMITIDOS = new Set(["preparando", "em_rota", "entregue", "cancelado"]);

export function hashTokenPublico(valor: string): string {
  return createHash("sha256").update(valor, "utf8").digest("hex");
}

export type RotaPublicaPost = "tracking_verify" | "inspection_resposta";

/** Balde global dos POSTs públicos (tracking/verify + inspection/resposta). */
export const GLOBAL_PUBLICO_POST_POR_MINUTO = 5_000;
const JANELA_GLOBAL_POST_SEG = 60;

/**
 * Teto por credencial (número/token em hash) por minuto, somado ao limite por
 * IP da rota: um NAT compartilhado não estoura o balde da credencial no
 * primeiro erro, mas quem rotaciona `X-Forwarded-For` a cada tentativa não
 * passa do teto da credencial.
 */
export const LIMITE_CREDENCIAL_POR_ROTA: Record<RotaPublicaPost, number> = {
  tracking_verify: 15,
  inspection_resposta: 30,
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
  rota: RotaPublicaPost,
  limite: number,
  janelaSec: number,
  credencial?: string | null,
): Promise<{ permitido: boolean; retryAfterSec: number }> {
  const global = await checkRateLimit(
    "exp:publico:post:global",
    GLOBAL_PUBLICO_POST_POR_MINUTO,
    JANELA_GLOBAL_POST_SEG,
  );
  if (!global.allowed) {
    return { permitido: false, retryAfterSec: segundosAteVirarJanela(JANELA_GLOBAL_POST_SEG) };
  }

  const ip = ipDoCliente(headers);
  if (ip) {
    const porIp = await checkRateLimit(
      `exp:publico:post:${rota}:ip:${hashCurtoPublico(ip)}`,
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
      `exp:publico:post:${rota}:cred:${hashCurtoPublico(cred)}`,
      LIMITE_CREDENCIAL_POR_ROTA[rota],
      janelaSec,
    );
    if (!porCredencial.allowed) {
      return { permitido: false, retryAfterSec: segundosAteVirarJanela(janelaSec) };
    }
  }

  return { permitido: true, retryAfterSec: 0 };
}

/** Headers obrigatórios das respostas públicas (ADV-PUB-08). */
export const HEADERS_PUBLICOS = {
  "Cache-Control": "no-store",
  "Referrer-Policy": "no-referrer",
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

export async function consultarTrackingPublico(input: {
  numero: string;
  token: string | null | undefined;
}): Promise<TrackingPublico | null> {
  const numero = typeof input.numero === "string" ? input.numero.trim() : "";
  const token = typeof input.token === "string" ? input.token.trim() : "";
  if (!NUMERO_RE.test(numero) || token.length < 8 || token.length > TOKEN_MAX) return null;

  const admin = createAdminClient();
  const { data, error } = await admin
    .from("expedicao_tracking_publico")
    .select("numero, token_hash, pin_hash, status, atualizado_em, eventos")
    .eq("numero", numero)
    .maybeSingle();
  if (error || !data) return null;
  const row = data as TrackingRow;
  if (!hashesIguais(row.token_hash, hashTokenPublico(token))) return null;
  const status = STATUS_PERMITIDOS.has(row.status) ? row.status : "em_rota";
  return {
    numero: row.numero,
    status,
    atualizado_em: row.atualizado_em ?? null,
    eventos: normalizarEventos(row.eventos),
  };
}

export async function consultarInspecaoPublica(input: {
  token: string | null | undefined;
  org?: string | null;
}): Promise<InspecaoPublica | null> {
  const token = typeof input.token === "string" ? input.token.trim() : "";
  if (!TOKEN_FORTE_RE.test(token)) return null;

  const admin = createAdminClient();
  const { data, error } = await admin
    .from("expedicao_inspecoes_publicas")
    .select("id, organization_id, token_hash, titulo, descricao, status, expira_em")
    .eq("token_hash", hashTokenPublico(token))
    .maybeSingle();
  if (error || !data) return null;
  const row = data as InspecaoRow;
  if (row.status !== "ativa") return null;
  if (row.expira_em && new Date(row.expira_em).getTime() <= Date.now()) return null;

  const org = typeof input.org === "string" ? input.org.trim() : "";
  if (org.length > 0) {
    const { data: orgData, error: erroOrg } = await admin
      .from("organizations")
      .select("slug")
      .eq("id", row.organization_id)
      .maybeSingle();
    const slug = (orgData as { slug?: string } | null)?.slug ?? "";
    if (erroOrg || slug !== org) return null;
  }
  return {
    formulario: {
      titulo: (row.titulo ?? "").slice(0, 120) || "Inspeção",
      descricao: (row.descricao ?? "").slice(0, 2000),
    },
    pode_responder: true,
  };
}

/**
 * PIN do tracking público: mesmo caminho/retorno (null) para número inexistente
 * e PIN errado; comparação em tempo constante do hash do PIN.
 */
export async function verificarPinTrackingPublico(input: {
  numero: string;
  pin: string;
}): Promise<{ numero: string } | null> {
  const numero = typeof input.numero === "string" ? input.numero.trim() : "";
  const pin = typeof input.pin === "string" ? input.pin.trim() : "";
  if (!NUMERO_RE.test(numero)) return null;

  const admin = createAdminClient();
  const { data, error } = await admin
    .from("expedicao_tracking_publico")
    .select("numero, pin_hash")
    .eq("numero", numero)
    .maybeSingle();
  if (error || !data) return null;
  const row = data as { numero: string; pin_hash: string | null };
  if (!PIN_RE.test(pin) || !row.pin_hash) return null;
  if (!hashesIguais(row.pin_hash, hashTokenPublico(pin))) return null;
  return { numero: row.numero };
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
