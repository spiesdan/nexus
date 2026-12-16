"use client";

import * as React from "react";
import Link from "next/link";

import { Badge } from "@/components/ui/badge";
import {
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useT } from "@/hooks/i18n/useT";
import { useTagDeIdioma } from "@/hooks/i18n/useLocaleDeData";
import { comoMoeda, numeroDoPedido } from "@/lib/format/moeda";
import type { HistoricoCompra } from "@/lib/comercial/radar-compras";
import type {
  ComprasValidas,
  ProdutoRecorrente,
  TotalPagoDoContato,
  UltimaCompraComItens,
} from "@/lib/comercial/cliente-360";
import { linkDoNovoPedido } from "@/lib/pedidos/link-do-novo-pedido";
import { hrefDoDetalheDoContato } from "@/lib/contacts/url-da-lista";
import { cn } from "@/lib/utils";
import { CheckCircle, Warning } from "@/lib/ui/icons";

export interface VisaoComercialDados {
  historico: HistoricoCompra;
  financeiro: TotalPagoDoContato;
  ultimaCompra: UltimaCompraComItens | null;
  recorrentes: ProdutoRecorrente[];
  compras: ComprasValidas;
  /** Nome do cliente para o caption da tabela de histórico. */
  nomeCliente: string;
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
    "def-recorrentes",
    "Produtos recorrentes",
    'Produto comprado em 2 ou mais ocasiões; frequência = mediana dos intervalos entre compras ("a cada N dias"); top 3 por valor.',
  ],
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

function ProdutosRecorrentes({
  produtos,
  fuso,
  onVerProdutos,
}: {
  produtos: ProdutoRecorrente[];
  fuso: string;
  onVerProdutos?: () => void;
}) {
  const t = useT();
  const tagDoIdioma = useTagDeIdioma();
  return (
    <section
      aria-labelledby="produtos-recorrentes"
      data-testid="visao-recorrentes"
      className="rounded-xl border bg-card p-4"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <h2 id="produtos-recorrentes" className="text-sm font-semibold text-text">
          {t("Produtos recorrentes")}
        </h2>
        <button
          type="button"
          className="min-h-11 text-sm font-medium text-accent-ink underline underline-offset-2"
          onClick={() => onVerProdutos?.()}
        >
          {t("Ver produtos")}
        </button>
      </div>
      {produtos.length === 0 ? (
        <p className="mt-2 text-sm text-muted-foreground">
          {t("Sem produto comprado em mais de uma ocasião ainda.")}
        </p>
      ) : (
        <ul className="mt-2 divide-y divide-border">
          {produtos.map((produto, i) => (
            <li
              key={produto.codigo || produto.nome}
              className={cn(
                "flex min-h-11 flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 py-2 text-sm",
                i >= 2 && "hidden sm:flex",
              )}
            >
              <span className="min-w-0 font-medium text-text" title={produto.nome}>
                {produto.nome}
              </span>
              <span className="text-xs text-text-subtle tabular-nums">
                {produto.intervaloMedianoDias == null ? (
                  <span aria-label={t("não disponível: menos de duas compras")}>—</span>
                ) : (
                  `${t("a cada")} ${produto.intervaloMedianoDias} ${t("dias")}`
                )}{" "}
                · {produto.pedidos} {t("compras")} · {t("última")}{" "}
                {diaNoFuso(produto.ultimaCompra, fuso, tagDoIdioma)}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/**
 * Números de página que o rodapé mostra: até cinco, centrados na atual, com
 * primeira e última quando a janela não as alcança. Sem isso, um cliente com
 * 40 páginas viraria 40 alvos no celular.
 */
function paginasDaJanela(atual: number, total: number): (number | "gap")[] {
  const JANELA = 5;
  if (total <= JANELA) return Array.from({ length: total }, (_, i) => i + 1);
  const inicio = Math.min(Math.max(1, atual - 2), total - JANELA + 1);
  const janela = Array.from({ length: JANELA }, (_, i) => inicio + i);
  const paginas: (number | "gap")[] = [];
  if (janela[0]! > 1) {
    paginas.push(1);
    if (janela[0]! > 2) paginas.push("gap");
  }
  paginas.push(...janela);
  const ultima = janela[janela.length - 1]!;
  if (ultima < total) {
    if (ultima < total - 1) paginas.push("gap");
    paginas.push(total);
  }
  return paginas;
}

function HistoricoDeCompras({
  contactId,
  compras,
  fuso,
  cliente,
  voltarHref,
  onVerPedidos,
}: {
  contactId: string;
  compras: ComprasValidas;
  fuso: string;
  cliente: string;
  voltarHref?: string;
  onVerPedidos?: () => void;
}) {
  const t = useT();
  const tagDoIdioma = useTagDeIdioma();
  const totalPaginas = Math.max(1, Math.ceil(compras.total / Math.max(1, compras.limite)));
  const primeiroDaPagina =
    compras.total === 0 ? 0 : (compras.pagina - 1) * compras.limite + 1;
  const ultimoDaPagina = Math.min(compras.total, compras.pagina * compras.limite);
  return (
    <section
      aria-labelledby="historico-compras"
      data-testid="visao-historico"
      className="rounded-xl border bg-card p-4"
    >
      <h2 id="historico-compras" className="text-sm font-semibold text-text">
        {t("Histórico de compras")}
      </h2>
      {compras.compras.length === 0 ? (
        <div className="mt-2 rounded-lg border border-dashed border-border px-4 py-6 text-center">
          <p className="text-sm font-medium text-text">{t("Nenhuma compra válida ainda.")}</p>
          <div className="mt-2 flex flex-wrap items-center justify-center gap-x-4">
            <Link
              href={linkDoNovoPedido(contactId)}
              className="inline-flex min-h-11 items-center text-sm font-medium text-accent-ink underline underline-offset-2"
            >
              {t("Criar pedido")}
            </Link>
            <button
              type="button"
              onClick={() => onVerPedidos?.()}
              className="inline-flex min-h-11 items-center text-sm font-medium text-accent-ink underline underline-offset-2"
            >
              {t("Ver todos os pedidos")}
            </button>
          </div>
        </div>
      ) : (
        <>
          {/* No celular, duas linhas por compra: data, pedido, status, itens e
              total sem scroll horizontal. A tabela fica a partir de sm. */}
          <ul className="mt-2 divide-y divide-border sm:hidden" data-testid="historico-mobile">
            {compras.compras.map((compra) => {
              const data = diaNoFuso(compra.data, fuso, tagDoIdioma);
              const itens =
                compra.itens == null
                  ? t("Itens não detalhados")
                  : `${compra.itens} ${t("itens")}`;
              return (
                <li key={compra.id}>
                  <Link
                    href={`/app/pedidos/${compra.id}`}
                    aria-label={`${t("Abrir pedido")} ${compra.numero}, ${data}, ${itens}, ${comoMoeda(compra.totalCents, "BRL")}`}
                    className="flex min-h-14 flex-col justify-center gap-0.5 py-2.5"
                  >
                    <span className="flex items-center justify-between gap-2 text-sm">
                      <span className="text-muted-foreground tabular-nums">{data}</span>
                      <span className="font-medium text-accent-ink underline underline-offset-2">
                        {numeroDoPedido(compra.numero)}
                      </span>
                      <Badge variant="neutral" className="capitalize">
                        {compra.status}
                      </Badge>
                    </span>
                    <span className="flex items-center justify-between gap-2 text-xs text-text-subtle tabular-nums">
                      <span>{itens}</span>
                      <span>{comoMoeda(compra.totalCents, "BRL")}</span>
                    </span>
                  </Link>
                </li>
              );
            })}
          </ul>
          <Table className="mt-2 hidden min-w-[34rem] sm:table">
          <TableCaption className="sr-only">
            {t("Histórico de compras de")} {cliente}, {t("página")} {compras.pagina} {t("de")}{" "}
            {totalPaginas}, {compras.total} {t("compras válidas")}
          </TableCaption>
          <TableHeader>
            <TableRow>
              <TableHead scope="col">{t("Data")}</TableHead>
              <TableHead scope="col">{t("Pedido")}</TableHead>
              <TableHead scope="col">{t("Status")}</TableHead>
              <TableHead scope="col" className="text-right">
                {t("Itens")}
              </TableHead>
              <TableHead scope="col" className="text-right">
                {t("Total")}
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {compras.compras.map((compra) => (
              <TableRow key={compra.id}>
                <TableCell className="whitespace-nowrap text-muted-foreground tabular-nums">
                  {diaNoFuso(compra.data, fuso, tagDoIdioma)}
                </TableCell>
                <TableCell>
                  <Link
                    href={`/app/pedidos/${compra.id}`}
                    className="inline-flex min-h-11 items-center font-medium text-accent-ink underline underline-offset-2"
                    aria-label={`${t("Abrir pedido")} ${compra.numero}`}
                  >
                    {numeroDoPedido(compra.numero)}
                  </Link>
                </TableCell>
                <TableCell>
                  <Badge variant="neutral" className="capitalize">
                    {compra.status}
                  </Badge>
                </TableCell>
                <TableCell className="text-right tabular-nums">
                  {compra.itens == null ? (
                    <span aria-label={t("não disponível: itens não detalhados")}>—</span>
                  ) : (
                    compra.itens
                  )}
                </TableCell>
                <TableCell className="text-right tabular-nums">
                  {comoMoeda(compra.totalCents, "BRL")}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
        </>
      )}

      {compras.compras.length > 0 ? (
        <nav
          aria-label={t("Paginação do histórico")}
          className="mt-3 flex flex-wrap items-center justify-between gap-2"
        >
          <span className="text-xs text-text-subtle tabular-nums">
            {primeiroDaPagina}–{ultimoDaPagina} {t("de")} {compras.total}
          </span>
          <span className="sr-only">
            {t("Página")} {compras.pagina} {t("de")} {totalPaginas}
          </span>
          {totalPaginas > 1 ? (
            <ul className="flex flex-wrap items-center justify-center gap-1">
              <li>
                <Link
                  href={hrefDoDetalheDoContato(contactId, {
                    compras: Math.max(1, compras.pagina - 1),
                    voltar: voltarHref,
                  })}
                  aria-disabled={compras.pagina <= 1}
                  className={cn(
                    "inline-flex min-h-11 min-w-11 items-center justify-center rounded-lg border px-3 text-sm",
                    compras.pagina <= 1 && "pointer-events-none opacity-50",
                  )}
                >
                  {t("Anterior")}
                </Link>
              </li>
              {paginasDaJanela(compras.pagina, totalPaginas).map((pagina, indice) =>
                pagina === "gap" ? (
                  <li key={`gap-${indice}`} aria-hidden className="px-0.5 text-xs text-text-subtle">
                    …
                  </li>
                ) : (
                  <li key={pagina}>
                    <Link
                      href={hrefDoDetalheDoContato(contactId, {
                        compras: pagina,
                        voltar: voltarHref,
                      })}
                      aria-label={`${t("Página")} ${pagina}`}
                      aria-current={pagina === compras.pagina ? "page" : undefined}
                      className={cn(
                        "inline-flex min-h-11 min-w-11 items-center justify-center rounded-lg border px-3 text-sm tabular-nums",
                        pagina === compras.pagina &&
                          "border-accent-ink bg-accent/10 font-semibold text-accent-ink",
                      )}
                    >
                      {pagina}
                    </Link>
                  </li>
                ),
              )}
              <li>
                <Link
                  href={hrefDoDetalheDoContato(contactId, {
                    compras: Math.min(totalPaginas, compras.pagina + 1),
                    voltar: voltarHref,
                  })}
                  aria-disabled={compras.pagina >= totalPaginas}
                  className={cn(
                    "inline-flex min-h-11 min-w-11 items-center justify-center rounded-lg border px-3 text-sm",
                    compras.pagina >= totalPaginas && "pointer-events-none opacity-50",
                  )}
                >
                  {t("Próxima")}
                </Link>
              </li>
            </ul>
          ) : null}
        </nav>
      ) : null}
    </section>
  );
}

export function VisaoComercial({
  contactId,
  dados,
  voltarHref,
  onVerPedidos,
  onVerFinanceiro,
  onVerProdutos,
}: {
  contactId: string;
  dados: VisaoComercialDados;
  /** Lista de Clientes com os filtros ativos, preservada ao paginar o histórico. */
  voltarHref?: string;
  onVerPedidos?: () => void;
  onVerFinanceiro?: () => void;
  onVerProdutos?: () => void;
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
          <div
            className="rounded-lg border border-dashed border-border px-4 py-8 text-center"
            data-testid="vazio-visao-comercial"
          >
            <p className="text-sm font-medium text-text">{t("Ainda sem compras registradas.")}</p>
            <p className="mx-auto mt-1 max-w-md text-xs text-muted-foreground">
              {t(
                "Rascunhos e cancelados não contam como compra; eles ficam na aba Pedidos.",
              )}
            </p>
            <div className="mt-3 flex flex-wrap items-center justify-center gap-x-4">
              <Link
                href={linkDoNovoPedido(contactId)}
                className="inline-flex min-h-11 items-center text-sm font-medium text-accent-ink underline underline-offset-2"
              >
                {t("Criar pedido")}
              </Link>
              <button
                type="button"
                onClick={() => onVerPedidos?.()}
                className="inline-flex min-h-11 items-center text-sm font-medium text-accent-ink underline underline-offset-2"
              >
                {t("Ver todos os pedidos")}
              </button>
            </div>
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

      {semCompras ? null : (
        <>
          <UltimaCompra dados={dados} />
          <ProdutosRecorrentes
            produtos={dados.recorrentes}
            fuso={dados.fuso}
            onVerProdutos={onVerProdutos}
          />
          <HistoricoDeCompras
            contactId={contactId}
            compras={dados.compras}
            fuso={dados.fuso}
            cliente={dados.nomeCliente}
            voltarHref={voltarHref}
            onVerPedidos={onVerPedidos}
          />
        </>
      )}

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
