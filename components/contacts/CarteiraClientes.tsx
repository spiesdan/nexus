"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { Locale } from "date-fns";

import { AbasDeClientes } from "@/components/contacts/AbasDeClientes";
import {
  BadgeStatusDaCarteira,
  ProximaAcaoDaCarteira,
  UltimaTentativaDaCarteira,
  type Traduzir,
} from "@/components/contacts/CarteiraCampos";
import { CarteiraProximaAcaoDialog } from "@/components/contacts/CarteiraProximaAcaoDialog";
import { CarteiraStatusDialog } from "@/components/contacts/CarteiraStatusDialog";
import { CarteiraTentativaDialog, type EnvioDeTentativa } from "@/components/contacts/CarteiraTentativaDialog";
import { CarteiraWhatsAppButton } from "@/components/contacts/CarteiraWhatsAppButton";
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
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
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
  CARTEIRA_STATUS_LABEL,
  PROXIMA_ACAO_FILTROS,
  PROXIMA_ACAO_FILTRO_LABEL,
  SEM_CIDADE_UF,
  SEM_CIDADE_UF_VALOR,
  agruparContatosDaCarteira,
  cnpjValidoDoContato,
  cidadeDoContato,
  fantasiaDiferente,
  nomeDaCarteira,
  ordenarContatosDaCarteira,
  proximaAcaoDoContato,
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
  ACOES_DA_CARTEIRA_NEUTRAS,
  LIMITE_DO_LOTE_CARTEIRA,
  limitarSelecao,
  textoDoResultado,
  type AcoesDaCarteira,
} from "@/lib/contacts/carteira-acoes";
import {
  CalendarDots,
  IdentificationCard,
  MagnifyingGlass,
  Note,
  UsersThree,
} from "@/lib/ui/icons";
import { cn } from "@/lib/utils";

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
  /** Escritas da F2b (status, tentativa, próxima ação). Sem elas, a tela confirma sem tocar em rede. */
  acoes?: AcoesDaCarteira;
}

/** Handlers das ações por linha/card (single) e da seleção (lote). */
interface AcoesDaLinha {
  selecionados: ReadonlySet<string>;
  alternarSelecao: (id: string) => void;
  abrirStatus: (contato: ContatoDaCarteira, nome: string) => void;
  abrirTentativa: (contato: ContatoDaCarteira, nome: string) => void;
  abrirProxima: (contato: ContatoDaCarteira, nome: string) => void;
  abrirWhatsApp: (contato: ContatoDaCarteira, nome: string) => void;
}

function contagemDeStatus(n: number, singular: string, plural: string): string {
  return `${n} ${n === 1 ? singular : plural}`;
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
    <Button variant="ghost" size="icon" className="h-10 w-10" asChild>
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

function BotaoIconeAcao({
  rotulo,
  motivo,
  desabilitado,
  aoClicar,
  children,
}: {
  rotulo: string;
  motivo?: string;
  desabilitado?: boolean;
  aoClicar: () => void;
  children: ReactNode;
}) {
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      className="h-10 w-10"
      aria-label={desabilitado ? `${rotulo} — indisponível: ${motivo ?? "sem permissão"}` : rotulo}
      title={motivo ?? rotulo}
      disabled={desabilitado}
      onClick={aoClicar}
    >
      {children}
    </Button>
  );
}

function CaixaSelecao({
  nome,
  marcado,
  aoAlternar,
  className,
}: {
  nome: string;
  marcado: boolean;
  aoAlternar: () => void;
  className?: string;
}) {
  return (
    <label
      className={cn(
        "inline-flex h-11 w-11 shrink-0 cursor-pointer items-center justify-center",
        className,
      )}
    >
      <input
        type="checkbox"
        className="h-4 w-4 cursor-pointer"
        checked={marcado}
        onChange={aoAlternar}
        aria-label={`Selecionar ${nome}`}
      />
    </label>
  );
}

const MOTIVO_ANONIMIZADO = "Contato anonimizado (LGPD)";

/**
 * Tabela desktop. `compacta` esconde Cidade/UF, Telefone e Próxima ação como
 * colunas e as leva para dentro de Cliente/Última tentativa (1024–1279px).
 * F2b: caixa de seleção, status com "Alterar" e ações da linha (WhatsApp,
 * tentativa, próxima ação, abrir ficha).
 */
function TabelaDeContatos({
  contatos,
  titulo,
  compacta,
  locale,
  t,
  h,
}: {
  contatos: ContatoDaCarteira[];
  titulo: string;
  compacta: boolean;
  locale: Locale;
  t: Traduzir;
  h: AcoesDaLinha;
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
              <col className="w-[6%]" />
              <col className="w-[31%]" />
              <col className="w-[15%]" />
              <col className="w-[25%]" />
              <col className="w-[23%]" />
            </>
          ) : (
            <>
              <col className="w-[6%]" />
              <col className="w-[20%]" />
              <col className="w-[9%]" />
              <col className="w-[10%]" />
              <col className="w-[12%]" />
              <col className="w-[14%]" />
              <col className="w-[12%]" />
              <col className="w-[17%]" />
            </>
          )}
        </colgroup>
        <TableHeader>
          <TableRow>
            <TableHead className="px-1">
              <span className="sr-only">{t("Seleção")}</span>
            </TableHead>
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
            const selecionado = h.selecionados.has(contato.id);
            const anonimizado = Boolean(contato.is_anonymized);
            return (
              <TableRow
                key={contato.id}
                data-state={selecionado ? "selected" : undefined}
                className={selecionado ? "bg-accent-soft/40" : undefined}
              >
                <TableCell className="px-1 py-3 align-top">
                  <CaixaSelecao
                    nome={nome}
                    marcado={selecionado}
                    aoAlternar={() => h.alternarSelecao(contato.id)}
                  />
                </TableCell>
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
                      <span className="block truncate" title={telefone || undefined}>
                        {telefone || t("Sem telefone")}
                      </span>
                    </TableCell>
                  </>
                ) : null}
                <TableCell className="py-3 align-top">
                  <BadgeStatusDaCarteira status={status} t={t} />
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="mt-1 h-8 px-1 text-xs text-accent-ink underline underline-offset-2"
                    aria-label={`${t("Alterar status de")} ${nome}`}
                    title={anonimizado ? `${MOTIVO_ANONIMIZADO}: status não pode ser alterado` : undefined}
                    disabled={anonimizado || false}
                    onClick={() => h.abrirStatus(contato, nome)}
                  >
                    {t("Alterar")}
                  </Button>
                </TableCell>
                <TableCell className="py-3 align-top">
                  <UltimaTentativaDaCarteira contato={contato} locale={locale} t={t} />
                  {compacta ? (
                    <div className="mt-2 min-w-0">
                      <p className="text-[10px] font-medium tracking-[0.12em] text-muted-foreground uppercase">
                        {t("Próxima ação")}
                      </p>
                      <ProximaAcaoDaCarteira contato={contato} locale={locale} t={t} />
                    </div>
                  ) : null}
                </TableCell>
                {!compacta ? (
                  <TableCell className="py-3 align-top">
                    <ProximaAcaoDaCarteira contato={contato} locale={locale} t={t} />
                  </TableCell>
                ) : null}
                <TableCell className="py-3 text-right align-top">
                  <div className="flex items-center justify-end gap-0.5">
                    <CarteiraWhatsAppButton
                      contato={contato}
                      nome={nome}
                      aoClicar={() => h.abrirWhatsApp(contato, nome)}
                    />
                    <BotaoIconeAcao
                      rotulo={`${t("Registrar tentativa para")} ${nome}`}
                      motivo={anonimizado ? MOTIVO_ANONIMIZADO : undefined}
                      desabilitado={anonimizado}
                      aoClicar={() => h.abrirTentativa(contato, nome)}
                    >
                      <Note size={18} aria-hidden />
                    </BotaoIconeAcao>
                    <BotaoIconeAcao
                      rotulo={`${t("Editar próxima ação de")} ${nome}`}
                      motivo={anonimizado ? MOTIVO_ANONIMIZADO : undefined}
                      desabilitado={anonimizado}
                      aoClicar={() => h.abrirProxima(contato, nome)}
                    >
                      <CalendarDots size={18} aria-hidden />
                    </BotaoIconeAcao>
                    <AbrirFichaIcone contato={contato} nome={nome} t={t} />
                  </div>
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
  h,
}: {
  contatos: ContatoDaCarteira[];
  locale: Locale;
  t: Traduzir;
  h: AcoesDaLinha;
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
        const selecionado = h.selecionados.has(contato.id);
        const anonimizado = Boolean(contato.is_anonymized);
        return (
          <li key={contato.id} className="min-w-0">
            <article
              data-state={selecionado ? "selected" : undefined}
              className={cn(
                "relative flex h-full min-w-0 flex-col gap-3 rounded-lg border bg-card p-3",
                selecionado && "border-accent bg-accent-soft/30",
              )}
            >
              <div className="flex flex-wrap items-start justify-between gap-x-2 gap-y-1">
                <div className="-ml-2 flex min-w-0 flex-1 items-start">
                  <CaixaSelecao
                    nome={nome}
                    marcado={selecionado}
                    aoAlternar={() => h.alternarSelecao(contato.id)}
                  />
                  <div className="min-w-0 flex-1">
                    <DadosDoCliente contato={contato} nome={nome} t={t} />
                  </div>
                </div>
                <BadgeStatusDaCarteira status={status} t={t} />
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
                    <UltimaTentativaDaCarteira contato={contato} locale={locale} t={t} />
                  </dd>
                </div>
                <div className="min-w-0">
                  <dt className="text-[10px] font-medium tracking-[0.12em] text-muted-foreground uppercase">
                    {t("Próxima ação")}
                  </dt>
                  <dd className="mt-0.5">
                    <ProximaAcaoDaCarteira contato={contato} locale={locale} t={t} />
                  </dd>
                </div>
              </dl>
              <div className="mt-auto grid grid-cols-2 gap-2 border-t pt-2">
                <CarteiraWhatsAppButton
                  contato={contato}
                  nome={nome}
                  variante="botao"
                  aoClicar={() => h.abrirWhatsApp(contato, nome)}
                />
                <Button
                  type="button"
                  variant="outline"
                  className="min-h-11 w-full"
                  disabled={anonimizado}
                  aria-label={`${t("Registrar tentativa para")} ${nome}`}
                  title={anonimizado ? MOTIVO_ANONIMIZADO : undefined}
                  onClick={() => h.abrirTentativa(contato, nome)}
                >
                  <Note size={16} aria-hidden />
                  <span>{t("Tentativa")}</span>
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  className="min-h-11 w-full"
                  disabled={anonimizado}
                  aria-label={`${t("Editar próxima ação de")} ${nome}`}
                  title={anonimizado ? MOTIVO_ANONIMIZADO : undefined}
                  onClick={() => h.abrirProxima(contato, nome)}
                >
                  <CalendarDots size={16} aria-hidden />
                  <span>{t("Próxima ação")}</span>
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  className="min-h-11 w-full"
                  disabled={anonimizado}
                  aria-label={`${t("Alterar status de")} ${nome}`}
                  title={anonimizado ? MOTIVO_ANONIMIZADO : undefined}
                  onClick={() => h.abrirStatus(contato, nome)}
                >
                  <span>{t("Alterar status")}</span>
                </Button>
                <Button asChild variant="outline" className="col-span-2 min-h-11 w-full">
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
  h,
}: {
  contatos: ContatoDaCarteira[];
  titulo: string;
  locale: Locale;
  t: Traduzir;
  h: AcoesDaLinha;
}) {
  return (
    <>
      <TabelaDeContatos
        contatos={contatos}
        titulo={titulo}
        compacta={false}
        locale={locale}
        t={t}
        h={h}
      />
      <TabelaDeContatos
        contatos={contatos}
        titulo={titulo}
        compacta
        locale={locale}
        t={t}
        h={h}
      />
      <CartoesDeContatos contatos={contatos} locale={locale} t={t} h={h} />
    </>
  );
}

function ConteudoDaCarteira({
  grupos,
  contatosOrdenados,
  agrupar,
  locale,
  t,
  h,
}: {
  grupos: GrupoDaCarteira[];
  contatosOrdenados: ContatoDaCarteira[];
  agrupar: EstadoFiltrosCarteira["agrupar"];
  locale: Locale;
  t: Traduzir;
  h: AcoesDaLinha;
}) {
  if (agrupar === "lista") {
    return (
      <div className="relative space-y-3" data-testid="carteira-lista-unica">
        <ListaDaCarteira
          contatos={contatosOrdenados}
          titulo={t("Clientes da carteira")}
          locale={locale}
          t={t}
          h={h}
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
              h={h}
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
  acoes = ACOES_DA_CARTEIRA_NEUTRAS,
}: CarteiraClientesProps) {
  const t = useT();
  const locale = useLocaleDeData();
  const [buscaInput, setBuscaInput] = useState(filtros.busca);
  const onMudarRef = useRef(onMudarFiltros);

  useEffect(() => {
    onMudarRef.current = onMudarFiltros;
  });

  // ─── F2b: seleção, diálogos e resultado das escritas ─────────────────────
  const chaveDosFiltros = JSON.stringify(filtros);
  const [selecao, setSelecao] = useState<{ chave: string; ids: string[] }>({
    chave: chaveDosFiltros,
    ids: [],
  });
  const idsSelecionados = useMemo(
    () => (selecao.chave === chaveDosFiltros ? selecao.ids : []),
    [selecao, chaveDosFiltros],
  );
  const selecionados = useMemo(() => new Set(idsSelecionados), [idsSelecionados]);
  const [avisoSelecao, setAvisoSelecao] = useState<string | null>(null);
  const [statusDialogo, setStatusDialogo] = useState<{
    ids: string[];
    rotuloAlvo: string;
    statusAtual?: CarteiraStatus | null;
    inicial?: CarteiraStatus | null;
  } | null>(null);
  const [tentativaDialogo, setTentativaDialogo] = useState<{
    ids: string[];
    rotuloAlvo: string;
    statusAtual?: CarteiraStatus | null;
    proximaAtual?: { em: string | null; nota: string | null } | null;
  } | null>(null);
  const [proximaDialogo, setProximaDialogo] = useState<{
    contato: ContatoDaCarteira;
    nome: string;
  } | null>(null);
  const [whatsDialogo, setWhatsDialogo] = useState<{
    contato: ContatoDaCarteira;
    nome: string;
  } | null>(null);
  const [executando, setExecutando] = useState(false);
  const [erroAcao, setErroAcao] = useState<string | null>(null);
  const [mensagem, setMensagem] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);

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
    filtros.cidade === SEM_CIDADE_UF_VALOR ? t(SEM_CIDADE_UF) : filtros.cidade;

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

  // ─── Seleção (lote de até 50) ─────────────────────────────────────────────
  function limparSelecao() {
    setSelecao({ chave: chaveDosFiltros, ids: [] });
    setAvisoSelecao(null);
  }

  function alternarSelecao(id: string) {
    setAvisoSelecao(null);
    if (idsSelecionados.includes(id)) {
      setSelecao({ chave: chaveDosFiltros, ids: idsSelecionados.filter((x) => x !== id) });
      return;
    }
    const r = limitarSelecao(idsSelecionados, [id]);
    if (r.cortados > 0) {
      setAvisoSelecao(
        `${t("O lote aceita até")} ${LIMITE_DO_LOTE_CARTEIRA} ${t("clientes. Desmarque alguém para incluir outro.")}`,
      );
    }
    setSelecao({ chave: chaveDosFiltros, ids: r.ids });
  }

  const todosSelecionados =
    contatos.length > 0 && contatos.every((c) => selecionados.has(c.id));

  function alternarTodosExibidos() {
    setAvisoSelecao(null);
    if (todosSelecionados) {
      limparSelecao();
      return;
    }
    const r = limitarSelecao([], contatos.map((c) => c.id));
    if (r.cortados > 0) {
      setAvisoSelecao(
        `${t("O lote aceita até")} ${LIMITE_DO_LOTE_CARTEIRA} ${t("clientes — os primeiros foram selecionados.")}`,
      );
    }
    setSelecao({ chave: chaveDosFiltros, ids: r.ids });
  }

  // ─── Abertura dos diálogos ────────────────────────────────────────────────
  function abrirStatus(contato: ContatoDaCarteira, nome: string) {
    if (contato.is_anonymized) return;
    setErroAcao(null);
    setStatusDialogo({
      ids: [contato.id],
      rotuloAlvo: nome,
      statusAtual: statusDaCarteira(contato),
    });
  }

  function abrirStatusLote() {
    if (idsSelecionados.length === 0) return;
    setErroAcao(null);
    setStatusDialogo({
      ids: [...idsSelecionados],
      rotuloAlvo: `${idsSelecionados.length} ${t("clientes")}`,
    });
  }

  function abrirTentativa(contato: ContatoDaCarteira, nome: string) {
    if (contato.is_anonymized) return;
    setErroAcao(null);
    setTentativaDialogo({
      ids: [contato.id],
      rotuloAlvo: nome,
      statusAtual: statusDaCarteira(contato),
      proximaAtual: proximaAcaoDoContato(contato),
    });
  }

  function abrirTentativaLote() {
    if (idsSelecionados.length === 0) return;
    setErroAcao(null);
    setTentativaDialogo({
      ids: [...idsSelecionados],
      rotuloAlvo: `${idsSelecionados.length} ${t("clientes")}`,
    });
  }

  function abrirProxima(contato: ContatoDaCarteira, nome: string) {
    if (contato.is_anonymized) return;
    setErroAcao(null);
    setProximaDialogo({ contato, nome });
  }

  function abrirWhatsApp(contato: ContatoDaCarteira, nome: string) {
    // O link já abriu a nova aba; aqui só perguntamos, nunca gravamos.
    setErroAcao(null);
    setWhatsDialogo({ contato, nome });
  }

  // ─── Confirmações (o diálogo é a confirmação manual) ─────────────────────
  async function confirmarStatus(status: CarteiraStatus) {
    if (!statusDialogo || executando) return;
    const { ids, rotuloAlvo } = statusDialogo;
    setExecutando(true);
    setErroAcao(null);
    const r = await acoes.alterarStatus(ids, status);
    setExecutando(false);
    if (!r.ok) {
      setErroAcao(r.erro ?? t("Não foi possível alterar o status. Tente novamente."));
      return;
    }
    const rotulo = t(CARTEIRA_STATUS_LABEL[status]);
    setMensagem(
      `${t("Status atualizado para")} ${rotulo}: ${ids.length === 1 ? rotuloAlvo : `${ids.length} ${t("clientes")}`} — ${textoDoResultado(ids.length, r)}.`,
    );
    if (ids.length > 1) limparSelecao();
    setStatusDialogo(null);
  }

  async function confirmarTentativa(envio: EnvioDeTentativa) {
    if (!tentativaDialogo || executando) return;
    const { ids, statusAtual } = tentativaDialogo;
    setExecutando(true);
    setErroAcao(null);
    const r = await acoes.registrarTentativa(ids, envio.tentativa);
    if (!r.ok) {
      setExecutando(false);
      setErroAcao(r.erro ?? t("Não foi possível registrar a tentativa. Tente novamente."));
      return;
    }
    // A tentativa já foi gravada: falha numa ação secundária NÃO pode manter o
    // diálogo aberto (um segundo toque duplicaria a tentativa). Fechamos e
    // avisamos em texto o que ficou pendente.
    const pendentes: string[] = [];
    if (envio.status && envio.status !== statusAtual) {
      const rs = await acoes.alterarStatus(ids, envio.status);
      if (!rs.ok) {
        pendentes.push(
          `${t("o status não foi alterado")} (${rs.erro ?? t("tente de novo pelo botão Alterar")})`,
        );
      }
    }
    if (envio.proxima?.alterar) {
      const rp = await acoes.atualizarProximaAcao(ids, {
        em: envio.proxima.em,
        nota: envio.proxima.nota,
      });
      if (!rp.ok) {
        pendentes.push(
          `${t("a próxima ação não foi salva")} (${rp.erro ?? t("tente de novo pelo botão Próxima ação")})`,
        );
      }
    }
    setExecutando(false);
    setTentativaDialogo(null);
    const partes = [`${t("Tentativa registrada")}: ${textoDoResultado(ids.length, r)}`];
    if (envio.status && envio.status !== statusAtual && pendentes.length === 0) {
      partes.push(`${t("status agora é")} ${t(CARTEIRA_STATUS_LABEL[envio.status])}`);
    }
    if (envio.proxima?.alterar && pendentes.length === 0) {
      partes.push(envio.proxima.em ? t("próxima ação atualizada") : t("próxima ação removida"));
    }
    if (pendentes.length > 0) {
      setAviso(`${t("Tentativa registrada, mas")}: ${pendentes.join("; ")}.`);
    } else {
      setMensagem(`${partes.join(" — ")}.`);
    }
    if (ids.length > 1) limparSelecao();
  }

  async function confirmarProxima(contato: ContatoDaCarteira, nome: string, dados: { em: string | null; nota: string | null }) {
    if (executando) return;
    setExecutando(true);
    setErroAcao(null);
    const r = await acoes.atualizarProximaAcao([contato.id], dados);
    setExecutando(false);
    if (!r.ok) {
      setErroAcao(r.erro ?? t("Não foi possível salvar a próxima ação. Tente novamente."));
      return;
    }
    setMensagem(
      dados.em
        ? `${t("Próxima ação de")} ${nome} ${t("atualizada")}.`
        : `${t("Próxima ação de")} ${nome} ${t("removida")}.`,
    );
    setProximaDialogo(null);
  }

  async function confirmarWhatsappContatado() {
    if (!whatsDialogo || executando) return;
    const { contato, nome } = whatsDialogo;
    setExecutando(true);
    setErroAcao(null);
    const r = await acoes.alterarStatus([contato.id], "contatado");
    setExecutando(false);
    if (!r.ok) {
      setErroAcao(r.erro ?? t("Não foi possível marcar como contatado. Tente novamente."));
      return;
    }
    setMensagem(`${nome} ${t("marcado como")} ${t("Contatado")}.`);
    setWhatsDialogo(null);
  }

  const temFiltros = chips.length > 0;
  const atualizando = isFetching && !isLoading && !isFetchingNextPage;
  const mostrarVazio = !isLoading && !isError && contatos.length === 0;
  const mostrarErro = !isLoading && isError && contatos.length === 0;
  const mostrarLista = !isLoading && !mostrarErro && contatos.length > 0;

  const h: AcoesDaLinha = {
    selecionados,
    alternarSelecao,
    abrirStatus,
    abrirTentativa,
    abrirProxima,
    abrirWhatsApp,
  };

  const jaContatadoAoAbrirWhats =
    whatsDialogo !== null && statusDaCarteira(whatsDialogo.contato) === "contatado";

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
            onChange={(valor) => onMudarFiltros({ status: valor as CarteiraStatus | "" })}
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
          <label htmlFor="carteira-agrupar" className="text-sm font-medium text-foreground">
            {t("Agrupar por rota (cidade/UF)")}
          </label>
          <Switch
            id="carteira-agrupar"
            checked={filtros.agrupar === "rota"}
            onCheckedChange={(marcado) => onMudarFiltros({ agrupar: marcado ? "rota" : "lista" })}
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

      {mostrarLista ? (
        <div
          className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border bg-card px-3 py-2"
          data-testid="carteira-selecao-barra"
        >
          <label className="flex min-h-11 cursor-pointer items-center gap-2 text-sm">
            <input
              type="checkbox"
              className="h-4 w-4 cursor-pointer"
              checked={todosSelecionados}
              onChange={alternarTodosExibidos}
              aria-label={t("Selecionar todos os clientes exibidos")}
            />
            <span>
              {todosSelecionados
                ? t("Desmarcar exibidos")
                : `${t("Selecionar exibidos")} (${Math.min(contatos.length, LIMITE_DO_LOTE_CARTEIRA)})`}
            </span>
          </label>
          {idsSelecionados.length > 0 ? (
            <>
              <span
                className="text-sm font-medium text-foreground"
                data-testid="carteira-selecionados"
                aria-live="polite"
              >
                {idsSelecionados.length}{" "}
                {idsSelecionados.length === 1 ? t("selecionado") : t("selecionados")}
              </span>
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="min-h-11"
                  onClick={abrirStatusLote}
                >
                  {t("Alterar status")}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="min-h-11"
                  onClick={abrirTentativaLote}
                >
                  {t("Registrar tentativa")}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="min-h-11"
                  onClick={limparSelecao}
                >
                  {t("Limpar seleção")}
                </Button>
              </div>
            </>
          ) : (
            <span className="text-xs text-muted-foreground">
              {t("Marque clientes para agir em lote (até")} {LIMITE_DO_LOTE_CARTEIRA})
            </span>
          )}
          {avisoSelecao ? (
            <p role="status" className="w-full text-xs text-warning-fg">
              {avisoSelecao}
            </p>
          ) : null}
        </div>
      ) : null}

      {mensagem ? (
        <p
          role="status"
          data-testid="carteira-feedback"
          className="rounded-lg border border-success/40 bg-success-bg px-3 py-2 text-sm text-success-fg"
        >
          {mensagem}
        </p>
      ) : null}
      {aviso ? (
        <p
          role="alert"
          data-testid="carteira-aviso"
          className="rounded-lg border border-warning/40 bg-warning-bg px-3 py-2 text-sm text-warning-fg"
        >
          {aviso}
        </p>
      ) : null}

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
              h={h}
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

      {statusDialogo ? (
        <CarteiraStatusDialog
          ids={statusDialogo.ids}
          rotuloAlvo={statusDialogo.rotuloAlvo}
          statusAtual={statusDialogo.statusAtual ?? null}
          inicial={statusDialogo.inicial ?? statusDialogo.statusAtual ?? null}
          pendente={executando}
          erro={erroAcao}
          onCancelar={() => {
            if (executando) return;
            setStatusDialogo(null);
            setErroAcao(null);
          }}
          onConfirmar={(status) => void confirmarStatus(status)}
        />
      ) : null}

      {tentativaDialogo ? (
        <CarteiraTentativaDialog
          ids={tentativaDialogo.ids}
          rotuloAlvo={tentativaDialogo.rotuloAlvo}
          statusAtual={tentativaDialogo.statusAtual ?? null}
          proximaAtual={tentativaDialogo.proximaAtual ?? null}
          pendente={executando}
          erro={erroAcao}
          onCancelar={() => {
            if (executando) return;
            setTentativaDialogo(null);
            setErroAcao(null);
          }}
          onConfirmar={(envio) => void confirmarTentativa(envio)}
        />
      ) : null}

      {proximaDialogo ? (
        <CarteiraProximaAcaoDialog
          contato={proximaDialogo.contato}
          nome={proximaDialogo.nome}
          pendente={executando}
          erro={erroAcao}
          onCancelar={() => {
            if (executando) return;
            setProximaDialogo(null);
            setErroAcao(null);
          }}
          onConfirmar={(dados) => {
            void confirmarProxima(proximaDialogo.contato, proximaDialogo.nome, dados);
          }}
        />
      ) : null}

      <Dialog
        open={whatsDialogo !== null}
        onOpenChange={(o) => {
          if (!o && !executando) {
            setWhatsDialogo(null);
            setErroAcao(null);
          }
        }}
      >
        <DialogContent data-testid="carteira-whatsapp-dialog">
          <DialogHeader>
            <DialogTitle>{t("Abrimos o WhatsApp em nova aba")}</DialogTitle>
            <DialogDescription>
              {jaContatadoAoAbrirWhats
                ? t("Este cliente já está marcado como contatado na carteira.")
                : t(
                    "Abrir o WhatsApp não altera o status. Quer marcar este cliente como contatado agora?",
                  )}
            </DialogDescription>
          </DialogHeader>
          {erroAcao ? (
            <p role="alert" className="text-sm text-error-fg">
              {erroAcao}
            </p>
          ) : null}
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                setWhatsDialogo(null);
                setErroAcao(null);
              }}
              disabled={executando}
            >
              {jaContatadoAoAbrirWhats ? t("Fechar") : t("Agora não")}
            </Button>
            {jaContatadoAoAbrirWhats ? null : (
              <Button
                type="button"
                onClick={() => void confirmarWhatsappContatado()}
                disabled={executando}
                aria-busy={executando}
              >
                {executando ? t("Salvando…") : t("Marcar como contatado")}
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
