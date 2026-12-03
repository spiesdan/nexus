/**
 * O HMAC do link v1, num lugar só.
 *
 * Existe para o teste poder provar que o caminho com `INTERNAL_SECRET` curto
 * NÃO calcula HMAC: espiar `node:crypto` não funciona de forma confiável num
 * builtin externalizado, então a chamada fica atrás deste módulo local.
 */
import { createHmac } from "node:crypto";

export function hmacSha256Base64Url(chave: string, dados: string): string {
  return createHmac("sha256", chave).update(dados).digest("base64url");
}
