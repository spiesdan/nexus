/**
 * O ESTADO DA CONFIGURAÇÃO DO PEPPER — só leitura da env, sem `node:crypto`.
 *
 * Existe separado de `pepper.ts` porque o `proxy.ts` roda no runtime EDGE e
 * precisa responder 503 ao link público quando o pepper explícito está curto,
 * sem importar o módulo que deriva chave (e que usa `node:crypto`).
 *
 * A régua é bytes UTF-8, não `valor.length`: um pepper com acentos tem menos
 * bytes de entropia que caracteres. `TextEncoder` existe nos dois runtimes.
 */
export const PEPPER_MINIMO_BYTES = 32;

export function bytesDoPepper(valor: string): number {
  return new TextEncoder().encode(valor).length;
}

/**
 * `true` quando há pepper explícito abaixo do piso.
 *
 * Ausente NÃO é inválido: é o caso do derivado. Vazio depois do `trim` também
 * conta como ausente. O valor nunca é devolvido nem logado aqui.
 */
export function pepperDoOrcamentoInvalido(
  valor: string | undefined = process.env.ORCAMENTO_CODE_PEPPER,
): boolean {
  const limpo = (valor ?? "").trim();
  return limpo !== "" && bytesDoPepper(limpo) < PEPPER_MINIMO_BYTES;
}
