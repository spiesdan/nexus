import { Skeleton } from "@/components/ui/skeleton";

/**
 * Esqueleto do Catálogo na forma da tela (cabeçalho, abas, filtros e linhas)
 * para o layout não pular quando o dado do servidor chega.
 */
export default function ProdutosLoading() {
  return (
    <div className="w-full space-y-4 p-4 sm:p-6" data-testid="carregando-produtos">
      <div className="space-y-2">
        <Skeleton className="h-8 w-40" />
        <Skeleton className="h-4 w-72 max-w-full" />
      </div>
      <div className="flex flex-wrap gap-2">
        {Array.from({ length: 4 }).map((_, i) => (
          <Skeleton key={i} className="h-10 w-28 sm:w-36" />
        ))}
      </div>
      <Skeleton className="h-28 w-full" />
      <div className="space-y-2">
        {Array.from({ length: 6 }).map((_, i) => (
          <Skeleton key={i} className="h-16 w-full" />
        ))}
      </div>
    </div>
  );
}
