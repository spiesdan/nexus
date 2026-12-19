/**
 * Audit log dedicado para tool calls MCP.
 *
 * Spec 11 §6: cada tool call gera 1 entrada em `api_audit_log` com
 * `action='mcp.tool_called'`, `actor_type='ai_agent'` (quando aplicavel),
 * `actor_api_token_id=<token>`, `resource_type='mcp_tool'`, `resource_id=<tool_name>`.
 *
 * Fire-and-forget: falha de write nunca bloqueia retorno da tool.
 *
 * B-1 (Plano 04 / G-SEG1): `api_audit_log.metadata.args` não pode guardar PII
 * em claro. A redação é por chave (segredos + PII, inclusive chaves compostas e
 * os campos livres/operacionais das tools MCP — errata F1: `valor` exato,
 * `observacao/observacoes`, `corpo`, `titulo/title`, `descricao/description`,
 * `promise/promessa`, `context/contexto`, `pergunta`) e por valor em qualquer
 * string (CPF, CNPJ, telefone BR, e-mail e CEP). Chaves de objeto que elas
 * mesmas carregam PII (mapas dinâmicos) são neutralizadas para `[redacted]`. A
 * recursão limita profundidade e itens/chaves, não muta o objeto de entrada e
 * neutraliza `__proto__`/`constructor`/`prototype`. O mesmo redator vale para
 * `errorMessage` e `resultSummary`, antes dos cortes de tamanho existentes.
 *
 * Linhas antigas de `api_audit_log` não são apagadas nem reescritas por este
 * módulo (dívida residual de P-1, registrada no handoff do Plano 04).
 */
import { audit } from "@/lib/audit";
import type { McpContext } from "./types";

interface AuditMcpToolCallInput {
  ctx: McpContext;
  toolName: string;
  args: Record<string, unknown>;
  durationMs: number;
  success: boolean;
  errorMessage?: string;
  resultSummary?: string;
}

/** Limites da redação recursiva (spec §2): estouro vira "[truncated]". */
export const MAX_DEPTH_REDACT = 6;
export const MAX_ITEMS_REDACT = 50;
const MAX_STRING_CHARS = 500;

/** Normaliza chave: sem acento, caixa baixa, camelCase separado e pontuação → `_`. */
function normalizarChave(chave: string): string {
  return chave
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

/**
 * Tokens que, sozinhos ou dentro de chave composta (`nome_cliente`,
 * `customer_email`, `phone_number`), marcam segredo ou PII.
 */
const SENSITIVE_KEY_TOKENS = new Set([
  // segredos atuais e correlatos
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
  // PII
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
  // errata F1: campos livres/operacionais reais das tools MCP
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
]);

/** Chaves concatenadas (sem `_`) que também são sensíveis. */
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
]);

const CHAVES_PROIBIDAS = new Set(["__proto__", "constructor", "prototype"]);

function chaveSensivel(chave: string): boolean {
  if (CHAVES_PROIBIDAS.has(chave)) return true;
  const normal = normalizarChave(chave);
  if (normal === "") return false;
  // F1: `valor` é o campo livre de `crm_propose_contact_field` (nome/e-mail/CPF
  // etc.). Igualdade EXATA de propósito: `valor_cents`/`value_cents` são
  // operacionais e precisam continuar visíveis na trilha.
  if (normal === "valor") return true;
  const compact = normal.replace(/_/g, "");
  if (SENSITIVE_KEY_COMPACT.has(compact)) return true;
  return normal
    .split("_")
    .filter(Boolean)
    .some((token) => SENSITIVE_KEY_TOKENS.has(token));
}

/**
 * Padrões de PII por valor em string. Ordem importa: e-mail e CNPJ antes de
 * telefone/CEP, CPF antes de CEP (formatos numéricos se sobrepõem).
 */
function redigirPiiEmString(texto: string): string {
  let out = texto;
  // e-mail
  out = out.replace(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g, "[email]");
  // Bearer <token> (segredo em valor de erro/summary)
  out = out.replace(/\bBearer\s+[A-Za-z0-9._~+/=-]+/gi, "[redacted]");
  // CNPJ formatado ou 14 dígitos
  out = out.replace(/\b\d{2}\.?\d{3}\.?\d{3}\/?\d{4}-?\d{2}\b/g, "[cnpj]");
  // CPF formatado ou 11 dígitos
  out = out.replace(/\b\d{3}\.?\d{3}\.?\d{3}-?\d{2}\b/g, "[cpf]");
  // Telefone BR: DDI +55 opcional, DDD obrigatório, 8/9 dígitos.
  out = out.replace(
    /(?<!\d)(?:\+?55[\s.-]*)?\(?\d{2}\)?[\s.-]*9?\d{4,5}[\s.-]?\d{4}(?!\d)/g,
    "[telefone]",
  );
  // CEP formatado (12345-678) ou 8 dígitos corridos. As bordas negam dígito ou
  // hífen adjacente para não mutilar UUID (`33333333-3333-...` virava `[cep]-...`).
  out = out.replace(/(?<![\d-])\d{5}-?\d{3}(?![\d-])/g, "[cep]");
  return out;
}

function redigirString(
  texto: string,
  limite: number,
  marcarTruncamento: boolean,
): string {
  const redigido = redigirPiiEmString(texto);
  if (redigido.length <= limite) return redigido;
  const cortado = redigido.slice(0, limite);
  return marcarTruncamento ? `${cortado}...[truncated]` : cortado;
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
      // F1 (observação): mapa de chave dinâmica pode carregar PII na própria
      // chave (`{"joana@example.com": ...}`). Neutraliza a chave na mesma passada.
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

/**
 * Redige argumentos de tool MCP sem mutar a entrada. Exportado para teste
 * direto e para quem quiser reutilizar a mesma régua antes de persistir.
 */
export function redactArgs(args: Record<string, unknown>): Record<string, unknown> {
  if (args === null || typeof args !== "object" || Array.isArray(args)) return {};
  return redigirValor(args, 0, new WeakSet<object>()) as Record<string, unknown>;
}

export async function auditMcpToolCall(input: AuditMcpToolCallInput): Promise<void> {
  const { ctx, toolName, args, durationMs, success, errorMessage, resultSummary } = input;

  const metadata: Record<string, unknown> = {
    actor_type: ctx.actor.type,
    actor_id: ctx.actor.id,
    tool_name: toolName,
    args: redactArgs(args),
    duration_ms: durationMs,
    success,
  };

  if (resultSummary) {
    metadata.result_summary = redigirString(resultSummary, 280, false);
  }
  if (errorMessage) {
    metadata.error = redigirString(errorMessage, 500, false);
  }
  if (ctx.actor.type === "ai_agent" && ctx.actor.api_token_id) {
    metadata.actor_api_token_id = ctx.actor.api_token_id;
  }

  await audit({
    action: "mcp.tool_called",
    // Quem age via MCP é um TOKEN, nunca uma linha de auth.users: para um token
    // comum, ctx.actor.id é o id do próprio token (lib/mcp/auth.ts), e mandá-lo
    // como actorUserId estourava a FK api_audit_log_actor_user_id_fkey. O ator
    // já fica registrado em actorApiTokenId e em metadata.actor_id.
    actorUserId: null,
    actorApiTokenId: ctx.apiTokenId,
    organizationId: ctx.organizationId,
    resourceType: "mcp_tool",
    // `resource_id` é uuid no banco; o nome da tool ia aqui como texto e o
    // insert morria com "invalid input syntax for type uuid: crm_create_lead".
    // O nome já viaja em metadata.tool_name, que é jsonb.
    resourceId: null,
    requestId: ctx.requestId,
    metadata,
  });
}
