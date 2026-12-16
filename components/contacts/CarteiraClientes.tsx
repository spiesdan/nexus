"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import type { Locale } from "date-fns";

import { AbasDeClientes } from "@/components/contacts/AbasDeClientes";
import {
  FilterBar,
  FilterChips,
  FilterSearch,
  FilterSelect,
  type ActiveChip,
} from "@/components/filters/FilterBar";
import { AvisoSemConexao } from "@/components/nexus-ui/feedback/AvisoSemConexao";
import { NexusEmptyState } from "@/components/nexus-ui/feedback/NexusEmptyState";
import { NexusErrorState } from "@/components/nexus-ui/feedback/NexusErrorState";
import { NexusTableSkeleton } from "@/components/nexus-ui/feedback/NexusSkeleton";
import { NexusPageHeader } from "@/components/nexus-ui/layout/NexusPageHeader";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import {
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useLocaleDeData } from "@/hooks/i18n/useLocaleDeData";
import { useT } from "@/hooks/i18n/useT";
import type { CidadeCanonica } from "@/lib/contacts/cidades";
import {
  CARTEIRA_STATUS,
  CARTEIRA_STATUS_BADGE,
  CARTEIRA_STATUS_LABEL,
  PROXIMA_ACAO_FILTROS,
  PROXIMA_ACAO_FILTRO_LABEL,
  SEM_CIDADE_UF,
  SEM_CIDADE_UF_VALOR,
  agruparContatosDaCarteira,
  cnpjValidoDoContato,
  cidadeDoContato,
  fantasiaDiferente,
  formatarDataCarteira,
  nomeDaCarteira,
  ordenarContatosDaCarteira,
  proximaAcaoDoContato,
  rotuloTipoTentativa,
  situacaoDaProximaAcao,
  statusDaCarteira,
  telefoneDoContato,
  totalDaCarteira,
  type CarteiraStatus,
  type ContatoDaCarteira,
  type EstadoFiltrosCarteira,
  type GrupoDaCarteira,
  type ProximaAcaoFiltro,
  type ResumoDaCarteira,
} from "@/lib/contacts/carteira";
import {
  Check,
  Clock,
  Dot,
  IdentificationCard,
  MagnifyingGlass,
  UsersThree,
  Warning,
} from "@/lib/ui/icons";

type Traduzir = (texto: string) => string;

const STATUS_ICONE = {
  nao_contatado: Dot,
  contatado: Check,
  pedir_retorno: Clock,
} as const;

export interface CarteiraClientesProps {
  filtros: EstadoFiltrosCarteira;
  cidades: CidadeCanonica[];
  semMunicipio: number;
  contatos: ContatoDaCarteira[];
  resumo: ResumoDaCarteira[] | null;
  isLoading: boolean;
  isError: boolean;
  isFetching: boolean;
  isFetchingNextPage: boolean;
  hasNextPage: boolean;
  isPaused?: boolean;
  onRetry: () => void;
  onCarregarMais: () => void;
  onMudarFiltros: (patch: Partial<EstadoFiltrosCarteira>) => void;
  onLimparFiltros: () => void;
}

function contagemDeStatus(n: number, singular: string, plural: string): string {
  return `${n} ${n === 1 ? singular : plural}`;
}

function BadgeStatus({ status, t }: { status: CarteiraStatus; t: Traduzir }) {
  const Icone = STATUS_ICONE[status];
  return (
    <Badge variant={CARTEIRA_STATUS_BADGE[status]} className="w-fit shrink-0 whitespace-nowrap">
      <Icone size={12} weight="bold" aria-hidden />
      <span>{t(CARTEIRA_STATUS_LABEL[status])}</span>
    </Badge>
  );
}

function DadosDoCliente({
  contato,
  nome,
  t,
}: {
  contato: ContatoDaCarteira;
  nome: string;
  t: Traduzir;
}) {
  const fantasia = fantasiaDiferente(contato, nome);
  const cnpj = cnpjValidoDoContato(contato);
  return (
    <div className="min-w-0">
      <Link
        href={`/app/contacts/${contato.id}`}
        className="line-clamp-2 break-words font-medium text-foreground hover:underline"
        title={nome}
      >
        {nome}
      </Link>
      {fantasia ? (
        <p className="truncate text-xs text-muted-foreground" title={fantasia}>
          {fantasia}
        </p>
      ) : null}
      <p
        className="truncate text-xs text-muted-foreground"
        title={cnpj ? `CNPJ ${cnpj}` : undefined}
      >
        {cnpj ? `CNPJ ${cnpj}` : t("Sem CNPJ")}
      </p>
    </div>
  );
}

function UltimaTentativaConteudo({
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
      <p
        className="truncate text-xs text-muted-foreground"
        title={resultado || undefined}
      >
        {resultado || t("Sem resultado")}
      </p>
    </div>
  );
}

function ProximaAcaoConteudo({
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
  const data = actionData(acao.em, locale);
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

function actionData(em: string | null, locale: Locale): string {
  return em ? formatarDataCarteira(em, locale) : "—";
}

function AbrirFichaIcone({
  contato,
  nome,
  t,
}: {
  contato: ContatoDaCarteira;
  nome: string;
  t: Traduzir;
}) {
  return (
    <Button variant="ghost" size="icon" className="h-9 w-9" asChild>
      <Link
        href={`/app/contacts/${contato.id}`}
        aria-label={`${t("Abrir ficha de")} ${nome}`}
        title={`${t("Abrir ficha de")} ${nome}`}
      >
        <IdentificationCard size={18} weight="regular" aria-hidden />
      </Link>
    </Button>
  );
}

/**
 * Tabela desktop. `compacta` esconde Cidade/UF, Telefone e Próxima ação como
 * colunas e as leva para dentro de Cliente/Última tentativa (1024–1279px).
 */
function TabelaDeContatos({
  contatos,
  titulo,
  compacta,
  locale,
  t,
}: {
  contatos: ContatoDaCarteira[];
  titulo: string;
  compacta: boolean;
  locale: Locale;
  t: Traduzir;
}) {
  return (
    <div
      className={
        compacta
          ? "relative hidden overflow-hidden rounded-lg border bg-card lg:block xl:hidden"
          : "relative hidden overflow-hidden rounded-lg border bg-card xl:block"
      }
      data-testid={compacta ? "carteira-tabela-compacta" : "carteira-tabela-desktop"}
    >
      <Table className="table-fixed">
        <TableCaption className="sr-only">{titulo}</TableCaption>
        <colgroup>
          {compacta ? (
            <>
              <col className="w-[42%]" />
              <col className="w-[16%]" />
              <col className="w-[30%]" />
              <col className="w-[12%]" />
            </>
          ) : (
            <>
              <col className="w-[26%]" />
              <col className="w-[10%]" />
              <col className="w-[12%]" />
              <col className="w-[14%]" />
              <col className="w-[18%]" />
              <col className="w-[13%]" />
              <col className="w-[7%]" />
            </>
          )}
        </colgroup>
        <TableHeader>
          <TableRow>
            <TableHead>{t("Cliente")}</TableHead>
            {!compacta ? <TableHead>{t("Cidade/UF")}</TableHead> : null}
            {!compacta ? <TableHead>{t("Telefone")}</TableHead> : null}
            <TableHead>{t("Status")}</TableHead>
            <TableHead>{t("Última tentativa")}</TableHead>
            {!compacta ? <TableHead>{t("Próxima ação")}</TableHead> : null}
            <TableHead className="text-right">
              <span className="sr-only">{t("Ações")}</span>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {contatos.map((contato) => {
            const nome = nomeDaCarteira(contato, t);
            const cidade = cidadeDoContato(contato).rotulo;
            const telefone = telefoneDoContato(contato);
            const status = statusDaCarteira(contato);
            return (
              <TableRow key={contato.id}>
                <TableCell className="py-3 align-top">
                  <DadosDoCliente contato={contato} nome={nome} t={t} />
                  {compacta ? (
                    <p
                      className="mt-1 truncate text-xs text-muted-foreground"
                      title={`${cidade} · ${telefone || t("Sem telefone")}`}
                    >
                      {cidade} · {telefone || t("Sem telefone")}
                    </p>
                  ) : null}
                </TableCell>
                {!compacta ? (
                  <>
                    <TableCell className="py-3 align-top text-sm text-muted-foreground">
                      <span className="block truncate" title={cidade}>
                        {cidade}
                      </span>
                    </TableCell>
                    <TableCell className="py-3 align-top text-sm text-muted-foreground">
                      <span
                        className="block truncate"
                        title={telefone || undefined}
                      >
                        {telefone || t("Sem telefone")}
                      </span>
                    </TableCell>
                  </>
                ) : null}
                <TableCell className="py-3 align-top">
                  <BadgeStatus status={status} t={t} />
                </TableCell>
                <TableCell className="py-3 align-top">
                  <UltimaTentativaConteudo contato={contato} locale={locale} t={t} />
                  {compacta ? (
                    <div className="mt-2 min-w-0">
                      <p className="text-[10px] font-medium tracking-[0.12em] text-muted-foreground uppercase">
                        {t("Próxima ação")}
                      </p>
                      <ProximaAcaoConteudo contato={contato} locale={locale} t={t} />
                    </div>
                  ) : null}
                </TableCell>
                {!compacta ? (
                  <TableCell className="py-3 align-top">
                    <ProximaAcaoConteudo contato={contato} locale={locale} t={t} />
                  </TableCell>
                ) : null}
                <TableCell className="py-3 text-right align-top">
                  <AbrirFichaIcone contato={contato} nome={nome} t={t} />
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </div>
  );
}

function CartoesDeContatos({
  contatos,
  locale,
  t,
}: {
  contatos: ContatoDaCarteira[];
  locale: Locale;
  t: Traduzir;
}) {
  return (
    <ul
      className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:hidden"
      data-testid="carteira-cards"
    >
      {contatos.map((contato) => {
        const nome = nomeDaCarteira(contato, t);
        const cidade = cidadeDoContato(contato).rotulo;
        const telefone = telefoneDoContato(contato);
        const status = statusDaCarteira(contato);
        return (
          <li key={contato.id} className="min-w-0">
            <article className="relative flex h-full min-w-0 flex-col gap-3 rounded-lg border bg-card p-3">
              <div className="flex flex-wrap items-start justify-between gap-x-2 gap-y-1">
                <div className="min-w-0 flex-1">
                  <DadosDoCliente contato={contato} nome={nome} t={t} />
                </div>
                <BadgeStatus status={status} t={t} />
              </div>
              <p className="text-sm break-words text-muted-foreground">
                {cidade} · {telefone || t("Sem telefone")}
              </p>
              <dl className="grid grid-cols-1 gap-2 border-t pt-2">
                <div className="min-w-0">
                  <dt className="text-[10px] font-medium tracking-[0.12em] text-muted-foreground uppercase">
                    {t("Última tentativa")}
                  </dt>
                  <dd className="mt-0.5">
                    <UltimaTentativaConteudo contato={contato} locale={locale} t={t} />
                  </dd>
                </div>
                <div className="min-w-0">
                  <dt className="text-[10px] font-medium tracking-[0.12em] text-muted-foreground uppercase">
                    {t("Próxima ação")}
                  </dt>
                  <dd className="mt-0.5">
                    <ProximaAcaoConteudo contato={contato} locale={locale} t={t} />
                  </dd>
                </div>
              </dl>
              <div className="mt-auto border-t pt-2">
                <Button asChild variant="outline" className="min-h-11 w-full">
                  <Link
                    href={`/app/contacts/${contato.id}`}
                    aria-label={`${t("Abrir ficha de")} ${nome}`}
                  >
                    <IdentificationCard size={16} aria-hidden />
                    <span>{t("Abrir ficha")}</span>
                  </Link>
                </Button>
              </div>
            </article>
          </li>
        );
      })}
    </ul>
  );
}

function ListaDaCarteira({
  contatos,
  titulo,
  locale,
  t,
}: {
  contatos: ContatoDaCarteira[];
  titulo: string;
  locale: Locale;
  t: Traduzir;
}) {
  return (
    <>
      <TabelaDeContatos
        contatos={contatos}
        titulo={titulo}
        compacta={false}
        locale={locale}
        t={t}
      />
      <TabelaDeContatos
        contatos={contatos}
        titulo={titulo}
        compacta
        locale={locale}
        t={t}
      />
      <CartoesDeContatos contatos={contatos} locale={locale} t={t} />
    </>
  );
}

function ConteudoDaCarteira({
  grupos,
  contatosOrdenados,
  agrupar,
  locale,
  t,
}: {
  grupos: GrupoDaCarteira[];
  contatosOrdenados: ContatoDaCarteira[];
  agrupar: EstadoFiltrosCarteira["agrupar"];
  locale: Locale;
  t: Traduzir;
}) {
  if (agrupar === "lista") {
    return (
      <div className="relative space-y-3" data-testid="carteira-lista-unica">
        <ListaDaCarteira
          contatos={contatosOrdenados}
          titulo={t("Clientes da carteira")}
          locale={locale}
          t={t}
        />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {grupos.map((grupo, indice) => {
        const idTitulo = `carteira-grupo-${indice}`;
        const rotuloTotal = `${grupo.rotulo} · ${grupo.total} ${
          grupo.total === 1 ? t("cliente") : t("clientes")
        }`;
        return (
          <section
            key={grupo.chave}
            aria-labelledby={idTitulo}
            className="relative space-y-2"
            data-testid="carteira-grupo"
          >
            <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
              <h2 id={idTitulo} className="text-base font-semibold text-foreground">
                {grupo.rotulo}{" "}
                <span className="text-sm font-normal text-muted-foreground">
                  · {grupo.total} {grupo.total === 1 ? t("cliente") : t("clientes")}
                </span>
              </h2>
              {grupo.temMais ? (
                <span className="text-xs text-muted-foreground">
                  {t("Mostrando")} {grupo.mostrando} {t("de")} {grupo.total}
                </span>
              ) : null}
            </div>
            <p className="text-xs text-muted-foreground" data-testid="carteira-contagens-grupo">
              {contagemDeStatus(
                grupo.nao_contatado,
                t("não contatado"),
                t("não contatados"),
              )}{" "}
              ·{" "}
              {contagemDeStatus(grupo.contatado, t("contatado"), t("contatados"))} ·{" "}
              {contagemDeStatus(grupo.pedir_retorno, t("pedir retorno"), t("pedir retorno"))}
            </p>
            <ListaDaCarteira
              contatos={grupo.contatos}
              titulo={`${t("Clientes da carteira")} — ${rotuloTotal}`}
              locale={locale}
              t={t}
            />
          </section>
        );
      })}
    </div>
  );
}

export function CarteiraClientes({
  filtros,
  cidades,
  semMunicipio,
  contatos,
  resumo,
  isLoading,
  isError,
  isFetching,
  isFetchingNextPage,
  hasNextPage,
  isPaused,
  onRetry,
  onCarregarMais,
  onMudarFiltros,
  onLimparFiltros,
}: CarteiraClientesProps) {
  const t = useT();
  const locale = useLocaleDeData();
  const [buscaInput, setBuscaInput] = useState(filtros.busca);
  const onMudarRef = useRef(onMudarFiltros);

  useEffect(() => {
    onMudarRef.current = onMudarFiltros;
  });

  // Debounce de 250ms só na digitação; não dispara quando o valor já é o aplicado.
  useEffect(() => {
    if (buscaInput === filtros.busca) return;
    const timer = setTimeout(() => {
      onMudarRef.current({ busca: buscaInput });
    }, 250);
    return () => clearTimeout(timer);
  }, [buscaInput, filtros.busca]);

  const resumoEfetivo = resumo && resumo.length > 0 ? resumo : null;

  const grupos = useMemo(
    () => agruparContatosDaCarteira(contatos, resumoEfetivo, t),
    [contatos, resumoEfetivo, t],
  );
  const contatosOrdenados = useMemo(
    () => ordenarContatosDaCarteira(contatos, t),
    [contatos, t],
  );

  const total = totalDaCarteira(contatos.length, resumoEfetivo);
  const plural = total === 1 ? t("cliente") : t("clientes");
  const textoContagem =
    contatos.length === 0
      ? `0 ${t("clientes")}`
      : total > contatos.length
        ? `${t("Mostrando")} ${contatos.length} ${t("de")} ${total} ${plural}`
        : `${total} ${plural}`;

  const opcoesCidade = useMemo(() => {
    const opcoes = cidades.map((c) => ({ value: c.rotulo, label: c.rotulo }));
    if (
      (semMunicipio > 0 || filtros.cidade === SEM_CIDADE_UF_VALOR) &&
      !opcoes.some((o) => o.value === SEM_CIDADE_UF_VALOR)
    ) {
      opcoes.push({ value: SEM_CIDADE_UF_VALOR, label: t(SEM_CIDADE_UF) });
    }
    if (filtros.cidade && !opcoes.some((o) => o.value === filtros.cidade)) {
      // URL com cidade que ainda não chegou na lista canônica: não some o valor.
      opcoes.unshift({ value: filtros.cidade, label: filtros.cidade });
    }
    return opcoes;
  }, [cidades, semMunicipio, filtros.cidade, t]);

  const rotuloCidadeAtiva =
    filtros.cidade === SEM_CIDADE_UF_VALOR
      ? t(SEM_CIDADE_UF)
      : filtros.cidade;

  const chips: ActiveChip[] = [];
  if (filtros.busca) {
    chips.push({
      key: "busca",
      label: `${t("Buscar")}: ${filtros.busca}`,
      onRemove: () => {
        setBuscaInput("");
        onMudarFiltros({ busca: "" });
      },
    });
  }
  if (filtros.cidade) {
    chips.push({
      key: "cidade",
      label: `${t("Cidade/UF")}: ${rotuloCidadeAtiva}`,
      onRemove: () => onMudarFiltros({ cidade: "" }),
    });
  }
  if (filtros.status) {
    chips.push({
      key: "status",
      label: `${t("Status")}: ${t(CARTEIRA_STATUS_LABEL[filtros.status])}`,
      onRemove: () => onMudarFiltros({ status: "" }),
    });
  }
  if (filtros.proximaAcao) {
    chips.push({
      key: "acao",
      label: `${t("Próxima ação")}: ${t(PROXIMA_ACAO_FILTRO_LABEL[filtros.proximaAcao])}`,
      onRemove: () => onMudarFiltros({ proximaAcao: "" }),
    });
  }

  function limparTudo() {
    setBuscaInput("");
    onLimparFiltros();
  }

  const temFiltros = chips.length > 0;
  const atualizando = isFetching && !isLoading && !isFetchingNextPage;
  const mostrarVazio = !isLoading && !isError && contatos.length === 0;
  const mostrarErro = !isLoading && isError && contatos.length === 0;
  const mostrarLista = !isLoading && !mostrarErro && contatos.length > 0;

  return (
    <div className="relative space-y-4">
      <NexusPageHeader
        title={t("Carteira de Clientes")}
        subtitle={t("Organize seus clientes por cidade e acompanhe quem falta contatar.")}
        navigation={
          <span className="inline-flex flex-wrap items-center gap-1">
            <Link href="/app/contacts" className="hover:text-foreground hover:underline">
              {t("Clientes")}
            </Link>
            <span aria-hidden>/</span>
            <span aria-current="page">{t("Carteira de Clientes")}</span>
          </span>
        }
      />

      <AbasDeClientes ativa="carteira" />

      <FilterBar ariaLabel={t("Filtros da carteira")}>
        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-end">
          <FilterSearch
            id="carteira-busca"
            label={t("Buscar cliente")}
            value={buscaInput}
            onChange={setBuscaInput}
            placeholder={t("Nome, CNPJ ou telefone")}
            dataTestId="carteira-busca"
          />
          <FilterSelect
            id="carteira-cidade"
            label={t("Cidade/UF")}
            value={filtros.cidade}
            onChange={(valor) => onMudarFiltros({ cidade: valor })}
            options={opcoesCidade}
            allLabel={t("Todas as cidades")}
          />
          <FilterSelect
            id="carteira-status"
            label={t("Status")}
            value={filtros.status}
            onChange={(valor) =>
              onMudarFiltros({ status: valor as CarteiraStatus | "" })
            }
            options={CARTEIRA_STATUS.map((s) => ({
              value: s,
              label: t(CARTEIRA_STATUS_LABEL[s]),
            }))}
            allLabel={t("Todos os status")}
          />
          <FilterSelect
            id="carteira-acao"
            label={t("Próxima ação")}
            value={filtros.proximaAcao}
            onChange={(valor) =>
              onMudarFiltros({ proximaAcao: valor as ProximaAcaoFiltro | "" })
            }
            options={PROXIMA_ACAO_FILTROS.map((p) => ({
              value: p,
              label: t(PROXIMA_ACAO_FILTRO_LABEL[p]),
            }))}
            allLabel={t("Qualquer")}
          />
        </div>
        <FilterChips
          chips={chips}
          onClearAll={limparTudo}
          clearLabel={t("Limpar filtros")}
          removeLabel={(label) => `${t("Remover filtro")} ${label}`}
        />
      </FilterBar>

      <div className="relative flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <div className="flex min-h-11 items-center gap-2">
          <label
            htmlFor="carteira-agrupar"
            className="text-sm font-medium text-foreground"
          >
            {t("Agrupar por rota (cidade/UF)")}
          </label>
          <Switch
            id="carteira-agrupar"
            checked={filtros.agrupar === "rota"}
            onCheckedChange={(marcado) =>
              onMudarFiltros({ agrupar: marcado ? "rota" : "lista" })
            }
          />
        </div>
        <p
          className="text-sm text-muted-foreground"
          aria-live="polite"
          data-testid="carteira-contagem"
        >
          {isLoading || isError ? "" : textoContagem}
        </p>
      </div>

      {isLoading ? (
        <div
          className="relative space-y-3"
          role="region"
          aria-busy="true"
          aria-label={t("Carregando clientes da carteira")}
        >
          <NexusTableSkeleton rows={5} columns={6} className="hidden lg:block" />
          <div className="grid grid-cols-1 gap-3 lg:hidden" aria-hidden>
            {[0, 1, 2].map((i) => (
              <div key={i} className="space-y-3 rounded-lg border bg-card p-4">
                <Skeleton className="h-5 w-2/3" />
                <Skeleton className="h-4 w-1/2" />
                <Skeleton className="h-4 w-full" />
                <Skeleton className="h-10 w-full" />
              </div>
            ))}
          </div>
          <p role="status" className="sr-only">
            {t("Carregando clientes…")}
          </p>
        </div>
      ) : mostrarErro ? (
        <NexusErrorState
          title={t("Não foi possível carregar a carteira")}
          description={t("Verifique sua conexão e tente de novo.")}
          onRetry={onRetry}
        />
      ) : mostrarVazio ? (
        <div className="relative rounded-lg border bg-card" data-testid="carteira-vazio">
          {temFiltros ? (
            <NexusEmptyState
              icon={MagnifyingGlass}
              headline={t("Nenhum cliente encontrado")}
              subcopy={t(
                "Nenhum cliente atende aos filtros aplicados. Ajuste a busca ou limpe os filtros.",
              )}
              primary={{ label: t("Limpar filtros"), onClick: limparTudo }}
            />
          ) : (
            <NexusEmptyState
              icon={UsersThree}
              headline={t("Sua carteira está vazia")}
              subcopy={t(
                "Clientes aparecem aqui quando são cadastrados ou importados. Cadastre um cliente para começar.",
              )}
              primary={{ label: t("Ir para Clientes"), href: "/app/contacts" }}
            />
          )}
        </div>
      ) : mostrarLista ? (
        <>
          {atualizando ? (
            <div className="relative space-y-1" role="status" aria-live="polite">
              <div className="h-0.5 w-full overflow-hidden rounded-md bg-muted" aria-hidden>
                <div className="h-full w-1/3 animate-pulse rounded-md bg-primary motion-reduce:animate-none" />
              </div>
              <span className="sr-only">{t("Atualizando lista…")}</span>
            </div>
          ) : null}

          <div className={atualizando ? "opacity-60 transition-opacity" : undefined}>
            <ConteudoDaCarteira
              grupos={grupos}
              contatosOrdenados={contatosOrdenados}
              agrupar={filtros.agrupar}
              locale={locale}
              t={t}
            />
          </div>

          {hasNextPage ? (
            <div className="flex flex-col items-center gap-2">
              {isPaused ? (
                <AvisoSemConexao />
              ) : (
                <Button
                  type="button"
                  variant="outline"
                  className="min-h-11 w-full sm:w-auto"
                  onClick={onCarregarMais}
                  disabled={isFetchingNextPage}
                  aria-busy={isFetchingNextPage}
                >
                  {isFetchingNextPage ? t("Carregando…") : t("Carregar mais")}
                </Button>
              )}
            </div>
          ) : null}
        </>
      ) : null}

      {/* FOLGA DO DOCK — o `main` é o scroller e o dock fixo mobile (57 px +
          safe-area) cobria o "Carregar mais" e o "Abrir ficha" do último card no
          scroll máximo em 390x844. Este espaçador entra no fluxo de rolagem
          depois do botão; `6rem` (96 px) comporta o dock e o inset do iPhone,
          e `lg:hidden` acompanha o breakpoint do `MobileDock`. */}
      <div
        aria-hidden
        data-testid="carteira-folga-dock"
        className="h-24 lg:hidden"
        style={{ height: "calc(6rem + env(safe-area-inset-bottom))" }}
      />
    </div>
  );
}
