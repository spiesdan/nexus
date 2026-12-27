import { cn } from "@/lib/utils";
import { Info } from "@/lib/ui/icons";

/** S-13 — faixa persistente e não silenciosa da P3-Fase 0. */
export function FaixaAmostra({ className }: { className?: string } = {}) {
  return (
    <div
      role="note"
      aria-label="Aviso de dados de exemplo"
      data-testid="faixa-amostra-fase0"
      className="sticky top-0 z-30 border-b border-warning/40 bg-surface"
    >
      <div
        className={cn(
          "flex items-center gap-2 bg-warning-bg px-3 py-2 text-xs font-medium text-warning-fg sm:text-sm",
          className,
        )}
      >
        <Info size={16} aria-hidden className="shrink-0" />
        <span data-testid="faixa-amostra-texto" className="min-w-0 break-words">
          Dados de exemplo: esta tela não mostra cargas reais.
        </span>
      </div>
    </div>
  );
}
