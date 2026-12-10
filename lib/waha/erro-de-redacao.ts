/**
 * Resposta do webhook quando a redação do código de vínculo falha.
 *
 * A rota não pode devolver 200 nesse caso: o código ficou no corpo cru e o
 * provedor riscaria o evento como entregue. O 5xx pede reentrega, e a segunda
 * passada reencontra a proposta já consumida e tenta redigir de novo.
 *
 * Mora fora da rota para poder ser testado sem montar o handler inteiro.
 */
import { fail } from "@/lib/api/wrappers";
import { ErroDeRedacaoDoWebhook } from "@/lib/auth/vinculo-de-telefone";

export function respostaSeFalhaDeRedacao(err: unknown, requestId: string): ReturnType<typeof fail> | null {
  if (!(err instanceof ErroDeRedacaoDoWebhook)) return null;
  return fail("internal_error", "Não foi possível redigir o conteúdo do webhook.", 500, {
    requestId,
  });
}
