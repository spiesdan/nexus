/**
 * Regras puras da fila de aprovação por passo (B-7):
 *  - hash canônico dos args (sha256) — amarra a aprovação ao pedido original;
 *  - redação dos args para auditoria (nunca PII/segredo original no log);
 *  - mensagens ao modelo e resumo seguro para a UI;
 *  - quem é "ator de IA" (agente ou papel ai_operator).
 */
import { createHash } from "node:crypto";

import { anonymize } from "@/lib/ai/anonymize";

export const JANELA_APROVACAO_MS = 24 * 60 * 60 * 1000;

export const STATUS_APROVACAO = [
  "pending",
  "approved",
  "rejected",
  "expired",
  "executed",
  "failed",
] as const;
export type StatusAprovacao = (typeof STATUS_APROVACAO)[number];

/** Resumo exibido na lista/UI — nunca deriva dos args nem expõe PII. */
export const RESUMO_APROVACAO_SEM_PII =
  "Ação crítica pedida pelo agente; os detalhes do pedido ficam protegidos até a decisão.";

const CNPJ_RX = /\b\d{2}\.?\d{3}\.?\d{3}\/?\d{4}-?\d{2}\b/g;
const UUID_RX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function ehAgenteDeIA(
  ator: { type?: string } | null | undefined,
  papel?: string | null,
): boolean {
  return ator?.type === "ai_agent" || papel === "ai_operator";
}

export function hashCanonicoDeArgs(args: Record<string, unknown>): string {
  return createHash("sha256").update(JSON.stringify(ordenar(args))).digest("hex");
}

function ordenar(valor: unknown): unknown {
  if (Array.isArray(valor)) return valor.map(ordenar);
  if (valor && typeof valor === "object") {
    return Object.fromEntries(
      Object.entries(valor as Record<string, unknown>)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([k, v]) => [k, ordenar(v)]),
    );
  }
  return valor;
}

/**
 * Redator de auditoria (B-7) com a MESMA régua do B-1 (`lib/mcp/audit.ts`):
 * por chave (segredos + PII + campos livres reais das tools, inclusive
 * `legenda`), por valor em qualquer string (e-mail, Bearer, CNPJ, CPF,
 * telefone BR, CEP), chave dinâmica com PII neutralizada, sem mutação e com
 * limites de profundidade/itens. Enquanto o B-1 não estiver mergeado, este
 * bloco é a cópia fiel (com `legenda`); ao mergear o #1331, trocar por
 * `redactArgs` importado de `@/lib/mcp/audit`.
 */
const MAX_DEPTH_REDACT = 6;
const MAX_ITEMS_REDACT = 50;
const MAX_STRING_CHARS = 500;

function normalizarChave(chave: string): string {
  return chave
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

const SENSITIVE_KEY_TOKENS = new Set([
  "authorization",
  "token",
  "password",
  "senha",
  "passwd",
  "secret",
  "client",
  "bearer",
  "cookie",
  "credential",
  "private",
  "apikey",
  "email",
  "mail",
  "phone",
  "telefone",
  "whatsapp",
  "celular",
  "cpf",
  "cnpj",
  "documento",
  "nome",
  "name",
  "body",
  "mensagem",
  "message",
  "text",
  "texto",
  "reason",
  "motivo",
  "endereco",
  "address",
  "cep",
  "birthdate",
  "data_nascimento",
  "nascimento",
  "notes",
  "note",
  "headline",
  "content",
  "conteudo",
  "trecho",
  "subject",
  "assunto",
  "observacao",
  "observacoes",
  "corpo",
  "titulo",
  "title",
  "description",
  "descricao",
  "promise",
  "promessa",
  "context",
  "contexto",
  "pergunta",
  // F1 B-7: legenda de foto (crm_send_product_photo, até 300 chars)
  "legenda",
]);

const SENSITIVE_KEY_COMPACT = new Set([
  "authorization",
  "accesstoken",
  "refreshtoken",
  "apikey",
  "clientsecret",
  "privatekey",
  "phonenumber",
  "fullname",
  "displayname",
  "datanascimento",
  "email",
  "telefone",
  "legenda",
]);

const CHAVES_PROIBIDAS = new Set(["__proto__", "constructor", "prototype"]);

function chaveSensivel(chave: string): boolean {
  if (CHAVES_PROIBIDAS.has(chave)) return true;
  const normal = normalizarChave(chave);
  if (normal === "") return false;
  if (normal === "valor") return true;
  const compact = normal.replace(/_/g, "");
  if (SENSITIVE_KEY_COMPACT.has(compact)) return true;
  return normal
    .split("_")
    .filter(Boolean)
    .some((token) => SENSITIVE_KEY_TOKENS.has(token));
}

function redigirPiiEmString(texto: string): string {
  let out = texto;
  out = out.replace(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g, "[email]");
  out = out.replace(/\bBearer\s+[A-Za-z0-9._~+/=-]+/gi, "[redacted]");
  out = out.replace(/\b\d{2}\.?\d{3}\.?\d{3}\/?\d{4}-?\d{2}\b/g, "[cnpj]");
  out = out.replace(/\b\d{3}\.?\d{3}\.?\d{3}-?\d{2}\b/g, "[cpf]");
  out = out.replace(
    /(?<!\d)(?:\+?55[\s.-]*)?\(?\d{2}\)?[\s.-]*9?\d{4,5}[\s.-]?\d{4}(?!\d)/g,
    "[telefone]",
  );
  out = out.replace(/(?<![\d-])\d{5}-?\d{3}(?![\d-])/g, "[cep]");
  return out;
}

function redigirString(texto: string, limite: number, marcarTruncamento: boolean): string {
  if (UUID_RX.test(texto.trim())) return texto;
  const redigido = redigirPiiEmString(texto);
  if (redigido.length <= limite) return redigido;
  const cortado = redigido.slice(0, limite);
  return marcarTruncamento ? `${cortado}...[truncated]` : cortado;
}

export function redigirTextoParaAuditoria(texto: string): string {
  if (UUID_RX.test(texto.trim())) return texto;
  const semCnpj = texto.replace(CNPJ_RX, "[CNPJ]");
  const redigido = redigirPiiEmString(anonymize(semCnpj).anonymized);
  return redigido.length > MAX_STRING_CHARS
    ? `${redigido.slice(0, MAX_STRING_CHARS)}...[truncated]`
    : redigido;
}

function redigirValor(valor: unknown, profundidade: number, vistos: WeakSet<object>): unknown {
  if (typeof valor === "string") return redigirString(valor, MAX_STRING_CHARS, true);
  if (valor === null || typeof valor !== "object") return valor;
  if (valor instanceof Date) return valor;
  if (profundidade > MAX_DEPTH_REDACT) return "[truncated]";
  if (vistos.has(valor)) return "[truncated]";
  vistos.add(valor);
  try {
    if (Array.isArray(valor)) {
      const saida = valor
        .slice(0, MAX_ITEMS_REDACT)
        .map((item) => redigirValor(item, profundidade + 1, vistos));
      if (valor.length > MAX_ITEMS_REDACT) saida.push("[truncated]");
      return saida;
    }
    const entradas = Object.entries(valor as Record<string, unknown>);
    const saida: Record<string, unknown> = {};
    for (const [chave, item] of entradas.slice(0, MAX_ITEMS_REDACT)) {
      if (CHAVES_PROIBIDAS.has(chave)) continue;
      const chaveSaida = redigirPiiEmString(chave) !== chave ? "[redacted]" : chave;
      if (chaveSaida in saida) continue;
      saida[chaveSaida] = chaveSensivel(chave)
        ? "[redacted]"
        : redigirValor(item, profundidade + 1, vistos);
    }
    if (entradas.length > MAX_ITEMS_REDACT) saida.__truncated__ = "[truncated]";
    return saida;
  } finally {
    vistos.delete(valor);
  }
}

/** Versão recursiva e sem mutação dos args para metadata de auditoria/log. */
export function redigirArgsParaAuditoria(args: Record<string, unknown>): Record<string, unknown> {
  if (args === null || typeof args !== "object" || Array.isArray(args)) return {};
  return redigirValor(args, 0, new WeakSet<object>()) as Record<string, unknown>;
}

export function sanitizarErroParaAuditoria(erro: unknown): string {
  const texto = erro instanceof Error ? erro.message : String(erro ?? "Erro desconhecido.");
  return redigirTextoParaAuditoria(texto);
}

export function mensagemDePendencia(id: string): string {
  return `acao critica enviada para aprovacao humana; nao executada; id=${id}`;
}

export function mensagemJaDecidida(id: string, status: string): string {
  return `acao critica ja decidida (${status}); nao reexecutada; id=${id}`;
}
