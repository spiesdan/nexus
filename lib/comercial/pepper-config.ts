/**
 * O ESTADO DA CONFIGURAÇÃO DO PEPPER — só leitura da env, sem `node:crypto`.
 *
 * Existe separado de `pepper.ts` porque o `proxy.ts` roda no runtime EDGE e
 * precisa responder 503 ao link público quando a chave não pode ser usada, sem
 * importar o módulo que deriva chave (e que usa `node:crypto`).
 *
 * Duas regras, deliberadamente separadas:
 *
 * - `pepperDoOrcamentoInvalido()`: o código curto não tem chave utilizável —
 *   pepper explícito curto, OU pepper ausente com `INTERNAL_SECRET` curto
 *   (não há como derivar). Bloqueia todo `/o/`.
 * - `segredoInternoCurto()`: o v1 assina com `INTERNAL_SECRET`; com menos de
 *   32 bytes ele não pode verificar. Bloqueia só o token `v1.` — o código
 *   curto segue funcionando quando o pepper explícito é válido.
 *
 * A régua é bytes UTF-8, não `valor.length`. `TextEncoder` existe nos dois
 * runtimes.
 */
export const PEPPER_MINIMO_BYTES = 32;
export const SEGREDO_MINIMO_BYTES = 32;

export function bytesDoPepper(valor: string): number {
  return new TextEncoder().encode(valor).length;
}

function valorLimpo(valor: string | undefined): string {
  return (valor ?? "").trim();
}

/** `true` quando o código curto não tem chave utilizável. */
export function pepperDoOrcamentoInvalido(
  pepper: string | undefined = process.env.ORCAMENTO_CODE_PEPPER,
  segredo: string | undefined = process.env.INTERNAL_SECRET,
): boolean {
  const explicito = valorLimpo(pepper);
  if (explicito !== "") return bytesDoPepper(explicito) < PEPPER_MINIMO_BYTES;
  // Ausente: depende da derivação, que exige segredo forte.
  return bytesDoPepper(valorLimpo(segredo)) < SEGREDO_MINIMO_BYTES;
}

/** `true` quando o `INTERNAL_SECRET` não serve para o HMAC do v1. */
export function segredoInternoCurto(
  segredo: string | undefined = process.env.INTERNAL_SECRET,
): boolean {
  return bytesDoPepper(valorLimpo(segredo)) < SEGREDO_MINIMO_BYTES;
}

/** O token é do formato antigo `v1.<payload>.<assinatura>`? */
export function ehTokenV1(token: string | undefined): boolean {
  return (token ?? "").startsWith("v1.");
}
