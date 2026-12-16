"use client";

import type { Locale } from "date-fns";

import { Badge } from "@/components/ui/badge";
import {
  CARTEIRA_STATUS_BADGE,
  CARTEIRA_STATUS_LABEL,
  formatarDataCarteira,
  proximaAcaoDoContato,
  rotuloTipoTentativa,
  situacaoDaProximaAcao,
  type CarteiraStatus,
  type ContatoDaCarteira,
} from "@/lib/contacts/carteira";
import { Check, Clock, Dot, Warning } from "@/lib/ui/icons";

export type Traduzir = (texto: string) => string;

const STATUS_ICONE = {
  nao_contatado: Dot,
  contatado: Check,
  pedir_retorno: Clock,
} as const;

/** Badge de status da Carteira: sempre texto + ícone, nunca só cor. */
export function BadgeStatusDaCarteira({ status, t }: { status: CarteiraStatus; t: Traduzir }) {
  const Icone = STATUS_ICONE[status];
  return (
    <Badge variant={CARTEIRA_STATUS_BADGE[status]} className="w-fit shrink-0 whitespace-nowrap">
      <Icone size={12} weight="bold" aria-hidden />
      <span>{t(CARTEIRA_STATUS_LABEL[status])}</span>
    </Badge>
  );
}

/** Última tentativa registrada (tipo, data e resultado) ou "Sem tentativa". */
export function UltimaTentativaDaCarteira({
  contato,
  locale,
  t,
}: {
  contato: ContatoDaCarteira;
  locale: Locale;
  t: Traduzir;
}) {
  const tentativa = contato.ultima_tentativa;
  if (!tentativa) {
    return <span className="text-sm text-muted-foreground">{t("Sem tentativa")}</span>;
  }
  const tipo = t(rotuloTipoTentativa(tentativa.tipo));
  const data = formatarDataCarteira(
    tentativa.ocorrida_em ?? tentativa.created_at ?? null,
    locale,
  );
  const resultado = (tentativa.resultado ?? "").trim();
  return (
    <div className="min-w-0 space-y-0.5">
      <p className="truncate text-sm text-foreground" title={`${tipo} · ${data}`}>
        {tipo} · {data}
      </p>
      <p className="truncate text-xs text-muted-foreground" title={resultado || undefined}>
        {resultado || t("Sem resultado")}
      </p>
    </div>
  );
}

/** Próxima ação (data + nota) com marca textual de "Atrasada". */
export function ProximaAcaoDaCarteira({
  contato,
  locale,
  t,
}: {
  contato: ContatoDaCarteira;
  locale: Locale;
  t: Traduzir;
}) {
  const acao = proximaAcaoDoContato(contato);
  if (!acao) {
    return (
      <span className="text-sm text-muted-foreground" aria-label={t("Sem próxima ação")}>
        —
      </span>
    );
  }
  const situacao = situacaoDaProximaAcao(acao.em);
  const atrasada = situacao === "atrasada";
  const data = acao.em ? formatarDataCarteira(acao.em, locale) : "—";
  const rotuloAtrasada = `${data} · ${t("Atrasada")}`;

  return (
    <div className="min-w-0 space-y-0.5">
      {acao.em ? (
        <p className="flex flex-wrap items-center gap-x-1 text-sm text-foreground">
          <span>{data}</span>
          {atrasada ? (
            <span
              className="inline-flex items-center gap-0.5 text-xs font-medium text-warning-fg"
              title={t("Próxima ação atrasada")}
              aria-label={rotuloAtrasada}
            >
              <Warning size={12} weight="fill" aria-hidden />
              {t("Atrasada")}
            </span>
          ) : null}
        </p>
      ) : null}
      {acao.nota ? (
        <p className="truncate text-xs text-muted-foreground" title={acao.nota}>
          {acao.nota}
        </p>
      ) : null}
    </div>
  );
}
