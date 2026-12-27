/**
 * Tradução do envelope `{ error: { code, message, details } }` para o modelo de
 * tela S-04/S-07 (01-contrato-ui-bff.md §5). A UI nunca mostra stack, host ou
 * código interno; 404 é sempre uniforme, sem revelar se o id existe noutra org.
 */
export type CodigoErroBff =
  | "UNAUTHENTICATED"
  | "FORBIDDEN"
  | "NOT_FOUND"
  | "VALIDATION_ERROR"
  | "STATE_CONFLICT"
  | "RATE_LIMITED"
  | "INTERNAL_ERROR"
  | "UPSTREAM_UNAVAILABLE"
  | "NETWORK_ERROR"
  | "UNKNOWN";

export class ErroBff extends Error {
  readonly codigo: CodigoErroBff;
  readonly status: number;
  readonly detalhes?: unknown;

  constructor(codigo: CodigoErroBff, message: string, status: number, detalhes?: unknown) {
    super(message);
    this.name = "ErroBff";
    this.codigo = codigo;
    this.status = status;
    this.detalhes = detalhes;
  }
}

export type EstadoDeErroDaTela = {
  readonly codigo: CodigoErroBff;
  readonly titulo: string;
  readonly descricao: string;
  readonly permiteTentarNovamente: boolean;
};

const CODIGOS_POR_STATUS: Record<number, CodigoErroBff> = {
  401: "UNAUTHENTICATED",
  403: "FORBIDDEN",
  404: "NOT_FOUND",
  409: "STATE_CONFLICT",
  422: "VALIDATION_ERROR",
  429: "RATE_LIMITED",
  500: "INTERNAL_ERROR",
  502: "UPSTREAM_UNAVAILABLE",
  503: "UPSTREAM_UNAVAILABLE",
  504: "UPSTREAM_UNAVAILABLE",
};

const MENSAGENS_CANONICAS: Record<CodigoErroBff, string> = {
  UNAUTHENTICATED: "Sua sessão expirou. Entre novamente para continuar.",
  FORBIDDEN: "Seu perfil não tem acesso a esta informação.",
  NOT_FOUND: "Carga não encontrada.",
  VALIDATION_ERROR: "Confira os campos destacados e tente novamente.",
  STATE_CONFLICT: "A carga mudou de etapa. Recarregue antes de continuar.",
  RATE_LIMITED: "Muitas tentativas em pouco tempo. Aguarde um instante.",
  INTERNAL_ERROR: "Não foi possível carregar as cargas agora. Tente novamente em instantes.",
  UPSTREAM_UNAVAILABLE:
    "Não foi possível carregar as cargas agora. Tente novamente em instantes.",
  NETWORK_ERROR:
    "Não foi possível conectar ao serviço. Verifique sua conexão e tente novamente.",
  UNKNOWN: "Não foi possível carregar as cargas agora. Tente novamente em instantes.",
};

export function codigoDoStatus(status: number): CodigoErroBff {
  if (CODIGOS_POR_STATUS[status]) return CODIGOS_POR_STATUS[status];
  if (status >= 500) return "INTERNAL_ERROR";
  return "UNKNOWN";
}

/** Cria o erro a partir de uma resposta HTTP, sem confiar em texto livre do servidor. */
export function erroDaResposta(status: number, corpo: unknown): ErroBff {
  let codigo = codigoDoStatus(status);
  let detalhes: unknown;
  let mensagem = MENSAGENS_CANONICAS[codigo];
  if (typeof corpo === "object" && corpo !== null && "error" in corpo) {
    const erro = (corpo as { error?: { code?: unknown; message?: unknown; details?: unknown } }).error;
    if (erro && typeof erro === "object") {
      if (typeof erro.details === "object" && erro.details !== null) {
        detalhes = erro.details;
        const code = (erro.details as { codigo?: unknown }).codigo;
        if (typeof code === "string" && code in MENSAGENS_CANONICAS) {
          codigo = code as CodigoErroBff;
        }
      }
      if (Number.isFinite(status) === false) status = 500;
      if (status >= 400 && status < 500 && typeof erro.message === "string") {
        const limpa = erro.message.trim().slice(0, 240);
        if (limpa) mensagem = limpa;
      }
    }
  }
  if (codigo === "NOT_FOUND") mensagem = MENSAGENS_CANONICAS.NOT_FOUND;
  return new ErroBff(codigo, mensagem, status, detalhes);
}

export function mapearErroParaTela(erro: unknown): EstadoDeErroDaTela {
  let codigo: CodigoErroBff = "UNKNOWN";
  if (erro instanceof ErroBff) codigo = erro.codigo;
  else if (typeof navigator !== "undefined" && navigator.onLine === false) codigo = "NETWORK_ERROR";
  else if (erro instanceof TypeError) codigo = "NETWORK_ERROR";

  const titulo =
    codigo === "NOT_FOUND"
      ? "Carga não encontrada"
      : codigo === "FORBIDDEN"
        ? "Seu perfil não tem acesso a esta informação."
        : MENSAGENS_CANONICAS[codigo];
  return {
    codigo,
    titulo,
    descricao: "",
    permiteTentarNovamente: codigo !== "NOT_FOUND" && codigo !== "FORBIDDEN",
  };
}
