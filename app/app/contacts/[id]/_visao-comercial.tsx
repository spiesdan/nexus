"use client";

import * as React from "react";
import Link from "next/link";

import { Badge } from "@/components/ui/badge";
import { useT } from "@/hooks/i18n/useT";
import { useTagDeIdioma } from "@/hooks/i18n/useLocaleDeData";
import { comoMoeda, numeroDoPedido } from "@/lib/format/moeda";
import type { HistoricoCompra } from "@/lib/comercial/radar-compras";
import type { TotalPagoDoContato, UltimaCompraComItens } from "@/lib/comercial/cliente-360";
import { linkDoNovoPedido } from "@/lib/pedidos/link-do-novo-pedido";
import { cn } from "@/lib/utils";
import { CheckCircle, Warning } from "@/lib/ui/icons";

export interface VisaoComercialDados {
  historico: HistoricoCompra;
  financeiro: TotalPagoDoContato;
  ultimaCompra: UltimaCompraComItens | null;
  /** Fuso da organização; datas comerciais nunca usam o do navegador. */
  fuso: string;
}

const DEFINICOES = [
  [
    "def-total-comprado",
    "Total comprado",
    "Soma dos pedidos válidos (exclui rascunho e cancelado), independente de pagamento.",
  ],
  [
    "def-total-pago",
    "Total pago",
    "Soma dos pagamentos vinculados aos títulos destes pedidos; é por pagamento, não por status do título. Sem título no Nexus, não é controlado aqui.",
  ],
  [
    "def-saldo",
    "Saldo em aberto",
    'Soma do saldo dos títulos vinculados a estes pedidos; não é "total comprado − total pago". Sem título no Nexus, não é controlado aqui.',
  ],
  ["def-pedidos", "Pedidos", "Pedidos válidos; não inclui rascunho nem cancelado."],
  ["def-ticket", "Ticket médio", "Total comprado ÷ número de pedidos válidos."],
  ["def-primeira", "Primeira compra", "Data do pedido válido mais antigo."],
  [
    "def-intervalo",
    "Intervalo de recompra",
    "Mediana dos dias entre dias distintos com compra; com menos de duas ocasiões, —.",
  ],
  ["def-ultima", "Última compra", "Data do pedido válido mais recente; o card mostra os itens."],
  [
    "def-traco",
    "—",
    "Fonte ausente, não zero. Zero é usado quando existe título e nenhum pagamento.",
  ],
] as const;

function diaNoFuso(iso: string, fuso: string, tagDoIdioma: string): string {
  return new Intl.DateTimeFormat(tagDoIdioma, {
    timeZone: fuso,
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  }).format(new Date(iso));
}

function diaDoHistorico(dia: string): string {
  if (!dia) return "";
  const [ano, mes, d] = dia.split("-");
  return d && mes && ano ? `${d}/${mes}/${ano}` : dia;
}

function Numero({
  rotulo,
  definicao,
  children,
  principal,
  apoio,
  testid,
}: {
  rotulo: string;
  definicao: string;
  children: React.ReactNode;
  principal?: boolean;
  apoio?: string;
  testid?: string;
}) {
  return (
    <div>
      <dt className="text-[10px] font-semibold tracking-[0.12em] text-muted-foreground uppercase">
        {rotulo}
      </dt>
      <dd
        className={cn(
          "mt-0.5 text-text tabular-nums",
          principal
            ? "text-2xl font-bold whitespace-nowrap sm:text-3xl"
            : "text-lg font-semibold whitespace-nowrap",
        )}
        aria-describedby={definicao}
        data-testid={testid}
      >
        {children}
      </dd>
      {apoio ? <p className="mt-0.5 text-[11px] text-text-subtle">{apoio}</p> : null}
    </div>
  );
}

function UltimaCompra({ dados }: { dados: VisaoComercialDados }) {
  const t = useT();
  const tagDoIdioma = useTagDeIdioma();
  const compra = dados.ultimaCompra;
  if (!compra) return null;
  const itens = compra.itens;
  const data = diaNoFuso(compra.data, dados.fuso, tagDoIdioma);

  return (
    <section
      aria-labelledby="ultima-compra"
      data-testid="visao-ultima-compra"
      className="rounded-xl border bg-card p-4"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 id="ultima-compra" className="text-sm font-semibold text-text">
            {t("Última compra")} · {t("Pedido")} {numeroDoPedido(compra.numero)} · {data}
          </h2>
          <p className="mt-0.5 flex flex-wrap items-center gap-2 text-[11px] text-text-subtle">
            <Badge variant="neutral" className="capitalize">
              {compra.status}
            </Badge>
            <span className="text-sm font-medium text-text tabular-nums">
              {comoMoeda(compra.totalCents, "BRL")}
            </span>
          </p>
        </div>
        <Link
          href={`/app/pedidos/${compra.id}`}
          className="text-sm font-medium text-accent-ink underline underline-offset-2"
          aria-label={`${t("Abrir pedido")} ${compra.numero}`}
        >
          {t("Ver pedido")}
        </Link>
      </div>

      {itens.length === 0 ? (
        <p className="mt-3 text-sm text-muted-foreground">
          {t("Itens não detalhados")} —{" "}
          <Link href={`/app/pedidos/${compra.id}`} className="underline underline-offset-2">
            {t("abrir o pedido")}
          </Link>
        </p>
      ) : (
        <ul className="mt-3 space-y-1.5">
          {itens.slice(0, 3).map((item, i) => (
            <li
              key={`${item.codigo}-${i}`}
              className={cn(
                "flex items-baseline justify-between gap-3 text-sm",
                i >= 2 && "hidden sm:flex",
              )}
            >
              <span className="min-w-0 truncate text-text" title={item.nome}>
                {item.nome}
              </span>
              <span className="shrink-0 text-xs text-text-subtle tabular-nums">
                {item.quantidade} un. · {comoMoeda(item.subtotalCents, "BRL")}
              </span>
            </li>
          ))}
        </ul>
      )}

      {itens.length > 2 ? (
        <p className="mt-2 text-[11px] text-text-subtle">
          <span className="sm:hidden">
            +{itens.length - 2} {t("itens")}
          </span>
          {itens.length > 3 ? (
            <span className="hidden sm:inline">
              +{itens.length - 3} {t("itens")}
            </span>
          ) : null}
        </p>
      ) : null}
    </section>
  );
}

export function VisaoComercial({
  contactId,
  dados,
  onVerPedidos,
  onVerFinanceiro,
}: {
  contactId: string;
  dados: VisaoComercialDados;
  onVerPedidos?: () => void;
  onVerFinanceiro?: () => void;
}) {
  const t = useT();
  const { historico, financeiro } = dados;
  const semCompras = historico.qtd_pedidos === 0;
  const semTitulo = !financeiro.temTitulo;
  const saldo = financeiro.saldoAbertoCents;
  const saldoTexto = comoMoeda(saldo, "BRL");
  const saldoTom = saldo > 0 ? "em aberto" : saldo < 0 ? "crédito" : "quitado";

  return (
    <div className="space-y-4">
      <section aria-labelledby="resumo-comercial" className="rounded-xl border bg-card p-4">
        <h2 id="resumo-comercial" className="sr-only">
          {t("Resumo comercial")}
        </h2>

        {semCompras ? (
          <div className="rounded-lg border border-dashed border-border px-4 py-8 text-center">
            <p className="text-sm font-medium text-text">{t("Ainda sem compras registradas.")}</p>
            <Link
              href={linkDoNovoPedido(contactId)}
              className="mt-3 inline-flex min-h-11 items-center text-sm font-medium text-accent-ink underline underline-offset-2"
            >
              {t("Criar pedido")}
            </Link>
          </div>
        ) : (
          <>
            <dl className="grid grid-cols-2 gap-4 sm:grid-cols-3">
              <div className="col-span-2 sm:col-span-1">
                <Numero
                  rotulo={t("Total comprado")}
                  definicao="def-total-comprado"
                  testid="visao-total-comprado"
                  principal
                  apoio={`${historico.qtd_pedidos} ${t("pedidos válidos")}`}
                >
                  {comoMoeda(historico.faturamento_cents, "BRL")}
                </Numero>
              </div>
              <Numero
                rotulo={t("Total pago")}
                definicao="def-total-pago"
                testid="visao-total-pago"
                apoio={
                  semTitulo
                    ? t("nenhum título no Nexus")
                    : `${financeiro.qtdTitulos} ${t("títulos")}`
                }
              >
                {semTitulo ? (
                  <span className="text-sm font-medium text-muted-foreground">
                    {t("Não controlado aqui")}
                  </span>
                ) : (
                  comoMoeda(financeiro.pagoCents, "BRL")
                )}
              </Numero>
              <Numero
                rotulo={t("Saldo em aberto")}
                definicao="def-saldo"
                testid="visao-saldo"
                principal
                apoio={semTitulo ? t("sem título no Nexus para calcular o saldo") : saldoTom}
              >
                {semTitulo ? (
                  <span className="text-sm font-medium text-muted-foreground">
                    {t("Não controlado aqui")}
                  </span>
                ) : (
                  <span
                    className={cn(
                      "inline-flex items-center gap-1.5 whitespace-nowrap",
                      saldo > 0 && "text-warning-fg",
                      saldo === 0 && "text-success-fg",
                    )}
                  >
                    {saldo > 0 ? (
                      <Warning className="h-4 w-4 shrink-0" aria-hidden />
                    ) : saldo === 0 ? (
                      <CheckCircle className="h-4 w-4 shrink-0" aria-hidden />
                    ) : null}
                    {saldoTexto}
                  </span>
                )}
              </Numero>
            </dl>

            <dl className="mt-5 grid grid-cols-2 gap-4 border-t border-border pt-4 sm:grid-cols-4">
              <Numero rotulo={t("Pedidos")} definicao="def-pedidos" testid="visao-pedidos">
                {historico.qtd_pedidos}
              </Numero>
              <Numero rotulo={t("Ticket médio")} definicao="def-ticket" testid="visao-ticket">
                {comoMoeda(historico.ticket_medio_cents, "BRL")}
              </Numero>
              <Numero
                rotulo={t("Primeira compra")}
                definicao="def-primeira"
                testid="visao-primeira"
              >
                {historico.primeira_compra ? (
                  diaDoHistorico(historico.primeira_compra)
                ) : (
                  <span aria-label={t("não disponível: sem compra válida")}>—</span>
                )}
              </Numero>
              <Numero
                rotulo={t("Intervalo de recompra")}
                definicao="def-intervalo"
                testid="visao-intervalo"
              >
                {historico.intervalo_mediano_dias == null ? (
                  <span aria-label={t("não disponível: menos de duas ocasiões de compra")}>—</span>
                ) : (
                  `${historico.intervalo_mediano_dias} ${t("dias")}`
                )}
              </Numero>
            </dl>

            {semTitulo ? (
              <div
                data-testid="aviso-sem-titulo"
                className="mt-4 rounded-lg border border-info/40 bg-info-bg p-3 text-xs text-info-fg"
              >
                <p className="font-medium">
                  {t("O total pago e o saldo saem dos títulos financeiros.")}
                </p>
                <p className="mt-0.5">
                  {t(
                    "Nenhum título foi gerado para este cliente — pedido importado chega como entregue e não passa pelo faturamento daqui. Para lançar, use o financeiro.",
                  )}
                </p>
                <div className="mt-2 flex flex-wrap gap-2">
                  <button
                    type="button"
                    className="inline-flex min-h-11 items-center justify-center rounded-lg border border-border px-3 text-xs font-medium text-text"
                    onClick={() => onVerPedidos?.()}
                  >
                    {t("Ver pedidos do cliente")}
                  </button>
                  <button
                    type="button"
                    className="inline-flex min-h-11 items-center justify-center rounded-lg border border-border px-3 text-xs font-medium text-text"
                    onClick={() => onVerFinanceiro?.()}
                  >
                    {t("Abrir financeiro")}
                  </button>
                </div>
              </div>
            ) : null}
          </>
        )}
      </section>

      {semCompras ? null : <UltimaCompra dados={dados} />}

      <section aria-labelledby="definicoes" className="rounded-xl border bg-card p-4">
        <h2 id="definicoes" className="text-sm font-semibold text-text">
          {t("Como calculamos")}
        </h2>
        <dl className="mt-2 grid grid-cols-1 gap-x-6 gap-y-2 text-[11px] leading-snug text-muted-foreground sm:grid-cols-2">
          {DEFINICOES.map(([id, rotulo, texto]) => (
            <div key={id} id={id}>
              <dt className="font-medium text-text">{t(rotulo)}</dt>
              <dd>{t(texto)}</dd>
            </div>
          ))}
        </dl>
      </section>
    </div>
  );
}
