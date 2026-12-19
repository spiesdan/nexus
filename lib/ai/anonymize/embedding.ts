/**
 * Redação determinística na fronteira do embedding (B-3 / P-2).
 *
 * Vive em módulo próprio (sem SDK/HTTP) para ser reutilizada pela fronteira
 * `lib/ai/embed.ts` e pelo wrapper HTTP do edge sem arrastar dependências.
 */
import { anonymize, detectResidualPii } from "./index";

/**
 * Resíduo de PII detectado depois da redação: o envio ao provedor é bloqueado
 * (B-3 / P-2). A mensagem é fixa e nunca carrega o texto original.
 */
export class PiiResidualNoEmbeddingError extends Error {
  readonly code = "embedding_pii_residual";
  constructor(readonly residualType: string) {
    super(
      "O texto ainda tem PII detectável depois da redação; o envio ao provedor de embedding foi bloqueado.",
    );
    this.name = "PiiResidualNoEmbeddingError";
  }
}

/**
 * Redige CPF, CNPJ (formatado e sem máscara), telefone, e-mail, CEP e nomes
 * PT-BR do dicionário ANTES de qualquer chamada ao provedor. Se a guarda final
 * (`detectResidualPii`) ainda acusar resíduo, lança
 * `PiiResidualNoEmbeddingError` e o provedor não é chamado (falha fechada).
 */
export function redigirTextoParaEmbedding(content: string): { texto: string; hits: number } {
  const { anonymized, hits } = anonymize(content);
  const residual = detectResidualPii(anonymized);
  if (residual) throw new PiiResidualNoEmbeddingError(residual);
  return { texto: anonymized, hits: hits.length };
}
