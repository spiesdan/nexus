"use client";

import { Card } from "@/components/ui/card";
import { comoMoeda } from "@/lib/format/moeda";
import { useT } from "@/hooks/i18n/useT";

export interface ResumoDaUltimaCompra {
  id: string;
  numero: number;
  criadoEm: string;
  totalCents: number;
  itens: { nome: string; quantidade: number; subtotalCents: number }[];
}

/**
 * CARD DA ÚLTIMA COMPRA — fica na coluna direita, abaixo do resumo.
 *
 * Lê o histórico que o editor JÁ buscou para os últimos preços: nenhuma
 * chamada nova. É referência para o vendedor montar o pedido, não muda
 * preço nem total do pedido atual — por isso não é interativo.
 */
export function UltimaCompraCard({ ultima }: { ultima: ResumoDaUltimaCompra | null }) {
  const t = useT();
  if (!ultima) return null;

  const data = ultima.criadoEm.slice(0, 10).split("-").reverse().join("/");
  const visiveis = ultima.itens.slice(0, 5);
  const restantes = ultima.itens.length - visiveis.length;

  return (
    <Card className="space-y-3 p-4" data-testid="ultima-compra">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-xs text-muted-foreground uppercase">{t("Última compra")}</p>
          <p className="truncate font-medium text-text">
            {t("Pedido")} #{ultima.numero}
          </p>
        </div>
        <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{data}</span>
      </div>

      {visiveis.length > 0 && (
        <ul className="divide-y text-sm">
          {visiveis.map((item, i) => (
            <li key={`${item.nome}-${i}`} className="flex items-start justify-between gap-3 py-2">
              <span className="min-w-0 flex-1 truncate text-text">{item.nome}</span>
              <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                {item.quantidade} un.
              </span>
              <span className="shrink-0 font-medium tabular-nums">
                {comoMoeda(item.subtotalCents, "BRL")}
              </span>
            </li>
          ))}
        </ul>
      )}

      {restantes > 0 && (
        <p className="text-xs text-muted-foreground">
          + {restantes} {restantes === 1 ? t("item") : t("itens")}
        </p>
      )}

      <div className="flex items-center justify-between border-t pt-2 text-sm">
        <span className="text-muted-foreground">{t("Total da última compra")}</span>
        <span className="font-semibold tabular-nums">{comoMoeda(ultima.totalCents, "BRL")}</span>
      </div>
    </Card>
  );
}
