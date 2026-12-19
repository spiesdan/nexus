"use client";

import * as React from "react";

import { cn } from "@/lib/utils";

/**
 * SegmentedControl — escolha de um recorte entre poucas opções (D1-21 / F1).
 * Grupo rotulado (`role="group"` + `aria-label`), botões com `aria-pressed`
 * (não é navegação de página, então não usa `role="tab"`). Alvo 44 px no
 * toque e 36 px em `lg+`; seleção por fundo + texto + contorno, nunca só cor.
 */
export interface SegmentedOption {
  value: string;
  label: React.ReactNode;
  disabled?: boolean;
}

export interface SegmentedControlProps {
  options: SegmentedOption[];
  value: string;
  onValueChange: (value: string) => void;
  ariaLabel: string;
  className?: string;
  size?: "sm" | "md";
}

export function SegmentedControl({
  options,
  value,
  onValueChange,
  ariaLabel,
  className,
  size = "md",
}: SegmentedControlProps) {
  return (
    <div
      role="group"
      aria-label={ariaLabel}
      className={cn(
        "inline-flex flex-wrap items-center gap-1 rounded-lg border border-border bg-surface p-1",
        className,
      )}
    >
      {options.map((o) => {
        const ativo = o.value === value;
        return (
          <button
            key={o.value}
            type="button"
            aria-pressed={ativo}
            disabled={o.disabled}
            onClick={() => onValueChange(o.value)}
            className={cn(
              "inline-flex min-h-11 items-center justify-center whitespace-nowrap rounded-md px-3 font-medium transition-colors duration-fast ease-out",
              "focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-accent-600 focus-visible:ring-offset-2 focus-visible:ring-offset-bg",
              "disabled:pointer-events-none disabled:opacity-50",
              size === "sm" ? "text-xs lg:min-h-8" : "text-sm lg:min-h-9",
              ativo
                ? "bg-accent-soft text-accent-ink shadow-[inset_0_0_0_1px_var(--color-accent-ink)]"
                : "text-text-muted hover:bg-surface-elevated hover:text-text",
            )}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}
