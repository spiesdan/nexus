import * as React from "react";
import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";
import { Loader2 } from "lucide-react";

import { cn } from "@/lib/utils";

/**
 * Button — primitivo canônico (DESIGN.md §3.1, F1).
 *
 * Raio 8 (ferramenta, não pílula), Inter 14px/500 com tracking apertado.
 * O fill primário é o accent funcional (600) com texto Carbon — 4,80:1 no
 * claro (AA; não AAA) e 8,18:1 no escuro.
 * Variants:
 *   - primary (default): accent fill, ação principal
 *   - secondary: surface com border, ação neutra
 *   - ghost: transparente, texto Graphite (toolbar/inline)
 *   - destructive: error fill (delete/cancel destrutivo)
 *   - outline: alias de secondary com background transparente (compat shadcn)
 *   - link: text-only Carbon com underline no hover
 *   - default: alias de primary (compat shadcn)
 * `loading` mantém largura e rótulo, liga `aria-busy` e bloqueia duplo envio.
 */
const buttonVariants = cva(
  [
    "inline-flex items-center justify-center gap-2 whitespace-nowrap",
    "rounded-md font-medium tracking-[-0.02em]",
    "transition-[background-color,border-color,color,box-shadow,transform]",
    "duration-fast ease-out",
    "focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-bg",
    "disabled:pointer-events-none disabled:opacity-50",
    "[&_svg]:pointer-events-none [&_svg]:size-4 [&_svg]:shrink-0",
    "active:translate-y-px",
  ].join(" "),
  {
    variants: {
      variant: {
        primary:
          "bg-accent text-accent-foreground hover:bg-accent-hover shadow-xs",
        default:
          "bg-accent text-accent-foreground hover:bg-accent-hover shadow-xs",
        secondary:
          "bg-surface text-text border border-border hover:border-accent hover:text-accent-ink",
        outline:
          "bg-transparent text-text border border-border hover:border-accent hover:text-accent-ink",
        ghost:
          "bg-transparent text-text-muted hover:bg-accent-soft hover:text-accent-ink",
        destructive:
          // `text-white` era fixo e reprovava no ESCURO. Com a paleta shadcn
          // (19/12/2026), o botão destrutivo usa --color-destructive (#e7000b
          // no claro, #ff6467 no escuro) com --color-destructive-fg (#fafafa /
          // #171717): 4,57:1 no claro e 6,21:1 no escuro.
          "bg-destructive text-destructive-foreground hover:brightness-95 shadow-xs",
        link:
          "bg-transparent text-text underline-offset-4 hover:underline h-auto p-0",
      },
      // Alturas de toque: abaixo de `lg` (mesmo corte que o resto da casca
      // usa pra decidir "é celular/tablet, é mouse") toda variante bate os
      // 44px recomendados pra alvo de toque; de `lg:` pra cima, onde quem
      // aciona é cursor, volta pro tamanho compacto original — mudar isso
      // globalmente pro app inteiro em telas grandes infla a densidade sem
      // necessidade nenhuma. `lg` já nascia com 44px e não precisou mudar.
      size: {
        sm: "h-11 px-3 text-xs lg:h-8",
        default: "h-11 px-5 text-sm lg:h-9",
        md: "h-11 px-5 text-sm lg:h-9",
        lg: "h-11 px-6 text-sm",
        icon: "h-11 w-11 lg:h-9 lg:w-9",
      },
    },
    defaultVariants: {
      variant: "primary",
      size: "default",
    },
  },
);

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {
  asChild?: boolean;
  /** Ação em andamento: mantém largura/rótulo, liga aria-busy e bloqueia novo clique. */
  loading?: boolean;
}

const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  (
    {
      className,
      variant,
      size,
      asChild = false,
      loading = false,
      disabled,
      "aria-busy": ariaBusy,
      children,
      ...props
    },
    ref,
  ) => {
    const Comp = asChild ? Slot : "button";
    return (
      <Comp
        className={cn(buttonVariants({ variant, size, className }))}
        ref={ref}
        {...props}
        {...(asChild
          ? {}
          : {
              disabled: disabled || loading,
              // Preserva `aria-busy` de quem já sinaliza o próprio estado
              // (ex.: DraftReplyButton); `loading` só liga quando ninguém passou.
              "aria-busy": loading ? true : ariaBusy,
            })}
      >
        {asChild ? (
          children
        ) : (
          <>
            {loading ? <Loader2 className="h-4 w-4 shrink-0 animate-spin" aria-hidden="true" /> : null}
            {children}
          </>
        )}
      </Comp>
    );
  },
);
Button.displayName = "Button";

export { Button, buttonVariants };
