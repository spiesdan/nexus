/**
 * Credencial do app motorista (`ndm_`): formato, entropia, hash e prazos.
 *
 * O plaintext tem 256 bits (`randomBytes(32)` em base64url) e prefixo visível
 * `ndm_<8hex>`. Só o SHA-256 hex vai para `motorista_app_credentials`; nunca há
 * recuperação do token. O TTL web N1 é curto: 12 horas por padrão, teto absoluto
 * de 24 horas (sem refresh silencioso — expirado exige novo login).
 */
import { createHash, randomBytes } from "node:crypto";

export const PREFIXO_MOTORISTA = "ndm_";
export const ESCOPO_MOTORISTA = "motorista:app";
export const PADRAO_TOKEN_MOTORISTA = /^ndm_[0-9a-f]{8}_[A-Za-z0-9_-]{43}$/;

export const TTL_PADRAO_MS = 12 * 60 * 60 * 1000;
export const TTL_MAX_MS = 24 * 60 * 60 * 1000;
export const CAP_CREDENCIAIS_ATIVAS = 5;

export function hashDaCredencial(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export function formatoDeTokenValido(token: string | null | undefined): token is string {
  return typeof token === "string" && PADRAO_TOKEN_MOTORISTA.test(token);
}

export function gerarCredencialMotorista(): {
  token: string;
  tokenPrefix: string;
  tokenHash: string;
} {
  const prefixoHex = randomBytes(4).toString("hex");
  const segredo = randomBytes(32).toString("base64url");
  const token = `${PREFIXO_MOTORISTA}${prefixoHex}_${segredo}`;
  return {
    token,
    tokenPrefix: `${PREFIXO_MOTORISTA}${prefixoHex}`,
    tokenHash: hashDaCredencial(token),
  };
}

export function expiracaoPadraoMotorista(agora = Date.now()): Date {
  return new Date(agora + TTL_PADRAO_MS);
}
