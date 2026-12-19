"use client";

import * as React from "react";

import { cn } from "@/lib/utils";

/**
 * Field — campo canônico (D1-11 / A03, DESIGN.md §3.1).
 *
 * Garante o contrato de erro programático:
 *  - `id` do controle e `id` de ajuda/erro (`${id}-description`, `${id}-error`);
 *  - `aria-describedby` ligando ajuda + erro;
 *  - `aria-invalid="true"` quando há erro;
 *  - mensagem de erro em região viva (`role="alert"`);
 *  - `FormErrorSummary` no submit e `focusFirstInvalidField` no primeiro inválido.
 *
 * `children` pode ser um render prop (`(control) => <Input {...register()} {...control} />`)
 * ou um único elemento, que é clonado com os atributos do contrato.
 */
export interface FieldControlProps {
  id: string;
  "aria-describedby"?: string;
  "aria-invalid"?: true;
  "aria-required"?: true;
}

export interface FieldProps {
  id: string;
  label: React.ReactNode;
  description?: React.ReactNode;
  error?: React.ReactNode;
  required?: boolean;
  className?: string;
  labelClassName?: string;
  children: React.ReactNode | ((control: FieldControlProps) => React.ReactNode);
}

export function FieldLabel({
  htmlFor,
  required,
  className,
  children,
}: {
  htmlFor: string;
  required?: boolean;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <label
      htmlFor={htmlFor}
      className={cn("inline-block text-sm font-medium leading-none text-text", className)}
    >
      {children}
      {required ? (
        <span className="ml-0.5 text-error-fg" aria-hidden="true">
          *
        </span>
      ) : null}
    </label>
  );
}

export function FieldDescription({
  id,
  className,
  children,
}: {
  id: string;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <p id={id} className={cn("text-xs text-muted-foreground", className)}>
      {children}
    </p>
  );
}

export function FieldError({
  id,
  className,
  children,
}: {
  id: string;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <p
      id={id}
      role="alert"
      className={cn("text-xs font-medium text-error-fg", className)}
    >
      {children}
    </p>
  );
}

export function Field({
  id,
  label,
  description,
  error,
  required = false,
  className,
  labelClassName,
  children,
}: FieldProps) {
  const descriptionId = description ? `${id}-description` : undefined;
  const errorId = error ? `${id}-error` : undefined;
  const describedBy = [descriptionId, errorId].filter(Boolean).join(" ") || undefined;
  const control: FieldControlProps = {
    id,
    ...(describedBy ? { "aria-describedby": describedBy } : {}),
    ...(error ? { "aria-invalid": true as const } : {}),
    ...(required ? { "aria-required": true as const } : {}),
  };

  let conteudo: React.ReactNode;
  if (typeof children === "function") {
    conteudo = children(control);
  } else if (React.isValidElement(children)) {
    const propsDoFilho = children.props as Record<string, unknown>;
    const descricaoDoFilho = propsDoFilho["aria-describedby"];
    const describedByFinal =
      descricaoDoFilho && typeof descricaoDoFilho === "string"
        ? [control["aria-describedby"], descricaoDoFilho].filter(Boolean).join(" ")
        : control["aria-describedby"];
    conteudo = React.cloneElement(children as React.ReactElement<Record<string, unknown>>, {
      ...control,
      ...(describedByFinal ? { "aria-describedby": describedByFinal } : {}),
    });
  } else {
    conteudo = children;
  }

  return (
    <div className={cn("space-y-1.5", className)} data-field={id}>
      <FieldLabel htmlFor={id} required={required} className={labelClassName}>
        {label}
      </FieldLabel>
      {description ? <FieldDescription id={descriptionId!}>{description}</FieldDescription> : null}
      {conteudo}
      {error ? <FieldError id={errorId!}>{error}</FieldError> : null}
    </div>
  );
}

export interface FormErrorItem {
  /** `id` do controle inválido — o mesmo passado ao `Field`/`Input`. */
  id: string;
  label: string;
  message: string;
}

/**
 * Resumo de erros no submit. `role="alert"` + itens que focam o campo;
 * o foco inicial do submit vai para o primeiro inválido (não para o resumo).
 */
export function FormErrorSummary({
  errors,
  title = "Confira os campos destacados",
  id = "form-error-summary",
  className,
}: {
  errors: FormErrorItem[];
  title?: string;
  id?: string;
  className?: string;
}) {
  if (errors.length === 0) return null;
  return (
    <div
      id={id}
      role="alert"
      tabIndex={-1}
      className={cn(
        "rounded-lg border border-error/30 bg-error-bg px-3 py-2 text-sm text-error-fg",
        className,
      )}
    >
      <p className="font-medium">{title}</p>
      <ul className="mt-1 list-disc space-y-0.5 pl-5">
        {errors.map((e) => (
          <li key={e.id}>
            <button
              type="button"
              className="min-h-11 text-left underline underline-offset-2 lg:min-h-6"
              onClick={() => {
                const el = document.getElementById(e.id);
                el?.focus();
                if (el && typeof el.scrollIntoView === "function") {
                  el.scrollIntoView({ block: "nearest" });
                }
              }}
            >
              {e.label}: {e.message}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Foca o primeiro controle com `aria-invalid="true"` dentro do formulário. */
export function focusFirstInvalidField(root: ParentNode | null | undefined): boolean {
  const el = root?.querySelector?.<HTMLElement>('[aria-invalid="true"]');
  if (!el) return false;
  el.focus();
  if (typeof el.scrollIntoView === "function") {
    el.scrollIntoView({ block: "nearest" });
  }
  return true;
}
