/**
 * Structured JSON logger (zero-deps, pino-style API).
 *
 * Used in API routes and workers. Output is one JSON line per call so log
 * aggregators (Vercel runtime logs, Sentry breadcrumb sinks, etc.) can index
 * arbitrary fields without parsing free-form strings.
 *
 * Never log secrets, raw tokens, message bodies, CPF, or phone numbers.
 * A redação de segredos é uma segunda barreira: chaves com token/secret/
 * password/senha/authorization/api_key/cookie/credential viram `[redacted]`,
 * inclusive aninhadas e em arrays, e strings com `Bearer ...` também são
 * mascaradas. O valor original nunca é mutado.
 */

export type LogContext = Record<string, unknown>;

const CHAVE_SENSIVEL =
  /(token|secret|password|senha|passwd|authorization|api[_-]?key|apikey|cookie|credential|private[_-]?key)/i;

const BEARER_NO_TEXTO = /\bBearer\s+[A-Za-z0-9._~+/=-]+/gi;

function redigirValor(valor: unknown, vistos: WeakSet<object>): unknown {
  if (typeof valor === "string") {
    return valor.replace(BEARER_NO_TEXTO, "Bearer [redacted]");
  }
  if (valor === null || typeof valor !== "object") return valor;
  if (valor instanceof Date) return valor.toISOString();
  if (vistos.has(valor)) return "[circular]";
  vistos.add(valor);
  try {
    if (Array.isArray(valor)) {
      return valor.map((item) => redigirValor(item, vistos));
    }
    const saida: Record<string, unknown> = {};
    for (const [chave, item] of Object.entries(valor as Record<string, unknown>)) {
      saida[chave] = CHAVE_SENSIVEL.test(chave) ? "[redacted]" : redigirValor(item, vistos);
    }
    return saida;
  } finally {
    vistos.delete(valor);
  }
}

/** Devolve uma cópia do contexto com segredos mascarados. */
export function redigirContexto(ctx: LogContext): LogContext {
  return redigirValor(ctx, new WeakSet<object>()) as LogContext;
}

function fmt(level: string, msg: string, ctx?: LogContext): string {
  return JSON.stringify({
    level,
    msg,
    ts: new Date().toISOString(),
    ...(ctx ? redigirContexto(ctx) : {}),
  });
}

export const logger = {
  info(msg: string, ctx?: LogContext): void {
    console.log(fmt("info", msg, ctx));
  },
  warn(msg: string, ctx?: LogContext): void {
    console.warn(fmt("warn", msg, ctx));
  },
  error(msg: string, ctx?: LogContext): void {
    console.error(fmt("error", msg, ctx));
  },
  debug(msg: string, ctx?: LogContext): void {
    if (process.env.NODE_ENV === "development") {
      console.log(fmt("debug", msg, ctx));
    }
  },
};
