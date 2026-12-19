"use client";

import * as React from "react";
import { ChevronDown } from "lucide-react";

import { cn } from "@/lib/utils";

/**
 * NativeSelect — `<select>` nativo com o visual do Input canônico (D1-08 / F1).
 *
 * `bg-bg` + `border-border-control` (3,17:1 claro / 4,22:1 escuro contra o
 * fundo do campo; 3,39/3,93 contra `surface`). 44 px abaixo de `lg`, 40 px em
 * `lg+`, raio 8, seta decorativa 16 px. Para listas curtas/sem busca; listas
 * longas usam `Select` (Radix).
 */
const NativeSelect = React.forwardRef<
  HTMLSelectElement,
  React.SelectHTMLAttributes<HTMLSelectElement> & { wrapperClassName?: string }
>(({ className, wrapperClassName, children, ...props }, ref) => (
  <span className={cn("relative block w-full", wrapperClassName)}>
    <select
      ref={ref}
      className={cn(
        "flex h-11 w-full appearance-none rounded-lg border border-border-control bg-bg px-3 pr-9 text-sm text-text",
        "transition-[border-color,box-shadow] duration-fast ease-out",
        "hover:border-accent-600",
        "focus-visible:border-accent-ink focus-visible:ring-2 focus-visible:ring-accent-soft focus-visible:outline-hidden",
        "read-only:border-border read-only:bg-surface-elevated read-only:text-text-muted",
        "disabled:cursor-not-allowed disabled:opacity-55",
        "aria-[invalid=true]:border-error aria-[invalid=true]:focus-visible:ring-error-bg",
        "lg:h-10",
        className,
      )}
      {...props}
    >
      {children}
    </select>
    <ChevronDown
      aria-hidden="true"
      className="pointer-events-none absolute top-1/2 right-3 h-4 w-4 -translate-y-1/2 text-muted-foreground"
    />
  </span>
));
NativeSelect.displayName = "NativeSelect";

export { NativeSelect };
