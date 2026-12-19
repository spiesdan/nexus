"use client";

import * as React from "react";

import { cn } from "@/lib/utils";

/**
 * Checkbox — caixa visual 16 px com área clicável de 44×44 no toque e
 * 24×24 no desktop via `label`/padding (D1-07 / F1). Suporta `indeterminate`.
 * O estado é desenhado pelo próprio controle nativo (não depende só de cor).
 */
export interface CheckboxProps
  extends Omit<React.InputHTMLAttributes<HTMLInputElement>, "type"> {
  label?: React.ReactNode;
  indeterminate?: boolean;
  wrapperClassName?: string;
}

const Checkbox = React.forwardRef<HTMLInputElement, CheckboxProps>(
  ({ className, label, indeterminate = false, wrapperClassName, id, ...props }, ref) => {
    const interno = React.useRef<HTMLInputElement>(null);
    const idGerado = React.useId();
    const inputId = id ?? idGerado;
    React.useImperativeHandle(ref, () => interno.current as HTMLInputElement);
    React.useEffect(() => {
      if (interno.current) interno.current.indeterminate = Boolean(indeterminate);
    }, [indeterminate]);

    const input = (
      <input
        ref={interno}
        id={inputId}
        type="checkbox"
        data-slot="checkbox"
        className={cn(
          "size-4 shrink-0 rounded-sm border border-border-control bg-bg accent-accent text-accent-fg",
          "focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-accent-600 focus-visible:ring-offset-2 focus-visible:ring-offset-bg",
          "disabled:cursor-not-allowed disabled:opacity-55",
          className,
        )}
        {...props}
      />
    );

    const alvo = (
      <span className="inline-flex min-h-11 min-w-11 items-center justify-center lg:min-h-6 lg:min-w-6">
        {input}
      </span>
    );

    if (label === undefined) {
      return <span className={cn("inline-flex", wrapperClassName)}>{alvo}</span>;
    }

    return (
      <label
        htmlFor={inputId}
        className={cn(
          "inline-flex min-h-11 min-w-11 cursor-pointer items-center gap-2 text-sm text-text lg:min-h-6 lg:min-w-6",
          wrapperClassName,
        )}
      >
        {alvo}
        <span>{label}</span>
      </label>
    );
  },
);
Checkbox.displayName = "Checkbox";

export { Checkbox };
