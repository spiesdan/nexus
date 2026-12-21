import * as React from "react";

import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";

/**
 * ErrorState — falha explícita com causa e nova tentativa (DESIGN.md §3.1 / F1).
 * Nunca confundir com EmptyState: se a consulta falhou, a tela diz que falhou
 * e oferece “Tentar de novo”; não pinta “Nenhum item”.
 */
export interface ErrorStateProps {
  title?: string;
  description?: React.ReactNode;
  onRetry?: () => void;
  retryLabel?: string;
  retrying?: boolean;
  icon?: React.ReactNode;
  className?: string;
}

export function ErrorState({
  title = "Não foi possível carregar",
  description,
  onRetry,
  retryLabel = "Tentar de novo",
  retrying = false,
  icon,
  className,
}: ErrorStateProps) {
  return (
    <section
      role="alert"
      className={cn(
        "flex flex-col items-center justify-center gap-2 rounded-xl border border-error/30 bg-error-bg px-4 py-8 text-center text-error-fg",
        className,
      )}
    >
      {icon ? (
        <span aria-hidden="true" className="[&>svg]:h-6 [&>svg]:w-6">
          {icon}
        </span>
      ) : null}
      <h2 className="text-base font-semibold">{title}</h2>
      {description ? <p className="max-w-prose text-sm">{description}</p> : null}
      {onRetry ? (
        <Button
          type="button"
          variant="secondary"
          className="mt-2"
          loading={retrying}
          onClick={onRetry}
        >
          {retryLabel}
        </Button>
      ) : null}
    </section>
  );
}
