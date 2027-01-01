/**
 * Erros do BFF do rastreio P4.2-08 (`p4208-v1`).
 *
 * - `P4208IndisponivelError`: falha fechada (config/segredo/zona/DB/cache) →
 *   503 sem detalhe, nunca vaza causa interna.
 * - `P4208MuitasRequisicoesError`: 429 com `Retry-After` inteiro ≥ 1.
 * - `P4208ErroZonaError` (só console): 4xx de negócio da zona preservado com
 *   status e envelope flat `{ error, codigo, erros? }`.
 *
 * Nenhum erro carrega corpo, token, PIN, credencial ou IP em mensagem/log.
 */
export class P4208IndisponivelError extends Error {
  constructor(message = "Rastreamento indisponível.") {
    super(message);
    this.name = "P4208IndisponivelError";
  }
}

export class P4208MuitasRequisicoesError extends Error {
  readonly retryAfterSec: number;

  constructor(retryAfterSec: number) {
    super("Muitas requisições.");
    this.name = "P4208MuitasRequisicoesError";
    this.retryAfterSec = Number.isFinite(retryAfterSec) ? Math.max(1, Math.trunc(retryAfterSec)) : 1;
  }
}

export class P4208ErroZonaError extends Error {
  readonly status: number;
  readonly corpo: Record<string, unknown>;
  readonly retryAfterSec: number | null;

  constructor(
    status: number,
    corpo: Record<string, unknown>,
    retryAfterSec: number | null = null,
  ) {
    const mensagem = typeof corpo.error === "string" ? corpo.error : "Requisição inválida.";
    super(mensagem);
    this.name = "P4208ErroZonaError";
    this.status = status;
    this.corpo = corpo;
    this.retryAfterSec = retryAfterSec;
  }
}
