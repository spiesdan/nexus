/**
 * LOG DE CONSULTA DE IA — hash HMAC-SHA256 + metadados fechados (P-3).
 *
 * O texto digitado pelo usuário NUNCA vai para log, event_log ou tabela: só o
 * digest HMAC e chaves de uma allowlist. O pepper explícito (32+ bytes em
 * `AI_QUERY_LOG_PEPPER`) vence; ausente, deriva via HKDF-SHA256 do
 * `INTERNAL_SECRET` com salt/info próprios (não reutiliza a derivação do
 * orçamento). Valor explícito curto é rejeitado (fail-closed apenas no
 * registro: nunca se usa texto cru como fallback).
 */
import { createHmac, hkdfSync } from "node:crypto";

import { logger } from "@/lib/logger";

export const BYTES_MINIMOS_DO_PEPPER_DE_LOG = 32;
export const BYTES_MINIMOS_DO_SEGREDO_DE_LOG = 32;

const SALT = "nexus:ai-query-log:v1";
const INFO = "ai-query-log:pepper:v1";

export type OrigemDoPepperDeLog = "env" | "derived" | "invalid";

export interface PepperDoLog {
  pepper: string;
  origem: OrigemDoPepperDeLog;
  fingerprint: string;
}

export class PepperDeLogInvalidoError extends Error {
  constructor(motivo = "Pepper do log de consulta inválido.") {
    super(motivo);
    this.name = "PepperDeLogInvalidoError";
  }
}

function bytes(valor: string): number {
  return Buffer.byteLength(valor, "utf8");
}

/** Normalização do texto antes do digest: trim + colapso de espaços. */
function normalizarTextoDeConsulta(texto: string): string {
  return texto.trim().replace(/\s+/g, " ");
}

export function derivarPepperDoLogDeConsultas(segredoInterno: string): string {
  if (bytes(segredoInterno) < BYTES_MINIMOS_DO_SEGREDO_DE_LOG) {
    throw new PepperDeLogInvalidoError(
      `INTERNAL_SECRET ausente ou com menos de ${BYTES_MINIMOS_DO_SEGREDO_DE_LOG} bytes: não há como derivar o pepper do log de consulta.`,
    );
  }
  const derivado = hkdfSync(
    "sha256",
    Buffer.from(segredoInterno, "utf8"),
    Buffer.from(SALT, "utf8"),
    Buffer.from(INFO, "utf8"),
    BYTES_MINIMOS_DO_PEPPER_DE_LOG,
  );
  return Buffer.from(derivado).toString("base64url");
}

export function fingerprintDoPepperDeLog(pepper: string): string {
  return createHmac("sha256", pepper).update("fingerprint").digest("hex").slice(0, 8);
}

export function resolverPepperDoLogDeConsultas(entrada: {
  explicito: string | undefined;
  segredoInterno: string | undefined;
}): PepperDoLog {
  const explicito = (entrada.explicito ?? "").trim();
  if (explicito !== "") {
    if (bytes(explicito) < BYTES_MINIMOS_DO_PEPPER_DE_LOG) {
      throw new PepperDeLogInvalidoError(
        `AI_QUERY_LOG_PEPPER com menos de ${BYTES_MINIMOS_DO_PEPPER_DE_LOG} bytes: o hash de log não será usado.`,
      );
    }
    return {
      pepper: explicito,
      origem: "env",
      fingerprint: fingerprintDoPepperDeLog(explicito),
    };
  }
  const segredo = (entrada.segredoInterno ?? "").trim();
  if (bytes(segredo) < BYTES_MINIMOS_DO_SEGREDO_DE_LOG) {
    throw new PepperDeLogInvalidoError(
      `INTERNAL_SECRET ausente ou com menos de ${BYTES_MINIMOS_DO_SEGREDO_DE_LOG} bytes: não há como derivar o pepper do log de consulta.`,
    );
  }
  const derivado = derivarPepperDoLogDeConsultas(segredo);
  return {
    pepper: derivado,
    origem: "derived",
    fingerprint: fingerprintDoPepperDeLog(derivado),
  };
}

export function pepperDoLogDeConsulta(): PepperDoLog {
  return resolverPepperDoLogDeConsultas({
    explicito: process.env.AI_QUERY_LOG_PEPPER,
    segredoInterno: process.env.INTERNAL_SECRET,
  });
}

/** HMAC-SHA256 hex (64 chars) do texto normalizado; nunca devolve o texto. */
export function hashDaConsulta(texto: string): string {
  const pepper = pepperDoLogDeConsulta().pepper;
  return createHmac("sha256", pepper)
    .update(normalizarTextoDeConsulta(texto), "utf8")
    .digest("hex");
}

const FILTROS_PERMITIDOS = ["entidade", "de", "ate", "status", "limite", "tem_status", "recurso"] as const;

function sanitizarFiltros(filtros: unknown): Record<string, string | number | boolean> | undefined {
  if (!filtros || typeof filtros !== "object" || Array.isArray(filtros)) return undefined;
  const origem = filtros as Record<string, unknown>;
  const saida: Record<string, string | number | boolean> = {};
  for (const chave of FILTROS_PERMITIDOS) {
    const valor = origem[chave];
    if (valor === undefined || valor === null) continue;
    if (chave === "entidade" && typeof valor === "string" && /^[a-z_]{1,20}$/.test(valor)) {
      saida[chave] = valor;
    } else if ((chave === "de" || chave === "ate") && typeof valor === "string" && /^\d{4}-\d{2}-\d{2}$/.test(valor)) {
      saida[chave] = valor;
    } else if (chave === "status" && typeof valor === "string" && /^[a-z_]{1,40}$/.test(valor)) {
      saida[chave] = valor;
    } else if (chave === "limite" && typeof valor === "number" && Number.isFinite(valor)) {
      saida[chave] = Math.trunc(valor);
    } else if (chave === "tem_status" && typeof valor === "boolean") {
      saida[chave] = valor;
    } else if (chave === "recurso" && typeof valor === "string" && /^[a-z0-9_]{1,20}$/.test(valor)) {
      saida[chave] = valor;
    }
  }
  return Object.keys(saida).length > 0 ? saida : undefined;
}

export interface MetadadosDaConsulta {
  organization_id: string;
  user_id?: string;
  role: string;
  feature: string;
  filtros?: Record<string, string | number | boolean>;
  result_count?: number;
  top_score?: number | null;
  threshold?: number | null;
  model_id?: string | null;
}

/**
 * Allowlist de metadados: qualquer tentativa de passar pergunta/texto/body/
 * e-mail/CPF/telefone é ignorada por construção (só as chaves abaixo saem).
 */
export function metadadosDaConsulta(entrada: {
  organizationId: string;
  userId?: string | null;
  role: string;
  feature: string;
  filtros?: unknown;
  resultCount?: number;
  topScore?: number | null;
  threshold?: number | null;
  modelId?: string | null;
}): MetadadosDaConsulta {
  const saida: MetadadosDaConsulta = {
    organization_id: entrada.organizationId,
    role: entrada.role.slice(0, 40),
    feature: entrada.feature.slice(0, 40),
  };
  if (typeof entrada.userId === "string" && entrada.userId.trim() !== "") {
    saida.user_id = entrada.userId;
  }
  const filtros = sanitizarFiltros(entrada.filtros);
  if (filtros) saida.filtros = filtros;
  if (typeof entrada.resultCount === "number" && Number.isFinite(entrada.resultCount)) {
    saida.result_count = Math.max(0, Math.trunc(entrada.resultCount));
  }
  if (entrada.topScore === null || (typeof entrada.topScore === "number" && Number.isFinite(entrada.topScore))) {
    saida.top_score = entrada.topScore;
  }
  if (entrada.threshold === null || (typeof entrada.threshold === "number" && Number.isFinite(entrada.threshold))) {
    saida.threshold = entrada.threshold;
  }
  if (typeof entrada.modelId === "string" && entrada.modelId.trim() !== "") {
    saida.model_id = entrada.modelId.slice(0, 120);
  }
  return saida;
}

/**
 * Registro best-effort: nunca lança e nunca grava texto cru. No Plano 05 não
 * há schema novo nem tabela própria — o registro é uma linha estruturada no
 * logger, hash + metadados whitelisted. Se o pepper estiver inválido, omite a
 * linha (fail-closed) em vez de cair para o texto.
 */
export function registrarConsultaIA(entrada: {
  texto: string;
  organizationId: string;
  userId?: string | null;
  role: string;
  feature: string;
  filtros?: unknown;
  resultCount?: number;
  topScore?: number | null;
  threshold?: number | null;
  modelId?: string | null;
}): boolean {
  try {
    const consultaHash = hashDaConsulta(entrada.texto);
    const metadados = metadadosDaConsulta(entrada);
    logger.info("[ia.consulta]", { consulta_hash: consultaHash, ...metadados });
    return true;
  } catch {
    return false;
  }
}
