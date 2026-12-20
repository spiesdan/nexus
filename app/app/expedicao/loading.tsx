import { Skeleton } from "@/components/ui/skeleton";

/**
 * PRIMEIRO PAINT DA EXPEDIÇÃO (D1-05).
 *
 * Sem `loading.tsx`, a navegação para `/app/expedicao` ficava em branco até as
 * quatro consultas do servidor responderem. O esqueleto segue a forma da tela
 * real (cabeçalho + ações, quatro células de situação, filtros e fila) para a
 * espera não parecer tela vazia nem trocar de layout quando o dado chega.
 */
export default function ExpedicaoLoading() {
  return (
    <div
      className="min-h-full space-y-5 p-4 sm:p-6"
      data-testid="expedicao-loading"
      aria-busy="true"
    >
      <span className="sr-only">Carregando expedição…</span>
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="space-y-2">
          <Skeleton className="h-8 w-44" />
          <Skeleton className="h-4 w-80 max-w-full" />
        </div>
        <div className="flex gap-2">
          <Skeleton className="h-9 w-28" />
          <Skeleton className="h-9 w-32" />
        </div>
      </div>
      <div className="grid grid-cols-2 gap-px overflow-hidden rounded-2xl border border-border bg-border 2xl:grid-cols-4">
        {Array.from({ length: 4 }).map((_, i) => (
          <Skeleton key={i} className="h-[74px] rounded-none bg-surface" />
        ))}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="space-y-2">
          <Skeleton className="h-5 w-24" />
          <Skeleton className="h-3 w-56" />
        </div>
        <Skeleton className="h-9 w-full sm:w-60" />
      </div>
      <div className="space-y-3">
        {Array.from({ length: 4 }).map((_, i) => (
          <Skeleton key={i} className="h-24 w-full rounded-2xl" />
        ))}
      </div>
    </div>
  );
}
