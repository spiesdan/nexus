import * as React from "react";

import { cn } from "@/lib/utils";

/**
 * PageHeader — cabeçalho único de página (DESIGN.md §3.2 / F1).
 *
 * Anatomia: eyebrow opcional (12 px, caixa alta, tracking +0,06em), H1
 * 24 px/650, subtítulo, bloco de ações (1 primária + até 2 secundárias e
 * “Mais” quando houver) e uma linha própria de chips de visão (`views`),
 * separada dos filtros (`filters`). Empilha em tablet/celular; ações vão para
 * a linha do título só a partir de `lg`. Substitui `NexusPageHeader` na
 * migração por famílias (F2–F7); não criar um terceiro cabeçalho.
 */
export interface PageHeaderProps {
  title: string;
  eyebrow?: string;
  subtitle?: React.ReactNode;
  actions?: React.ReactNode;
  views?: React.ReactNode;
  viewsLabel?: string;
  filters?: React.ReactNode;
  headingLevel?: 1 | 2;
  className?: string;
}

export function PageHeader({
  title,
  eyebrow,
  subtitle,
  actions,
  views,
  viewsLabel = "Visões",
  filters,
  headingLevel = 1,
  className,
}: PageHeaderProps) {
  const Titulo = headingLevel === 2 ? "h2" : "h1";
  return (
    <header className={cn("space-y-3", className)} data-slot="page-header">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
        <div className="min-w-0 flex-1">
          {eyebrow ? (
            <p className="text-xs font-semibold uppercase tracking-[0.06em] text-muted-foreground">
              {eyebrow}
            </p>
          ) : null}
          <Titulo className="text-2xl leading-8 font-[650] tracking-[-0.02em] text-text">{title}</Titulo>
          {subtitle ? (
            <p className="mt-0.5 text-sm text-pretty text-muted-foreground">{subtitle}</p>
          ) : null}
        </div>
        {actions ? (
          <div className="flex shrink-0 flex-col gap-2 sm:flex-row sm:flex-wrap lg:justify-end">
            {actions}
          </div>
        ) : null}
      </div>
      {views ? (
        <div role="group" aria-label={viewsLabel} className="flex flex-wrap items-center gap-2">
          {views}
        </div>
      ) : null}
      {filters ? <div className="flex flex-wrap items-center gap-2">{filters}</div> : null}
    </header>
  );
}
