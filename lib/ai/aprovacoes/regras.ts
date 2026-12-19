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
const CHAVE_SENSIVEL =
  /(secret|senha|password|passwd|token|authorization|bearer|cookie|credential|private[_-]?key|api[_-]?key|apikey|email|e-?mail|phone|telefone|whatsapp|celular|nome|name|full_name|display_name|body|mensagem|message|texto|text|reason|motivo|endereco|address|cep|cpf|cnpj|documento|birth|nascimento|notes?|note|headline|content|conteudo|trecho|subject|assunto)/i;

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

function normalizarChave(chave: string): string {
  return chave
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}

export function redigirTextoParaAuditoria(texto: string): string {
  // Identificadores operacionais (UUID) permanecem: não são PII e o padrão de
  // CEP/telefone poderia morder pedaços de um id. O nome da chave já foi
  // avaliado antes (chave sensível nunca chega aqui).
  if (UUID_RX.test(texto.trim())) return texto;
  const semCnpj = texto.replace(CNPJ_RX, "[CNPJ]");
  const redigido = anonymize(semCnpj).anonymized;
  return redigido.length > 500 ? `${redigido.slice(0, 500)}...[truncated]` : redigido;
}

function redigirValor(valor: unknown, profundidade: number, vistos: WeakSet<object>): unknown {
  if (profundidade > 6) return "[truncated]";
  if (typeof valor === "string") return redigirTextoParaAuditoria(valor);
  if (valor === null || typeof valor !== "object") return valor;
  if (vistos.has(valor)) return "[truncated]";
  vistos.add(valor);
  if (Array.isArray(valor)) {
    if (valor.length > 50) return "[truncated]";
    return valor.map((v) => redigirValor(v, profundidade + 1, vistos));
  }
  const registros = Object.entries(valor as Record<string, unknown>);
  if (registros.length > 50) return "[truncated]";
  const out: Record<string, unknown> = {};
  for (const [chave, valorDaChave] of registros) {
    // Neutraliza chaves perigosas de protótipo (mesmo cuidado do B-1).
    if (chave === "__proto__" || chave === "constructor" || chave === "prototype") continue;
    out[chave] = CHAVE_SENSIVEL.test(normalizarChave(chave))
      ? "[redacted]"
      : redigirValor(valorDaChave, profundidade + 1, vistos);
  }
  return out;
}

/** Versão recursiva e sem mutação dos args para metadata de auditoria/log. */
export function redigirArgsParaAuditoria(args: Record<string, unknown>): Record<string, unknown> {
  const resultado = redigirValor(args, 0, new WeakSet());
  return resultado && typeof resultado === "object" && !Array.isArray(resultado)
    ? (resultado as Record<string, unknown>)
    : { valor: resultado };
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
