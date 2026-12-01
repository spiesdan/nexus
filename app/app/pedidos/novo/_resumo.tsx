"use client";

import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { comoMoeda } from "@/lib/format/moeda";
import type { Parcela } from "@/lib/schemas/pedidos";

export interface TotaisDoResumo {
  subtotal: number;
  descontoCents: number;
  freteCents: number;
  total: number;
  qtdItens: number;
  qtdUnidades: number;
  margemPct: number | null;
  comissaoCents: number | null;
  parcelas: Parcela[];
  aprovacaoNecessaria: boolean;
}

/**
 * O RESUMO (§27–29): a quebra (subtotal, desconto, frete). O TOTAL e a ação
 * vivem na barra do editor — repetir o número nos dois lugares foi o conflito
 * que a #1033 fechou.
 *
 * Margem e comissão só aparecem quando há dado (custo no produto +
 * papel com permissão): número ausente não vira zero — some com explicação
 * no código, não na tela do vendedor sem acesso.
 */
export function OrderSummary({
  totais,
  descontoMaxPct,
  descontoTexto,
  aoDesconto,
  descontoPctTexto,
  aoDescontoPct,
  freteTexto,
  aoFrete,
  textos,
}: {
  totais: TotaisDoResumo;
  descontoTexto: string;
  aoDesconto: (v: string) => void;
  descontoPctTexto: string;
  aoDescontoPct: (v: string) => void;
  freteTexto: string;
  aoFrete: (v: string) => void;
  /** Teto de desconto do vendedor (política da org). */
  descontoMaxPct: number;
  textos: {
    subtotal: string;
    desconto: string;
    frete: string;
    margem: string;
    comissao: string;
    aguardandoAprovacao: string;
    descontoTotal: string;
    descontosSomam: string;
    tetoDesconto: string;
    /** Nome acessível da região do resumo (o leitor de tela pula por ela). */
    resumoDoPedido: string;
  };
}) {
  return (
    <>
      <Card
        className="space-y-3 p-4 lg:sticky lg:top-4"
        id="resumo"
        role="region"
        aria-label={textos.resumoDoPedido}
      >
        {totais.aprovacaoNecessaria && (
          <p
            role="alert"
            className="rounded-lg border border-warning/40 bg-warning-bg px-3 py-2 text-sm text-warning-fg"
          >
            ⚠ {textos.aguardandoAprovacao}
          </p>
        )}
        <dl className="space-y-2 text-sm">
          <div className="flex justify-between">
            <dt className="text-muted-foreground">{textos.subtotal}</dt>
            <dd className="tabular-nums">{comoMoeda(totais.subtotal, "BRL")}</dd>
          </div>
          <div className="flex items-center justify-between gap-2">
            <dt className="text-muted-foreground">{textos.desconto} (R$)</dt>
            <dd>
              <Input
                id="desconto"
                aria-label={`${textos.desconto} (R$)`}
                className="w-28 text-right"
                value={descontoTexto}
                onChange={(e) => aoDesconto(e.target.value)}
                placeholder="0,00"
              />
            </dd>
          </div>
          <div className="flex items-center justify-between gap-2">
            <dt className="text-muted-foreground">{textos.desconto} (%)</dt>
            <dd>
              {/* `id` estável: é por ele que a jornada E2E preenche o desconto,
                  e é ele que liga o campo ao rótulo para o leitor de tela. */}
              <Input
                id="desconto-pct"
                aria-label={`${textos.desconto} (%)`}
                className="w-28 text-right"
                type="number"
                min={0}
                max={100}
                value={descontoPctTexto}
                onChange={(e) => aoDescontoPct(e.target.value)}
                placeholder="0"
              />
            </dd>
          </div>
          <div className="flex items-center justify-between gap-2">
            <dt className="text-muted-foreground">{textos.frete} (R$)</dt>
            <dd>
              <Input
                id="frete"
                aria-label={`${textos.frete} (R$)`}
                className="w-28 text-right"
                value={freteTexto}
                onChange={(e) => aoFrete(e.target.value)}
                placeholder="0,00"
              />
            </dd>
          </div>
          <div className="flex justify-between border-t pt-2">
            <dt className="text-muted-foreground">
              {textos.descontoTotal}
              <span className="block text-[11px]">{textos.descontosSomam}</span>
            </dt>
            <dd className="tabular-nums">
              {comoMoeda(totais.descontoCents, "BRL")}
              {/* O teto DESCREVE este valor. Dentro do `<dd>` ele continua
                  ligado ao termo; solto no `<dl>` era um `<p>` filho direto —
                  violação `definition-list` (serious) que o axe pegou. */}
              <span className="block text-[11px] text-muted-foreground">
                {textos.tetoDesconto}: {descontoMaxPct.toLocaleString("pt-BR")}%
              </span>
            </dd>
          </div>
          {totais.margemPct !== null && (
            <div className="flex justify-between">
              <dt className="text-muted-foreground">{textos.margem}</dt>
              <dd className="tabular-nums">{totais.margemPct.toLocaleString("pt-BR")}%</dd>
            </div>
          )}
          {totais.comissaoCents !== null && (
            <div className="flex justify-between">
              <dt className="text-muted-foreground">{textos.comissao}</dt>
              <dd className="tabular-nums">{comoMoeda(totais.comissaoCents, "BRL")}</dd>
            </div>
          )}
        </dl>
        {totais.parcelas.length > 0 && (
          <ul className="space-y-1 text-xs text-muted-foreground">
            {totais.parcelas.map((p) => (
              <li key={p.n} className="flex justify-between">
                <span>
                  {p.n}ª · {p.vencimento}
                </span>
                <span className="tabular-nums">{comoMoeda(p.valor_cents, "BRL")}</span>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </>
  );
}
