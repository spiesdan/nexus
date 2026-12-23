"use client";

import { ErrorState } from "@/components/ui/error-state";
import { useT } from "@/hooks/i18n/useT";

/**
 * Falha de leitura do catálogo: erro explícito com nova tentativa, nunca um
 * vazio falso ("Nenhum produto cadastrado" ou "Nenhum produto encontrado").
 */
export default function ProdutosError({
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const t = useT();
  return (
    <div className="mx-auto w-full max-w-6xl p-4 sm:p-6" data-testid="erro-produtos">
      <ErrorState
        title={t("Não foi possível carregar o catálogo")}
        description={t("Confira sua conexão e tente de novo.")}
        onRetry={reset}
        retryLabel={t("Tentar de novo")}
      />
    </div>
  );
}
