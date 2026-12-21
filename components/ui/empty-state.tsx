import * as React from "react";

import { cn } from "@/lib/utils";

/**
 * EmptyState — “sem dados”, “sem resultado de filtro” ou “sem permissão”
 * (DESIGN.md §3.1 / F1). Diferente de ErrorState: aqui a consulta respondeu e
 * o vazio é real (ou a pessoa não tem acesso). Sempre diz o próximo passo.
 */
export interface EmptyStateProps {
  icon?: React.ReactNode;
  title: string;
  description?: React.ReactNode;
  action?: React.ReactNode;
  /** Muda a frase-guia conforme o motivo do vazio. */
  kind?: "sem-dados" | "sem-resultado" | "sem-permissao";
  className?: string;
}

export function EmptyState({
  icon,
  title,
  description,
  action,
  kind = "sem-dados",
  className,
}: EmptyStateProps) {
  return (
    <section
      data-empty-kind={kind}
      className={cn(
        "flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-border px-4 py-8 text-center",
        className,
      )}
    >
      {icon ? (
        <span aria-hidden="true" className="text-muted-foreground [&>svg]:h-6 [&>svg]:w-6">
          {icon}
        </span>
      ) : null}
      <h2 className="text-base font-semibold text-text">{title}</h2>
      {description ? (
        <p className="max-w-prose text-sm text-muted-foreground">{description}</p>
      ) : null}
      {action ? <div className="mt-2 flex flex-wrap justify-center gap-2">{action}</div> : null}
    </section>
  );
}
