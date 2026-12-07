"use client";

import { Badge } from "@/components/ui/badge";
import { Warning } from "@/lib/ui/icons";
import { useT } from "@/hooks/i18n/useT";

/**
 * A NOTA SAIU SEM O GRUPO IBSCBS — e isso não pode ser silencioso.
 *
 * A fonte é o evento `fiscal_events.tipo = "ibscbs_omitido"` (mensagem,
 * invoice_id), gravado pelo backend quando a competência é 2027+ e o RTC não
 * está configurado. Sem o grupo, o cliente não toma o crédito. A tela mostra
 * um selo curto na lista e o texto do evento no detalhe.
 */
export function SeloIbscbs({ mensagem }: { mensagem?: string }) {
  const t = useT();
  if (!mensagem) return null;
  return (
    <Badge
      variant="warning"
      data-testid="aviso-ibscbs"
      title={mensagem}
      aria-label={`${t("Emitida sem IBS/CBS")}: ${mensagem}`}
    >
      <Warning className="mr-1 h-3 w-3" aria-hidden />
      {t("Emitida sem IBS/CBS")}
    </Badge>
  );
}

/**
 * O selo DESTA nota. Existe separado para a lista poder ser testada: só a
 * chave do `invoice_id` que tem o evento rende o selo; as vizinhas ficam sem.
 */
export function SeloDaNota({ notaId, avisos }: { notaId: string; avisos: Record<string, string> }) {
  return <SeloIbscbs mensagem={avisos[notaId]} />;
}

export function AvisoIbscbs({ mensagem }: { mensagem?: string }) {
  const t = useT();
  if (!mensagem) return null;
  return (
    <div
      data-testid="detalhe-ibscbs"
      className="rounded-lg border border-warning/40 bg-warning-bg p-2 text-xs text-warning-fg"
    >
      <p className="flex items-center gap-1.5 font-medium">
        <Warning className="h-3.5 w-3.5 shrink-0" aria-hidden />
        {t("Emitida sem IBS/CBS")}
      </p>
      <p className="mt-0.5">{mensagem}</p>
    </div>
  );
}
