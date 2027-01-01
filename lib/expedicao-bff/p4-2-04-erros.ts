/**
 * P4.2-04 (turnos/horas) — erros do serviço BFF→zona. 4xx de negócio da zona
 * (400/404/409/413/415/422/429) são preservados; qualquer falha de
 * credencial/transporte/envelope/401/403/5xx vira P4204IndisponivelError (503
 * fixo `{"error":"Turnos indisponível.","codigo":"indisponivel"}`).
 */
export class P4204IndisponivelError extends Error {
  constructor() {
    super("indisponivel");
    this.name = "P4204IndisponivelError";
  }
}

export class P4204ErroZonaError extends Error {
  constructor(
    public readonly status: number,
    public readonly corpo: Record<string, unknown>,
    public readonly retryAfterSec: number | null = null,
  ) {
    super("erro_zona");
    this.name = "P4204ErroZonaError";
  }
}

export class P4204MuitasRequisicoesError extends Error {
  constructor(public readonly retryAfterSec: number) {
    super("muitas_requisicoes");
    this.name = "P4204MuitasRequisicoesError";
  }
}
