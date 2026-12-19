import * as React from "react";

import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";

/**
 * StatusPill / CategoryTag — especializações do Badge (DESIGN.md §3.1 / F1).
 * Status exige ícone + palavra + lavagem/tinta `-fg` (pares AA atuais:
 * 5,25–6,50 no claro, 5,32–6,42 no escuro; não AAA). Categoria usa tom pastel
 * com tinta `-fg`, nunca a cor da marca. Pílula só aqui, em avatar, contador
 * e chip de visão — não em botão de ação.
 */
export type StatusTone = "success" | "warning" | "error" | "info" | "neutral";

const STATUS_VARIANT: Record<StatusTone, "success" | "warning" | "error" | "info" | "neutral"> = {
  success: "success",
  warning: "warning",
  error: "error",
  info: "info",
  neutral: "neutral",
};

export function StatusPill({
  tone,
  icon,
  children,
  className,
}: {
  tone: StatusTone;
  /** Ícone decorativo obrigatório (o texto já carrega o significado). */
  icon: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <Badge variant={STATUS_VARIANT[tone]} className={cn("gap-1", className)} data-status={tone}>
      <span aria-hidden="true" className="inline-flex shrink-0 items-center">
        {icon}
      </span>
      <span>{children}</span>
    </Badge>
  );
}

export type CategoryTone = "default" | "mint" | "sky" | "amber" | "magenta" | "ember";

export function CategoryTag({
  tone = "default",
  children,
  className,
}: {
  tone?: CategoryTone;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <Badge variant={tone} className={className} data-category={tone}>
      {children}
    </Badge>
  );
}
