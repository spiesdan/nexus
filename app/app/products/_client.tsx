"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  CircleOff,
  Image as ImageIcon,
  MoreHorizontal,
  Package,
  Search,
  Star,
  Tag,
} from "lucide-react";

import { nexusToast as toast } from "@/components/nexus-ui/feedback/nexus-toast";
import { showApiError } from "@/components/feedback/ApiErrorToast";
import { FilterActions, FilterBar, FilterPrimary, FilterSearch, FilterSelect } from "@/components/filters/FilterBar";
import { NexusPageHeader } from "@/components/nexus-ui/layout/NexusPageHeader";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { EmptyState } from "@/components/ui/empty-state";
import { Input } from "@/components/ui/input";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { StatusPill } from "@/components/ui/status-pill";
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
import { useDebouncedCallback } from "@/hooks/useDebouncedCallback";
import { ApiError } from "@/lib/api/types";
import { apiClient } from "@/lib/api/client";
import type { CandidatoDeNcm } from "@/lib/catalogo/sugerir-ncm";
import { janelaDePaginas, totalDePaginas, urlDoCatalogo } from "@/lib/catalogo/paginacao";
import { eanValido, normalizarEan } from "@/lib/catalogo/ean";
import { comoMoeda } from "@/lib/format/moeda";
import type { Categoria, TabelaDePreco } from "@/lib/schemas/precos";
import {
  numeroDecimal,
  numeroParaTexto,
  pctParaNumero,
  precoDeVitrine,
  precoParaCentavos,
  type OrigemDoNcm,
  type Produto,
} from "@/lib/schemas/produtos";
import {
  CATIVSN_NA_TELA,
  conflitoCativsn90,
  MENSAGEM_CATIVSN_90,
  type ProntidaoRtc,
} from "@/app/app/notas/_components/rtc-referencia";

import {
  camposComErro,
  FichaDoProduto,
  RASCUNHO_VAZIO,
  listaDeTexto,
  textoDeLista,
  type CampoDoProduto,
  type ErrosDoProduto,
  type PadraoRtcEmpresa,
  type Rascunho,
  type StatusRtcProduto,
} from "./_ficha";
import { FotosDoProduto, type Foto } from "./_fotos";

const FOTOS_NENHUMA: Foto[] = [];
const VAZIO: Rascunho = RASCUNHO_VAZIO;

interface Textos {
  titulo: string;
  subtitulo: string;
  vazio: string;
  vazioDica: string;
}

interface ResumoDaImportacao {
  total_linhas: number;
  criados: number;
  atualizados: number;
  erros: Array<{ linha: number; motivo: string }>;
  colunas_ignoradas: string[];
}

/** O mapa do que a API devolve em `details` para o campo da ficha. */
const CAMPO_DO_ERRO_SERVIDOR: Record<string, CampoDoProduto> = {
  nome: "nome",
  ean: "ean",
  categoria: "categoria",
  unidade: "unidade",
  marca: "marca",
  preco_cents: "preco",
  custo_cents: "custo",
  quantidade: "quantidade",
  multiplo: "multiplo",
  preco_promocional_cents: "precoPromocional",
  promocao_ate: "promocaoAte",
  ncm: "ncm",
  ipi_pct: "ipi",
  comissao_pct: "comissao",
  observacoes: "observacoes",
  moeda: "moeda",
  peso_bruto_kg: "pesoBruto",
  largura_cm: "largura",
  altura_cm: "altura",
  comprimento_cm: "comprimento",
  caixa_peso_bruto_kg: "caixaPeso",
  caixa_largura_cm: "caixaLargura",
  caixa_altura_cm: "caixaAltura",
  caixa_comprimento_cm: "caixaComprimento",
  cst_ibscbs: "rtcCst",
  cclass_trib: "rtcCclassTrib",
  cativsn: "rtcCativsn",
  p_red_ibs: "rtcPRedIbs",
  p_red_cbs: "rtcPRedCbs",
};

function eanTemFormatoDeDigitos(texto: string): boolean {
  return /^[\d\s.-]+$/.test(texto.trim());
}

/** Valida e normaliza o EAN no cliente (o servidor repete a mesma régua). */
export function validarEan(
  texto: string,
  t: (s: string) => string,
): { valor: string | null; erro?: string } {
  const bruto = texto.trim();
  if (bruto === "") return { valor: null };
  if (!eanTemFormatoDeDigitos(bruto)) {
    return { valor: null, erro: t("Código de barras inválido. Use 8, 12, 13 ou 14 números.") };
  }
  const digitos = normalizarEan(bruto);
  if (![8, 12, 13, 14].includes(digitos.length)) {
    return { valor: null, erro: t("Código de barras inválido. Use 8, 12, 13 ou 14 números.") };
  }
  if (!eanValido(digitos)) {
    return { valor: null, erro: t("Código de barras inválido. Confira os números digitados.") };
  }
  return { valor: digitos };
}

/**
 * Valida o rascunho campo a campo. Devolve `erros` por chave e, só quando não
 * há nenhum, o corpo da API — sem `codigo` (gerado no POST e imutável no PATCH).
 */
export function validarRascunho(
  r: Rascunho,
  t: (s: string) => string,
  origemDoNcm: OrigemDoNcm | null,
  padraoRtc?: PadraoRtcEmpresa | null,
): { erros: ErrosDoProduto; corpo?: Record<string, unknown> } {
  const erros: ErrosDoProduto = {};

  const nome = r.nome.trim();
  if (nome === "") erros.nome = t("Informe o nome do produto.");
  else if (nome.length < 2) erros.nome = t("O nome do produto precisa de ao menos 2 letras.");

  const ean = validarEan(r.ean, t);
  if (ean.erro) erros.ean = ean.erro;

  let preco_cents: number | null = null;
  if (r.preco.trim() === "") {
    erros.preco = t("Informe o preço de venda.");
  } else {
    preco_cents = precoParaCentavos(r.preco);
    if (preco_cents === null) erros.preco = t("Preço inválido. Escreva assim: 5.499,00.");
  }

  const custoVazio = r.custo.trim() === "";
  const custo_cents = custoVazio ? null : precoParaCentavos(r.custo);
  if (!custoVazio && custo_cents === null) {
    erros.custo = t("Custo inválido. Escreva assim: 4.100,00.");
  }

  const unidade = r.unidade.trim();
  if (unidade.length > 10) {
    erros.unidade = t("Use no máximo 10 caracteres.");
  }

  const quantidadeTexto = r.quantidade.trim();
  const quantidade = Number(quantidadeTexto);
  if (!/^\d+$/.test(quantidadeTexto) || !Number.isInteger(quantidade) || quantidade < 0) {
    erros.quantidade = t("Estoque deve ser um número inteiro maior ou igual a zero.");
  }

  const multiploTexto = r.multiplo.trim();
  const multiplo = Number(multiploTexto);
  if (!/^\d+$/.test(multiploTexto) || !Number.isInteger(multiplo) || multiplo < 1) {
    erros.multiplo = t("Use um número inteiro, 1 ou mais.");
  }

  let promo: Record<string, unknown> = { preco_promocional_cents: null, promocao_ate: null };
  if (r.emPromocao) {
    if (r.precoPromocional.trim() === "") {
      erros.precoPromocional = t("Informe o preço promocional.");
    } else {
      const promoCents = precoParaCentavos(r.precoPromocional);
      if (promoCents === null) erros.precoPromocional = t("Preço promocional inválido.");
      else {
        promo = {
          preco_promocional_cents: promoCents,
          promocao_ate: r.promocaoAte.trim() === "" ? null : r.promocaoAte.trim(),
        };
      }
    }
    const validade = r.promocaoAte.trim();
    if (validade !== "" && !/^\d{4}-\d{2}-\d{2}$/.test(validade)) {
      erros.promocaoAte = t("Validade da promoção usa AAAA-MM-DD.");
    }
  }

  const ncm = r.ncm.replace(/\D/g, "");
  if (r.ncm.trim() !== "" && !/^\d{8}$/.test(ncm)) {
    erros.ncm = t("NCM tem 8 dígitos (só números).");
  }

  const ipiTexto = r.ipi.trim();
  let ipi_pct: number | null = null;
  if (ipiTexto !== "") {
    ipi_pct = pctParaNumero(ipiTexto);
    if (ipi_pct === null || ipi_pct < 0 || ipi_pct > 100) {
      erros.ipi = t("IPI inválido: use um número de 0 a 100.");
    }
  }

  const comissaoTexto = r.comissao.trim();
  let comissao_pct: number | null = null;
  if (comissaoTexto !== "") {
    comissao_pct = pctParaNumero(comissaoTexto);
    if (comissao_pct === null || comissao_pct < 0 || comissao_pct > 100) {
      erros.comissao = t("Comissão inválida: use um número de 0 a 100.");
    }
  }

  const rtcCst = r.rtcCst.trim();
  if (rtcCst !== "" && !/^\d{3}$/.test(rtcCst)) {
    erros.rtcCst = t("CST do IBS/CBS tem 3 dígitos.");
  }
  const rtcCclass = r.rtcCclassTrib.trim();
  if (rtcCclass !== "" && !/^\d{6}$/.test(rtcCclass)) {
    erros.rtcCclassTrib = t("cClassTrib do IBS/CBS tem 6 dígitos.");
  }
  if (rtcCst !== "" && rtcCclass !== "" && rtcCclass.slice(0, 3) !== rtcCst) {
    erros.rtcCclassTrib = t(
      "O cClassTrib precisa começar com o CST (ex.: CST 200 e cClassTrib 200035).",
    );
  }
  const rtcCativsn = r.rtcCativsn.trim();
  if (
    rtcCativsn !== "" &&
    !CATIVSN_NA_TELA.includes(rtcCativsn as (typeof CATIVSN_NA_TELA)[number])
  ) {
    erros.rtcCativsn = t("cAtivSN inválido: use 01 a 04 (mercadoria) ou 90 (não tributável).");
  }
  const cclassEfetivo = rtcCclass !== "" ? rtcCclass : (padraoRtc?.cclassTrib ?? "");
  if (
    rtcCativsn === "90" &&
    cclassEfetivo !== "" &&
    conflitoCativsn90(rtcCativsn, cclassEfetivo)
  ) {
    erros.rtcCativsn = t(MENSAGEM_CATIVSN_90);
  }

  const pRed = (campo: "rtcPRedIbs" | "rtcPRedCbs", texto: string, rotulo: string): number | null => {
    const limpo = texto.trim();
    if (limpo === "") return null;
    const n = pctParaNumero(limpo);
    if (n === null || n < 0 || n > 99.99) {
      erros[campo] = t(`${rotulo} deve ficar entre 0 e 99,99%.`);
      return null;
    }
    return n;
  };
  const pRedIbs = pRed("rtcPRedIbs", r.rtcPRedIbs, t("Redução do IBS"));
  const pRedCbs = pRed("rtcPRedCbs", r.rtcPRedCbs, t("Redução da CBS"));

  const pesos: Record<string, number | null> = {};
  const dimensoes: Array<[CampoDoProduto, string, string, string]> = [
    ["pesoBruto", "peso_bruto_kg", r.pesoBruto, t("Peso bruto")],
    ["largura", "largura_cm", r.largura, t("Largura")],
    ["altura", "altura_cm", r.altura, t("Altura")],
    ["comprimento", "comprimento_cm", r.comprimento, t("Comprimento")],
    ["caixaPeso", "caixa_peso_bruto_kg", r.caixaPeso, t("Peso da caixa")],
    ["caixaLargura", "caixa_largura_cm", r.caixaLargura, t("Largura da caixa")],
    ["caixaAltura", "caixa_altura_cm", r.caixaAltura, t("Altura da caixa")],
    ["caixaComprimento", "caixa_comprimento_cm", r.caixaComprimento, t("Comprimento da caixa")],
  ];
  for (const [campo, chave, texto, rotulo] of dimensoes) {
    if (texto.trim() === "") {
      pesos[chave] = null;
      continue;
    }
    const n = numeroDecimal(texto);
    if (n === null || n < 0) {
      erros[campo] = t(`${rotulo} inválido.`);
    } else {
      pesos[chave] = n;
    }
  }

  const cores = listaDeTexto(r.cores);
  const tamanhos = listaDeTexto(r.tamanhos);
  const variacoes = cores.length > 0 || tamanhos.length > 0 ? { cores, tamanhos } : null;

  if (camposComErro(erros).length > 0) {
    return { erros };
  }

  const corpo: Record<string, unknown> = {
    ean: ean.valor,
    nome,
    ...(r.marca.trim() ? { marca: r.marca.trim() } : {}),
    ...(r.categoria.trim() ? { categoria: r.categoria.trim() } : {}),
    moeda: r.moeda || "BRL",
    preco_cents,
    custo_cents,
    controla_estoque: r.controla_estoque,
    quantidade,
    destaque: r.destaque,
    ...promo,
    ...(ncm !== "" ? { ncm, ncm_origem: origemDoNcm } : {}),
    ...(unidade !== "" ? { unidade: unidade.toUpperCase() } : {}),
    ipi_pct,
    comissao_pct,
    multiplo,
    observacoes: r.observacoes.trim() === "" ? null : r.observacoes.trim(),
    ...pesos,
    variacoes,
    cst_ibscbs: rtcCst === "" ? null : rtcCst,
    cclass_trib: rtcCclass === "" ? null : rtcCclass,
    cativsn: rtcCativsn === "" ? null : rtcCativsn,
    p_red_ibs: pRedIbs,
    p_red_cbs: pRedCbs,
  };

  return { erros, corpo };
}

/** Compatibilidade com o contrato antigo: corpo ou `{ erro }` com o primeiro erro. */
export function doRascunho(
  r: Rascunho,
  t: (s: string) => string,
  origemDoNcm: OrigemDoNcm | null,
  padraoRtc?: PadraoRtcEmpresa | null,
): Record<string, unknown> | { erro: string } {
  const resultado = validarRascunho(r, t, origemDoNcm, padraoRtc);
  if (resultado.corpo) return resultado.corpo;
  const primeiro = camposComErro(resultado.erros)[0];
  return { erro: primeiro ? (resultado.erros[primeiro.campo] ?? t("Revise os campos.")) : t("Revise os campos.") };
}

function rascunhoDeProduto(p: Produto): Rascunho {
  const promoAtiva =
    p.preco_promocional_cents != null &&
    (!p.promocao_ate || new Date().toISOString().slice(0, 10) <= p.promocao_ate);
  return {
    ean: p.ean ?? "",
    nome: p.nome,
    marca: p.marca ?? "",
    categoria: p.categoria ?? "",
    moeda: p.moeda || "BRL",
    preco: (p.preco_cents / 100).toLocaleString("pt-BR", { minimumFractionDigits: 2 }),
    custo:
      p.custo_cents == null
        ? ""
        : (p.custo_cents / 100).toLocaleString("pt-BR", { minimumFractionDigits: 2 }),
    quantidade: String(p.quantidade),
    controla_estoque: p.controla_estoque,
    ncm: p.ncm ?? "",
    unidade: p.unidade ?? "",
    multiplo: String(p.multiplo ?? 1),
    ipi: numeroParaTexto(p.ipi_pct),
    comissao: numeroParaTexto(p.comissao_pct),
    observacoes: p.observacoes ?? "",
    pesoBruto: numeroParaTexto(p.peso_bruto_kg),
    largura: numeroParaTexto(p.largura_cm),
    altura: numeroParaTexto(p.altura_cm),
    comprimento: numeroParaTexto(p.comprimento_cm),
    caixaPeso: numeroParaTexto(p.caixa_peso_bruto_kg),
    caixaLargura: numeroParaTexto(p.caixa_largura_cm),
    caixaAltura: numeroParaTexto(p.caixa_altura_cm),
    caixaComprimento: numeroParaTexto(p.caixa_comprimento_cm),
    cores: textoDeLista(p.variacoes?.cores),
    tamanhos: textoDeLista(p.variacoes?.tamanhos),
    destaque: p.destaque,
    emPromocao: promoAtiva,
    precoPromocional:
      p.preco_promocional_cents == null
        ? ""
        : (p.preco_promocional_cents / 100).toLocaleString("pt-BR", { minimumFractionDigits: 2 }),
    promocaoAte: p.promocao_ate ?? "",
    rtcCst: p.cst_ibscbs ?? "",
    rtcCclassTrib: p.cclass_trib ?? "",
    rtcCativsn: p.cativsn ?? "",
    rtcPRedIbs: numeroParaTexto(p.p_red_ibs ?? null),
    rtcPRedCbs: numeroParaTexto(p.p_red_cbs ?? null),
  };
}

function rascunhosIguais(a: Rascunho, b: Rascunho): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

async function buscarSugestaoDeNcm(nome: string): Promise<CandidatoDeNcm | null> {
  try {
    const corpo = await apiClient.get<{ data: { sugestao: CandidatoDeNcm | null } | null }>(
      `/api/v1/products/ncm-sugestao?nome=${encodeURIComponent(nome)}`,
    );
    return corpo?.data?.sugestao ?? null;
  } catch {
    return null;
  }
}

function extrairBrutos(detalhes: unknown): Record<string, string> {
  const saida: Record<string, string> = {};
  if (!detalhes || typeof detalhes !== "object") return saida;
  const raiz = detalhes as Record<string, unknown>;
  const campoErros =
    raiz.fieldErrors && typeof raiz.fieldErrors === "object"
      ? (raiz.fieldErrors as Record<string, unknown>)
      : raiz;
  for (const [chave, valor] of Object.entries(campoErros)) {
    if (Array.isArray(valor) && valor.length > 0) saida[chave] = String(valor[0]);
    else if (typeof valor === "string" && valor.trim() !== "") saida[chave] = valor;
  }
  return saida;
}

/** Traduz 409/422 da API em erro de campo; o resto vira aviso persistente. */
function errosDeApi(
  erro: unknown,
  t: (s: string) => string,
): { campos: ErrosDoProduto; geral: string | null } {
  const campos: ErrosDoProduto = {};
  if (!(erro instanceof ApiError)) {
    return { campos, geral: t("Não foi possível salvar o produto. Tente de novo.") };
  }
  const brutos = extrairBrutos(erro.details);
  for (const [chave, mensagem] of Object.entries(brutos)) {
    if (chave === "ean") {
      const duplicado =
        erro.status === 409 ||
        /existe|já existe|ja existe/i.test(`${mensagem} ${erro.message ?? ""}`);
      campos.ean = duplicado
        ? t("Já existe um produto com este código de barras.")
        : t("Código de barras inválido. Confira os números digitados.");
      continue;
    }
    const campo = CAMPO_DO_ERRO_SERVIDOR[chave];
    if (campo) {
      campos[campo] = mensagem;
    }
  }
  if (
    Object.keys(campos).length === 0 &&
    erro.status === 409 &&
    /ean/i.test(`${erro.details ? JSON.stringify(erro.details) : ""} ${erro.message ?? ""}`)
  ) {
    campos.ean = t("Já existe um produto com este código de barras.");
  }
  return {
    campos,
    geral:
      Object.keys(campos).length > 0
        ? null
        : t("Não foi possível salvar o produto. Tente de novo."),
  };
}

function AcoesDoProduto({
  produto,
  tabelas,
  onEditar,
  onAlternarAtivo,
  onAlternarDestaque,
  onAdicionarATabela,
  testId,
}: {
  produto: Produto;
  tabelas: TabelaDePreco[];
  onEditar: (p: Produto, gatilho?: HTMLElement | null) => void;
  onAlternarAtivo: (p: Produto) => void | Promise<void>;
  onAlternarDestaque: (p: Produto) => void | Promise<void>;
  onAdicionarATabela: (p: Produto, tabela: TabelaDePreco) => void | Promise<void>;
  testId: string;
}) {
  const t = useT();
  const [salvandoTabela, setSalvandoTabela] = React.useState<string | null>(null);
  const [portal, setPortal] = React.useState<HTMLElement | null>(null);
  const gatilhoAcoesRef = React.useRef<HTMLButtonElement | null>(null);

  React.useEffect(() => {
    // Menu portal dentro do <main> da casca: mantém o conteúdo dentro de um
    // landmark para leitores de tela/axe (não muda o posicionamento do popper).
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setPortal(document.querySelector("main"));
  }, []);

  async function adicionar(tabela: TabelaDePreco) {
    setSalvandoTabela(tabela.id);
    try {
      await onAdicionarATabela(produto, tabela);
    } finally {
      setSalvandoTabela(null);
    }
  }

  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <Button
          ref={gatilhoAcoesRef}
          type="button"
          variant="outline"
          size="sm"
          data-testid={testId}
          aria-label={t(`Ações de ${produto.nome}`)}
        >
          <MoreHorizontal aria-hidden="true" />
          {t("Ações")}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-64" container={portal}>
        <DropdownMenuItem
          data-testid={`acao-editar-${produto.codigo}`}
          className="min-h-11 lg:min-h-6"
          onSelect={() => onEditar(produto, gatilhoAcoesRef.current)}
        >
          {t("Editar produto")}
        </DropdownMenuItem>
        <DropdownMenuItem
          data-testid={`acao-ativo-${produto.codigo}`}
          className="min-h-11 lg:min-h-6"
          onSelect={() => void onAlternarAtivo(produto)}
        >
          {t(produto.ativo ? "Inativar produto" : "Reativar produto")}
        </DropdownMenuItem>
        <DropdownMenuItem
          data-testid={`acao-destaque-${produto.codigo}`}
          className="min-h-11 lg:min-h-6"
          onSelect={() => void onAlternarDestaque(produto)}
        >
          {t(produto.destaque ? "Remover destaque" : "Destacar")}
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuLabel>{t("Adicionar à tabela de preço")}</DropdownMenuLabel>
        {tabelas.length === 0 ? (
          <>
            <DropdownMenuItem disabled className="min-h-11 lg:min-h-6">
              {t("Nenhuma tabela de preço cadastrada")}
            </DropdownMenuItem>
            <DropdownMenuItem asChild className="min-h-11 lg:min-h-6">
              <Link href="/app/products?config=tabelas">{t("Criar em Categorias e tabelas")}</Link>
            </DropdownMenuItem>
          </>
        ) : (
          tabelas.map((tabela) => (
            <DropdownMenuItem
              key={tabela.id}
              disabled={salvandoTabela !== null}
              className="min-h-11 lg:min-h-6"
              onSelect={() => void adicionar(tabela)}
            >
              {salvandoTabela === tabela.id ? t("Salvando…") : tabela.nome}
            </DropdownMenuItem>
          ))
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function SelosDoProduto({
  produto,
  emPromocao,
  statusRtc,
}: {
  produto: Produto;
  emPromocao: boolean;
  statusRtc: StatusRtcProduto | null;
}) {
  const t = useT();
  return (
    <span className="flex flex-wrap items-center gap-1.5">
      {emPromocao ? (
        <StatusPill tone="warning" icon={<Tag className="h-3 w-3" aria-hidden="true" />}>
          {t("Promoção")}
        </StatusPill>
      ) : null}
      {produto.destaque ? (
        <StatusPill tone="info" icon={<Star className="h-3 w-3" aria-hidden="true" />}>
          {t("Destaque")}
        </StatusPill>
      ) : null}
      {statusRtc && !statusRtc.completo ? (
        <span
          data-testid={`rtc-pendente-${produto.codigo}`}
          title={statusRtc.pendencias.map((x) => x.motivo).join(" ")}
        >
          <StatusPill tone="warning" icon={<AlertTriangle className="h-3 w-3" aria-hidden="true" />}>
            {t("RTC pendente")}
          </StatusPill>
        </span>
      ) : null}
    </span>
  );
}

function SituacaoDoProduto({ ativo }: { ativo: boolean }) {
  const t = useT();
  return (
    <StatusPill
      tone={ativo ? "success" : "neutral"}
      icon={
        ativo ? (
          <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
        ) : (
          <CircleOff className="h-3 w-3" aria-hidden="true" />
        )
      }
    >
      {t(ativo ? "Ativo" : "Inativo")}
    </StatusPill>
  );
}

function textoDeEstoque(p: Produto, t: (s: string) => string): string {
  return p.controla_estoque ? `${p.quantidade} ${t("em estoque")}` : t("sem controle de estoque");
}

function ErroPersistente({
  mensagem,
  onRetry,
  salvando,
  testId,
}: {
  mensagem: string;
  onRetry: () => void;
  salvando: boolean;
  testId: string;
}) {
  const t = useT();
  return (
    <div
      role="alert"
      data-testid={testId}
      className="space-y-2 rounded-lg border border-error/30 bg-error-bg p-3 text-sm text-error-fg"
    >
      <p className="font-medium">{mensagem}</p>
      <Button type="button" variant="secondary" size="sm" onClick={onRetry} loading={salvando}>
        {t("Tentar de novo")}
      </Button>
    </div>
  );
}

export function ProdutosClient({
  inicial,
  fotosIniciais = {},
  podeEditar,
  textos,
  esconderCabecalho,
  buscaInicial,
  semFotoInicial,
  categoriaInicial,
  statusInicial,
  promoInicial,
  destaqueInicial,
  total,
  pagina,
  porPagina,
  categorias = [],
  tabelas = [],
  semFotoTotal,
  catalogoVazio,
}: {
  inicial: Produto[];
  fotosIniciais?: Record<string, Foto[]>;
  podeEditar: boolean;
  textos: Textos;
  esconderCabecalho?: boolean;
  buscaInicial?: string;
  semFotoInicial?: boolean;
  categoriaInicial?: string;
  statusInicial?: "todos" | "ativos" | "inativos";
  promoInicial?: boolean;
  destaqueInicial?: boolean;
  total: number;
  pagina: number;
  porPagina: number;
  categorias?: Categoria[];
  tabelas?: TabelaDePreco[];
  /** Quantos produtos do recorte estão sem imagem (rótulo "Sem foto (N)"). */
  semFotoTotal?: number;
  /** A consulta sem filtros confirmou zero produtos na organização. */
  catalogoVazio?: boolean;
}) {
  const t = useT();
  const router = useRouter();
  const [busca, setBusca] = React.useState(buscaInicial ?? "");

  const filtrosDaUrl = {
    busca: buscaInicial,
    categoria: categoriaInicial,
    status: statusInicial,
  };

  const aba: "todos" | "promocoes" | "destaques" | "sem_fotos" = semFotoInicial
    ? "sem_fotos"
    : promoInicial
      ? "promocoes"
      : destaqueInicial
        ? "destaques"
        : "todos";

  const levarBuscaAoServidor = useDebouncedCallback((termo: string) => {
    const atual = termo.trim();
    if (atual === (buscaInicial ?? "").trim()) return;
    router.replace(urlDoCatalogo({ ...filtrosDaUrl, busca: atual, pagina: 1 }));
  }, 400);

  function aoMudarBusca(valor: string) {
    setBusca(valor);
    levarBuscaAoServidor(valor);
  }

  function irParaPagina(p: number) {
    router.replace(urlDoCatalogo({ ...filtrosDaUrl, pagina: p }));
  }

  function aoMudarAba(valor: string) {
    const comum = {
      busca: buscaInicial,
      categoria: categoriaInicial,
      status: statusInicial,
    };
    if (valor === "sem_fotos") {
      router.replace(urlDoCatalogo({ ...comum, semFoto: true, pagina: 1 }));
      return;
    }
    if (valor === "promocoes") {
      router.replace(urlDoCatalogo({ ...comum, promo: true, pagina: 1 }));
      return;
    }
    if (valor === "destaques") {
      router.replace(urlDoCatalogo({ ...comum, destaque: true, pagina: 1 }));
      return;
    }
    router.replace(urlDoCatalogo({ ...comum, pagina: 1 }));
  }

  function aoMudarFiltro(campo: "categoria" | "status", valor: string) {
    router.replace(
      urlDoCatalogo({
        busca: buscaInicial,
        categoria: campo === "categoria" ? valor : categoriaInicial,
        status:
          campo === "status"
            ? ((valor === "" ? "todos" : valor) as "todos" | "ativos" | "inativos")
            : statusInicial,
        promo: promoInicial,
        destaque: destaqueInicial,
        pagina: 1,
      }),
    );
  }

  function limparFiltros() {
    setBusca("");
    router.replace(urlDoCatalogo({}));
  }

  // ── Sheets de cadastro/edição ─────────────────────────────────────────────
  const [criando, setCriando] = React.useState(false);
  const [rascunho, setRascunho] = React.useState<Rascunho>(VAZIO);
  const [baseCriar, setBaseCriar] = React.useState<Rascunho>(VAZIO);
  const [errosCriar, setErrosCriar] = React.useState<ErrosDoProduto>({});
  const [erroServidorCriar, setErroServidorCriar] = React.useState<string | null>(null);
  const [versaoCriar, setVersaoCriar] = React.useState(0);
  const [salvando, setSalvando] = React.useState(false);
  const criarTituloRef = React.useRef<HTMLHeadingElement>(null);
  const gatilhoCriarRef = React.useRef<HTMLElement | null>(null);

  const [editando, setEditando] = React.useState<Produto | null>(null);
  const [rascunhoEdicao, setRascunhoEdicao] = React.useState<Rascunho>(VAZIO);
  const [baseEdicao, setBaseEdicao] = React.useState<Rascunho>(VAZIO);
  const [errosEdicao, setErrosEdicao] = React.useState<ErrosDoProduto>({});
  const [erroServidorEditar, setErroServidorEditar] = React.useState<string | null>(null);
  const [versaoEditar, setVersaoEditar] = React.useState(0);
  const [salvandoEdicao, setSalvandoEdicao] = React.useState(false);
  const editarTituloRef = React.useRef<HTMLHeadingElement>(null);
  const gatilhoEditarRef = React.useRef<HTMLElement | null>(null);

  const [dialogoDescarte, setDialogoDescarte] = React.useState<"criar" | "editar" | null>(null);
  const [excluindoDialogo, setExcluindoDialogo] = React.useState(false);
  const [excluindo, setExcluindo] = React.useState(false);

  const [importando, setImportando] = React.useState(false);
  const [resumo, setResumo] = React.useState<ResumoDaImportacao | null>(null);
  const [completandoNcm, setCompletandoNcm] = React.useState(false);
  const [prontidaoRtc, setProntidaoRtc] = React.useState<ProntidaoRtc | null>(null);
  const [padraoRtc, setPadraoRtc] = React.useState<PadraoRtcEmpresa | null>(null);

  const carregarRtc = React.useCallback(async () => {
    const [pr, cfg] = await Promise.allSettled([
      apiClient.get<{ data: ProntidaoRtc }>("/api/v1/fiscal-rtc/prontidao"),
      apiClient.get<{ data: Record<string, unknown> | null }>("/api/v1/fiscal-settings"),
    ]);
    if (pr.status === "fulfilled") setProntidaoRtc(pr.value?.data ?? null);
    if (cfg.status === "fulfilled") {
      const d = cfg.value?.data;
      if (d) {
        const modo = d.rtc_modo;
        setPadraoRtc({
          modo: modo === "simples" || modo === "regular" ? modo : null,
          cst: typeof d.rtc_cst === "string" ? d.rtc_cst : null,
          cclassTrib: typeof d.rtc_cclass_trib === "string" ? d.rtc_cclass_trib : null,
          cativsn: typeof d.rtc_cativsn === "string" ? d.rtc_cativsn : null,
        });
      } else {
        setPadraoRtc(null);
      }
    }
  }, []);

  React.useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- carrega a prontidão RTC uma vez ao abrir a tela
    void carregarRtc();
  }, [carregarRtc]);

  function statusRtcDoProduto(id: string, ativo = true): StatusRtcProduto | null {
    if (!ativo || !prontidaoRtc) return null;
    const pendente = (prontidaoRtc.produtos_pendentes ?? []).find((p) => p.id === id);
    return pendente
      ? { completo: false, pendencias: pendente.pendencias ?? [] }
      : { completo: true, pendencias: [] };
  }

  const [resumoNcm, setResumoNcm] = React.useState<{
    aplicados: number;
    aplicadosComIa: number;
    para_revisar: { id: string; nome: string; motivo: string }[];
    continuar: boolean;
    iaChamadas: number;
    iaOrigem: {
      origem: "credencial_da_organizacao" | "chave_da_instalacao";
      rotulo: string | null;
      avisos: string[];
    } | null;
  } | null>(null);

  async function completarNcm(): Promise<void> {
    setCompletandoNcm(true);
    setResumoNcm(null);
    try {
      const r = await apiClient.post<{
        data: {
          aplicados: { id: string; via: "regra" | "regra+ia" }[];
          para_revisar: { id: string; nome: string; motivo: string }[];
          ia_chamadas: number;
          continuar: boolean;
          ia_origem: {
            origem: "credencial_da_organizacao" | "chave_da_instalacao";
            rotulo: string | null;
            avisos: string[];
          } | null;
        };
      }>("/api/v1/products/ncm-completar", {});
      setResumoNcm({
        aplicados: r.data.aplicados.filter((a) => a.via === "regra").length,
        aplicadosComIa: r.data.aplicados.filter((a) => a.via === "regra+ia").length,
        para_revisar: r.data.para_revisar,
        continuar: r.data.continuar,
        iaChamadas: r.data.ia_chamadas,
        iaOrigem: r.data.ia_origem,
      });
      router.refresh();
    } catch (e) {
      showApiError(e);
    } finally {
      setCompletandoNcm(false);
    }
  }
  const arquivoRef = React.useRef<HTMLInputElement>(null);

  // ── NCM pelo nome (0256) ──────────────────────────────────────────────────
  const [sugestaoCriar, setSugestaoCriar] = React.useState<CandidatoDeNcm | null>(null);
  const [origemNcmCriar, setOrigemNcmCriar] = React.useState<OrigemDoNcm | null>(null);
  const [sugestaoEditar, setSugestaoEditar] = React.useState<CandidatoDeNcm | null>(null);
  const [origemNcmEditar, setOrigemNcmEditar] = React.useState<OrigemDoNcm | null>(null);
  const rascunhoRef = React.useRef(rascunho);
  const rascunhoEdicaoRef = React.useRef(rascunhoEdicao);
  React.useEffect(() => {
    rascunhoRef.current = rascunho;
    rascunhoEdicaoRef.current = rascunhoEdicao;
  }, [rascunho, rascunhoEdicao]);

  const sugerirNcmNoCriar = useDebouncedCallback((nome: string) => {
    void buscarSugestaoDeNcm(nome).then((candidato) => {
      const atual = rascunhoRef.current;
      if (!candidato || atual.nome.trim() !== nome || atual.ncm.trim() !== "") return;
      setRascunho({ ...atual, ncm: candidato.ncm });
      setSugestaoCriar(candidato);
      setOrigemNcmCriar("sugerido");
    });
  }, 500);

  const sugerirNcmNaEdicao = useDebouncedCallback((nome: string) => {
    void buscarSugestaoDeNcm(nome).then((candidato) => {
      const atual = rascunhoEdicaoRef.current;
      if (!candidato || atual.nome.trim() !== nome || atual.ncm.trim() !== "") return;
      setRascunhoEdicao({ ...atual, ncm: candidato.ncm });
      setSugestaoEditar(candidato);
      setOrigemNcmEditar("sugerido");
    });
  }, 500);

  function nomeNoCriar(nome: string) {
    setRascunho((atual) => ({ ...atual, nome }));
    if (rascunho.ncm.trim() === "" && nome.trim().length >= 3) sugerirNcmNoCriar(nome.trim());
  }

  function ncmNoCriar(ncm: string) {
    setRascunho((atual) => ({ ...atual, ncm }));
    const vazio = ncm.trim() === "";
    setSugestaoCriar(null);
    setOrigemNcmCriar(vazio ? null : "manual");
    if (vazio && rascunho.nome.trim().length >= 3) sugerirNcmNoCriar(rascunho.nome.trim());
  }

  function nomeNaEdicao(nome: string) {
    setRascunhoEdicao((atual) => ({ ...atual, nome }));
    if (rascunhoEdicao.ncm.trim() === "" && nome.trim().length >= 3) {
      sugerirNcmNaEdicao(nome.trim());
    }
  }

  function ncmNaEdicao(ncm: string) {
    setRascunhoEdicao((atual) => ({ ...atual, ncm }));
    const vazio = ncm.trim() === "";
    setSugestaoEditar(null);
    setOrigemNcmEditar(vazio ? (editando?.ncm_origem ?? null) : "manual");
    if (vazio && rascunhoEdicao.nome.trim().length >= 3) {
      sugerirNcmNaEdicao(rascunhoEdicao.nome.trim());
    }
  }

  function badgeDeNcm(
    sugestao: CandidatoDeNcm | null,
    valor: string,
    teste: string,
  ): React.ReactNode {
    if (!sugestao || valor.trim() !== sugestao.ncm) return null;
    return (
      <span data-testid={teste} className="inline-flex flex-wrap items-center gap-1">
        <span>{t("NCM sugerido — confira")}</span>
        {sugestao.descricao ? (
          <span className="font-normal text-muted-foreground">· {sugestao.descricao}</span>
        ) : null}
      </span>
    );
  }

  const hoje = new Date().toISOString().slice(0, 10);
  const filtrados = React.useMemo(() => {
    const q = busca.trim().toLowerCase();
    if (q === "") return inicial;
    return inicial.filter((p) =>
      [p.nome, p.codigo, p.ean ?? "", p.marca ?? "", p.categoria ?? ""]
        .join(" ")
        .toLowerCase()
        .includes(q),
    );
  }, [inicial, busca]);

  const [fotosPorProduto, setFotosPorProduto] =
    React.useState<Record<string, Foto[]>>(fotosIniciais);

  const recarregarFotos = React.useCallback(async (productId: string) => {
    try {
      const r = await apiClient.get<{ data: Foto[] }>(`/api/v1/products/${productId}/images`);
      setFotosPorProduto((atual) => ({ ...atual, [productId]: r.data ?? [] }));
    } catch {
      // Mantém a foto atual.
    }
  }, []);

  function abrirCriar() {
    const ativo = document.activeElement;
    gatilhoCriarRef.current =
      ativo instanceof HTMLElement && ativo !== document.body ? ativo : null;
    setRascunho(VAZIO);
    setBaseCriar(VAZIO);
    setErrosCriar({});
    setErroServidorCriar(null);
    setSugestaoCriar(null);
    setOrigemNcmCriar(null);
    setVersaoCriar((v) => v + 1);
    setCriando(true);
  }

  function fecharAgora(qual: "criar" | "editar") {
    const codigoEditando = editando?.codigo;
    if (qual === "criar") {
      setCriando(false);
      setRascunho(VAZIO);
      setBaseCriar(VAZIO);
      setErrosCriar({});
      setErroServidorCriar(null);
      setSugestaoCriar(null);
      setOrigemNcmCriar(null);
    } else {
      setEditando(null);
      setRascunhoEdicao(VAZIO);
      setBaseEdicao(VAZIO);
      setErrosEdicao({});
      setErroServidorEditar(null);
      setSugestaoEditar(null);
      setOrigemNcmEditar(null);
    }
    // O Radix tenta devolver o foco ao gatilho; fazemos explicitamente para
    // não cair no body quando a ficha é fechada por cancelar/descartar/salvar.
    window.setTimeout(() => {
      let alvo: HTMLElement | null = null;
      if (qual === "criar") {
        const ref = gatilhoCriarRef.current;
        alvo = ref?.isConnected
          ? ref
          : document.querySelector<HTMLElement>('[data-testid="novo-produto"]');
      } else {
        const ref = gatilhoEditarRef.current;
        if (ref?.isConnected) {
          alvo = ref;
        } else if (codigoEditando) {
          // Aberta pelo item do menu Ações: o item é desmontado ao fechar,
          // então o foco volta para o botão Ações (linha ou cartão) ou o nome.
          const seletores = [
            `[data-testid="acoes-${codigoEditando}"]`,
            `[data-testid="acoes-cartao-${codigoEditando}"]`,
            `[data-testid="editar-${codigoEditando}"]`,
            `[data-testid="editar-cartao-${codigoEditando}"]`,
          ];
          for (const seletor of seletores) {
            const el = document.querySelector<HTMLElement>(seletor);
            if (el) {
              alvo = el;
              break;
            }
          }
        }
      }
      alvo?.focus();
    }, 0);
  }

  function pedirFechar(qual: "criar" | "editar") {
    if (qual === "criar" && salvando) return;
    if (qual === "editar" && salvandoEdicao) return;
    const sujo =
      qual === "criar"
        ? !rascunhosIguais(rascunho, baseCriar)
        : !rascunhosIguais(rascunhoEdicao, baseEdicao);
    if (sujo) {
      setDialogoDescarte(qual);
      return;
    }
    fecharAgora(qual);
  }

  async function salvar(opcoes?: { eCadastrarOutro?: boolean }) {
    const resultado = validarRascunho(rascunho, t, origemNcmCriar, padraoRtc);
    setErrosCriar(resultado.erros);
    setErroServidorCriar(null);
    if (!resultado.corpo) return;
    setSalvando(true);
    try {
      const resposta = await apiClient.post<{ data?: { codigo?: string } }>(
        "/api/v1/products",
        resultado.corpo,
      );
      const codigoGerado = resposta?.data?.codigo;
      toast.success(
        codigoGerado
          ? t(`Produto cadastrado com o código ${codigoGerado}.`)
          : t("Produto cadastrado"),
      );
      void carregarRtc();
      if (opcoes?.eCadastrarOutro) {
        const base = {
          ...VAZIO,
          unidade: rascunho.unidade,
          categoria: rascunho.categoria,
          marca: rascunho.marca,
        };
        setRascunho(base);
        setBaseCriar(base);
        setErrosCriar({});
        setErroServidorCriar(null);
        setSugestaoCriar(null);
        setOrigemNcmCriar(null);
        setVersaoCriar((v) => v + 1);
        if (criarTituloRef.current) criarTituloRef.current.focus();
      } else {
        fecharAgora("criar");
      }
      router.refresh();
    } catch (e) {
      const { campos, geral } = errosDeApi(e, t);
      if (Object.keys(campos).length > 0) setErrosCriar(campos);
      if (geral) setErroServidorCriar(geral);
    } finally {
      setSalvando(false);
    }
  }

  function abrirEdicao(p: Produto, gatilho?: HTMLElement | null) {
    const ativo = document.activeElement;
    gatilhoEditarRef.current =
      gatilho ??
      (ativo instanceof HTMLElement &&
      ativo !== document.body &&
      !ativo.closest('[role="menu"]')
        ? ativo
        : null);
    const base = rascunhoDeProduto(p);
    setRascunhoEdicao(base);
    setBaseEdicao(base);
    setOrigemNcmEditar(p.ncm_origem ?? null);
    setSugestaoEditar(null);
    setErrosEdicao({});
    setErroServidorEditar(null);
    setVersaoEditar((v) => v + 1);
    setEditando(p);
  }

  async function salvarEdicao() {
    if (!editando) return;
    const resultado = validarRascunho(rascunhoEdicao, t, origemNcmEditar, padraoRtc);
    setErrosEdicao(resultado.erros);
    setErroServidorEditar(null);
    if (!resultado.corpo) return;
    setSalvandoEdicao(true);
    try {
      await apiClient.patch(`/api/v1/products/${editando.id}`, resultado.corpo);
      toast.success(t("Produto atualizado."));
      fecharAgora("editar");
      void carregarRtc();
      router.refresh();
    } catch (e) {
      const { campos, geral } = errosDeApi(e, t);
      if (Object.keys(campos).length > 0) setErrosEdicao(campos);
      if (geral) setErroServidorEditar(geral);
    } finally {
      setSalvandoEdicao(false);
    }
  }

  async function excluirProduto() {
    if (!editando) return;
    setExcluindo(true);
    try {
      await apiClient.delete(`/api/v1/products/${editando.id}`);
      toast.success(t("Produto excluído"));
      setExcluindoDialogo(false);
      fecharAgora("editar");
      router.refresh();
    } catch (e) {
      showApiError(e);
    } finally {
      setExcluindo(false);
    }
  }

  async function importar(arquivo: File) {
    setImportando(true);
    setResumo(null);
    try {
      const form = new FormData();
      form.append("file", arquivo);
      const res = await fetch("/api/v1/products/import", { method: "POST", body: form });
      const json = (await res.json()) as
        | { data: ResumoDaImportacao }
        | { error?: { message?: string } };
      if (!res.ok || !("data" in json)) {
        const msg = "error" in json ? json.error?.message : undefined;
        toast.error(msg ?? t("Não consegui ler essa planilha."));
        return;
      }
      setResumo(json.data);
      router.refresh();
    } catch {
      toast.error(t("Não consegui enviar o arquivo."));
    } finally {
      setImportando(false);
      if (arquivoRef.current) arquivoRef.current.value = "";
    }
  }

  async function alternarAtivo(p: Produto) {
    try {
      await apiClient.patch(`/api/v1/products/${p.id}`, { ativo: !p.ativo });
      toast.success(t(p.ativo ? "Produto inativado." : "Produto reativado."));
      router.refresh();
    } catch (e) {
      showApiError(e);
    }
  }

  async function alternarDestaque(p: Produto) {
    try {
      await apiClient.patch(`/api/v1/products/${p.id}`, { destaque: !p.destaque });
      toast.success(t(p.destaque ? "Destaque removido." : "Produto em destaque."));
      router.refresh();
    } catch (e) {
      showApiError(e);
    }
  }

  async function adicionarATabela(produto: Produto, tabela: TabelaDePreco) {
    try {
      const atual = await apiClient.get<{
        data: { itens?: Array<{ product_id: string; preco_cents: number | null }> };
      }>(`/api/v1/price-tables/${tabela.id}`);
      const itens = atual?.data?.itens ?? [];
      if (itens.some((i) => i.product_id === produto.id)) {
        toast.success(t(`Já está em ${tabela.nome}`));
        return;
      }
      await apiClient.put(`/api/v1/price-tables/${tabela.id}/items`, {
        itens: [
          ...itens.map((i) => ({ product_id: i.product_id, preco_cents: i.preco_cents })),
          { product_id: produto.id, preco_cents: null },
        ],
      });
      toast.success(t(`Adicionado em ${tabela.nome}`));
    } catch (e) {
      showApiError(e);
    }
  }

  const cabecalho = esconderCabecalho ? null : (
    <NexusPageHeader title={textos.titulo} subtitle={textos.subtitulo} />
  );

  const filtrosAtivos =
    busca.trim() !== "" ||
    (categoriaInicial ?? "").trim() !== "" ||
    (statusInicial !== undefined && statusInicial !== "todos") ||
    Boolean(promoInicial) ||
    Boolean(destaqueInicial);
  const semFotoSemFiltro = Boolean(semFotoInicial) && !filtrosAtivos;
  const catalogoVazioReal =
    catalogoVazio ?? (!filtrosAtivos && !semFotoInicial && total === 0);
  const listaVazia = filtrados.length === 0;

  const corpo = (
    <div className="space-y-4">
      <Input
        ref={arquivoRef}
        type="file"
        accept=".csv,text/csv"
        className="hidden"
        data-testid="arquivo-planilha"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void importar(f);
        }}
      />
      <FilterBar>
        <FilterPrimary>
          <FilterSearch
            id="busca-produto"
            label={t("Buscar")}
            value={busca}
            onChange={aoMudarBusca}
            placeholder={t("Buscar por nome, código, marca ou EAN")}
            dataTestId="busca-produto"
          />
          <FilterSelect
            id="filtro-categoria"
            label={t("Categoria")}
            value={categoriaInicial ?? ""}
            onChange={(valor) => aoMudarFiltro("categoria", valor)}
            allLabel={t("Todas as categorias")}
            options={categorias.map((c) => ({ value: c.nome, label: c.nome }))}
          />
          <FilterSelect
            id="filtro-status"
            label={t("Situação")}
            value={statusInicial && statusInicial !== "todos" ? statusInicial : ""}
            onChange={(valor) => aoMudarFiltro("status", valor)}
            allLabel={t("Todos")}
            options={[
              { value: "ativos", label: t("Ativos") },
              { value: "inativos", label: t("Inativos") },
            ]}
          />
        </FilterPrimary>
        {podeEditar ? (
          <FilterActions>
            <Button
              className="w-full sm:w-auto"
              onClick={abrirCriar}
              data-testid="novo-produto"
            >
              {t("Cadastrar produto")}
            </Button>
            <Button
              variant="outline"
              className="w-full sm:w-auto"
              disabled={importando}
              onClick={() => arquivoRef.current?.click()}
              data-testid="importar-planilha"
            >
              {t(importando ? "Importando…" : "Importar produtos")}
            </Button>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="outline"
                  className="w-full sm:w-auto"
                  data-testid="mais-opcoes"
                >
                  {t("Mais opções")}
                  <ChevronDown aria-hidden="true" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-72">
                <DropdownMenuItem
                  disabled={completandoNcm}
                  onSelect={() => void completarNcm()}
                  data-testid="completar-ncm"
                >
                  <span className="flex flex-col items-start gap-0.5 whitespace-normal">
                    <span>{t(completandoNcm ? "Completando…" : "Completar NCM")}</span>
                    <span className="text-xs text-muted-foreground">
                      {t(
                        "Preenche o NCM dos produtos sem NCM: casamento certo pela regra e, na dúvida, a IA desempata. O resto volta para revisar",
                      )}
                    </span>
                  </span>
                </DropdownMenuItem>
                <DropdownMenuItem asChild>
                  <a
                    href="/api/v1/products/import"
                    download="modelo-catalogo.csv"
                    data-testid="modelo-planilha"
                  >
                    {t("Baixar planilha modelo")}
                  </a>
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </FilterActions>
        ) : null}
      </FilterBar>
      {resumoNcm ? (
        <p className="text-sm text-muted-foreground" role="status">
          {t("NCM aplicado em")} {resumoNcm.aplicados}
          {resumoNcm.aplicadosComIa > 0
            ? " (" + t("com IA") + ": " + resumoNcm.aplicadosComIa + ")"
            : ""}{" "}
          ·{" "}
          {resumoNcm.para_revisar.length > 0
            ? t("para revisar na edição") +
              ": " +
              resumoNcm.para_revisar
                .slice(0, 5)
                .map((x) => x.nome)
                .join(", ") +
              (resumoNcm.para_revisar.length > 5 ? "…" : "")
            : t("nada pendente")}
          {t("IA:")}{" "}
          {resumoNcm.iaOrigem === null
            ? t("sem chave configurada — só regra")
            : resumoNcm.iaOrigem.rotulo
              ? t("chave") + " " + resumoNcm.iaOrigem.rotulo
              : t("chave da instalação")}{" "}
          {resumoNcm.continuar ? (
            <>
              {" "}
              <Button
                type="button"
                variant="link"
                className="h-auto min-h-11 p-0 text-sm lg:min-h-6"
                disabled={completandoNcm}
                onClick={() => void completarNcm()}
                data-testid="continuar-ncm"
              >
                {t("Rodar de novo para o resto")}
              </Button>
            </>
          ) : null}
          {resumoNcm.iaOrigem?.avisos.map((aviso) => (
            <span key={aviso} className="block text-xs text-muted-foreground">
              {aviso}
            </span>
          ))}
        </p>
      ) : null}

      <nav
        className="flex flex-wrap items-center gap-1 border-b border-border"
        aria-label={t("Seções de produtos")}
        hidden={Boolean(promoInicial || destaqueInicial)}
      >
        <Button
          type="button"
          variant="ghost"
          onClick={() => aoMudarAba("todos")}
          aria-current={aba === "todos" ? "page" : undefined}
          data-testid="aba-todos"
          className={`shrink-0 rounded-none border-b-2 px-3 ${
            aba === "todos"
              ? "border-accent font-medium text-foreground"
              : "border-transparent text-muted-foreground hover:text-foreground"
          }`}
        >
          {t("Todos")}
        </Button>
        <Button
          type="button"
          variant="ghost"
          onClick={() => aoMudarAba("sem_fotos")}
          aria-current={aba === "sem_fotos" ? "page" : undefined}
          data-testid="aba-sem-fotos"
          className={`shrink-0 rounded-none border-b-2 px-3 ${
            aba === "sem_fotos"
              ? "border-accent font-medium text-foreground"
              : "border-transparent text-muted-foreground hover:text-foreground"
          }`}
        >
          {t("Sem foto")}
          {semFotoTotal !== undefined ? ` (${semFotoTotal})` : ""}
        </Button>
        <Button asChild variant="ghost" className="shrink-0 px-3 text-muted-foreground">
          <Link href="/app/estoque">{t("Gerenciar estoque")}</Link>
        </Button>
      </nav>

      {resumo ? (
        <div className="rounded-lg border p-4 text-sm" data-testid="resumo-importacao">
          <p className="font-medium">
            {resumo.criados} {t("novos")} · {resumo.atualizados} {t("atualizados")} ·{" "}
            {resumo.total_linhas} {t("linhas na planilha")}
          </p>
          {resumo.colunas_ignoradas.length > 0 ? (
            <p className="mt-2 text-muted-foreground">
              {t("Não usei estas colunas:")} {resumo.colunas_ignoradas.join(", ")}.
            </p>
          ) : null}
          {resumo.erros.length > 0 ? (
            <div className="mt-3">
              <p className="font-medium">{t("Linhas que não entraram:")}</p>
              <ul className="mt-1 space-y-0.5 text-muted-foreground">
                {resumo.erros.slice(0, 20).map((e) => (
                  <li key={`${e.linha}-${e.motivo}`}>
                    {t("Linha")} {e.linha}: {e.motivo}
                  </li>
                ))}
              </ul>
              {resumo.erros.length > 20 ? (
                <p className="mt-1 text-muted-foreground">
                  {t("…e mais")} {resumo.erros.length - 20}.
                </p>
              ) : null}
            </div>
          ) : null}
          <Button
            type="button"
            variant="link"
            className="mt-3 h-auto p-0 text-xs"
            onClick={() => setResumo(null)}
          >
            {t("Fechar")}
          </Button>
        </div>
      ) : null}

      {listaVazia ? (
        catalogoVazioReal ? (
          <div data-testid="produtos-vazio">
            <EmptyState
              icon={<Package aria-hidden="true" />}
              title={textos.vazio}
              description={textos.vazioDica}
              action={
                podeEditar ? (
                  <Button type="button" onClick={abrirCriar}>
                    {t("Cadastrar produto")}
                  </Button>
                ) : undefined
              }
            />
          </div>
        ) : semFotoSemFiltro ? (
          <div data-testid="sem-fotos-vazio">
            <EmptyState
              icon={<ImageIcon aria-hidden="true" />}
              title={t("Todo o catálogo tem foto")}
              description={t("Nenhum produto está sem imagem agora.")}
            />
          </div>
        ) : (
          <div data-testid="produtos-sem-resultado">
            <EmptyState
              icon={<Search aria-hidden="true" />}
              kind="sem-resultado"
              title={t("Nenhum produto encontrado")}
              description={t("Tente outro termo ou limpe os filtros para ver o catálogo inteiro.")}
              action={
                <Button type="button" variant="secondary" onClick={limparFiltros}>
                  {t("Limpar filtros")}
                </Button>
              }
            />
          </div>
        )
      ) : (
        <>
          <div
            className="hidden overflow-x-auto rounded-xl border border-border md:block"
            data-testid="lista-produtos"
          >
            <Table>
              <TableCaption className="sr-only">
                {t("Produtos, ativos primeiro e depois por nome.")}
              </TableCaption>
              <TableHeader>
                <TableRow>
                  <TableHead>{t("Produto")}</TableHead>
                  <TableHead>{t("Código do produto")}</TableHead>
                  <TableHead className="text-right">{t("Preço")}</TableHead>
                  <TableHead>{t("Estoque")}</TableHead>
                  <TableHead>{t("Situação")}</TableHead>
                  <TableHead className="text-right">{t("Ações")}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filtrados.map((p) => {
                  const vitrine = precoDeVitrine(p, hoje);
                  const statusRtc = statusRtcDoProduto(p.id, p.ativo);
                  return (
                    <TableRow key={p.id} data-testid={`produto-${p.codigo}`}>
                      <TableCell className="min-w-[12rem]">
                        <div className="flex items-center gap-3">
                          <FotosDoProduto
                            productId={p.id}
                            podeEditar={podeEditar}
                            fotosIniciais={fotosPorProduto[p.id] ?? FOTOS_NENHUMA}
                            aoMudar={recarregarFotos}
                          />
                          <div className="min-w-0 space-y-1">
                            <Button
                              type="button"
                              variant="link"
                              disabled={!podeEditar}
                              onClick={() => abrirEdicao(p)}
                              data-testid={`editar-${p.codigo}`}
                              className={`h-auto min-h-11 justify-start whitespace-normal p-0 text-left text-sm font-medium lg:min-h-6 ${
                                p.ativo ? "" : "text-muted-foreground line-through"
                              }`}
                            >
                              {p.nome}
                            </Button>
                            {p.marca ? (
                              <p className="text-xs text-muted-foreground">{p.marca}</p>
                            ) : null}
                            <SelosDoProduto produto={p} emPromocao={vitrine.emPromocao} statusRtc={statusRtc} />
                          </div>
                        </div>
                      </TableCell>
                      <TableCell className="whitespace-nowrap font-mono text-xs tabular-nums">
                        {p.codigo}
                      </TableCell>
                      <TableCell className="whitespace-nowrap text-right tabular-nums">
                        {vitrine.emPromocao ? (
                          <span className="mr-1 text-xs text-muted-foreground line-through">
                            {comoMoeda(p.preco_cents, p.moeda)}
                          </span>
                        ) : null}
                        <span className="font-medium">{comoMoeda(vitrine.cents, p.moeda)}</span>
                      </TableCell>
                      <TableCell className="whitespace-nowrap tabular-nums">
                        {textoDeEstoque(p, t)}
                      </TableCell>
                      <TableCell>
                        <SituacaoDoProduto ativo={p.ativo} />
                      </TableCell>
                      <TableCell className="text-right">
                        {podeEditar ? (
                          <AcoesDoProduto
                            produto={p}
                            tabelas={tabelas}
                            onEditar={abrirEdicao}
                            onAlternarAtivo={alternarAtivo}
                            onAlternarDestaque={alternarDestaque}
                            onAdicionarATabela={adicionarATabela}
                            testId={`acoes-${p.codigo}`}
                          />
                        ) : null}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>

          <div className="space-y-3 md:hidden" data-testid="lista-produtos-cartoes">
            {filtrados.map((p) => {
              const vitrine = precoDeVitrine(p, hoje);
              const statusRtc = statusRtcDoProduto(p.id, p.ativo);
              return (
                <Card key={p.id} data-testid={`cartao-produto-${p.codigo}`}>
                  <CardHeader className="space-y-2 p-4">
                    <div className="flex items-start gap-3">
                      <FotosDoProduto
                        productId={p.id}
                        podeEditar={podeEditar}
                        fotosIniciais={fotosPorProduto[p.id] ?? FOTOS_NENHUMA}
                        aoMudar={recarregarFotos}
                      />
                      <div className="min-w-0 flex-1 space-y-1">
                        <Button
                          type="button"
                          variant="link"
                          disabled={!podeEditar}
                          onClick={() => abrirEdicao(p)}
                          data-testid={`editar-cartao-${p.codigo}`}
                          className={`h-auto min-h-11 justify-start whitespace-normal p-0 text-left text-sm font-medium ${
                            p.ativo ? "" : "text-muted-foreground line-through"
                          }`}
                        >
                          {p.nome}
                        </Button>
                        {p.marca ? (
                          <p className="text-xs text-muted-foreground">{p.marca}</p>
                        ) : null}
                        <div className="flex flex-wrap items-center gap-1.5">
                          <SituacaoDoProduto ativo={p.ativo} />
                          <SelosDoProduto produto={p} emPromocao={vitrine.emPromocao} statusRtc={statusRtc} />
                        </div>
                      </div>
                    </div>
                  </CardHeader>
                  <CardContent className="space-y-3 p-4 pt-0">
                    <dl className="grid grid-cols-2 gap-x-3 gap-y-2 text-sm">
                      <div className="col-span-2">
                        <dt className="text-xs text-muted-foreground">{t("Código do produto")}</dt>
                        <dd className="font-mono text-xs">{p.codigo}</dd>
                      </div>
                      <div>
                        <dt className="text-xs text-muted-foreground">{t("Preço")}</dt>
                        <dd className="tabular-nums">
                          {vitrine.emPromocao ? (
                            <span className="mr-1 text-xs text-muted-foreground line-through">
                              {comoMoeda(p.preco_cents, p.moeda)}
                            </span>
                          ) : null}
                          <span className="font-medium">{comoMoeda(vitrine.cents, p.moeda)}</span>
                        </dd>
                      </div>
                      <div>
                        <dt className="text-xs text-muted-foreground">{t("Estoque")}</dt>
                        <dd className="tabular-nums">{textoDeEstoque(p, t)}</dd>
                      </div>
                    </dl>
                    {podeEditar ? (
                      <AcoesDoProduto
                        produto={p}
                        tabelas={tabelas}
                        onEditar={abrirEdicao}
                        onAlternarAtivo={alternarAtivo}
                        onAlternarDestaque={alternarDestaque}
                        onAdicionarATabela={adicionarATabela}
                        testId={`acoes-cartao-${p.codigo}`}
                      />
                    ) : null}
                  </CardContent>
                </Card>
              );
            })}
          </div>
        </>
      )}

      {total > 0 && !listaVazia ? (
        (() => {
          const totalPaginas = totalDePaginas(total, porPagina) ?? 1;
          const de = total === 0 ? 0 : (pagina - 1) * porPagina + 1;
          const ate = total === 0 ? 0 : Math.min(de + inicial.length - 1, total);
          const numeros = janelaDePaginas(pagina, totalPaginas);
          const temAnterior = pagina > 1;
          const temProxima = pagina < totalPaginas;
          return (
            <nav
              className="flex flex-wrap items-center justify-between gap-3 pt-2"
              aria-label={t("Paginação do catálogo")}
              data-testid="paginacao"
            >
              <p className="text-sm text-muted-foreground" role="status" data-testid="resultados">
                {`${t("Resultados")} ${de} - ${ate} ${t("de")} ${total}`}
                {totalPaginas > 1 ? ` · ${t("Página")} ${pagina} ${t("de")} ${totalPaginas}` : ""}
              </p>
              <div className="flex flex-wrap items-center gap-1" hidden={totalPaginas <= 1}>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={!temAnterior}
                  onClick={() => irParaPagina(pagina - 1)}
                  data-testid="pagina-anterior"
                >
                  {t("Anterior")}
                </Button>
                {numeros.map((n, i) =>
                  n === "…" ? (
                    <span key={`vazio-${i}`} className="px-1 text-sm text-muted-foreground">
                      …
                    </span>
                  ) : (
                    <Button
                      key={n}
                      type="button"
                      variant={n === pagina ? "default" : "ghost"}
                      size="sm"
                      onClick={() => irParaPagina(n)}
                      aria-current={n === pagina ? "page" : undefined}
                      data-testid={`pagina-${n}`}
                    >
                      {n}
                    </Button>
                  ),
                )}
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={!temProxima}
                  onClick={() => irParaPagina(pagina + 1)}
                  data-testid="pagina-proxima"
                >
                  {t("Próxima")}
                </Button>
              </div>
            </nav>
          );
        })()
      ) : null}

      <Sheet
        open={criando}
        onOpenChange={(aberto) => {
          if (!aberto) pedirFechar("criar");
        }}
      >
        <SheetContent
          side="right"
          busy={salvando}
          className="flex h-dvh w-full flex-col gap-0 p-0 sm:max-w-2xl"
          data-testid="form-produto"
          onOpenAutoFocus={(e) => {
            e.preventDefault();
            criarTituloRef.current?.focus();
          }}
        >
          <SheetHeader className="shrink-0 space-y-1 border-b border-border px-4 py-4 pr-14 text-left sm:px-6">
            <SheetTitle
              ref={criarTituloRef}
              tabIndex={-1}
              className="rounded-sm focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
            >
              {t("Cadastrar produto")}
            </SheetTitle>
            <SheetDescription>
              {t("Preencha o essencial. O resto fica em Mais informações.")}
            </SheetDescription>
          </SheetHeader>
          <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4 sm:px-6">
            <form
              id="form-produto"
              noValidate
              className="space-y-4"
              onSubmit={(e) => {
                e.preventDefault();
                void salvar();
              }}
            >
              {erroServidorCriar ? (
                <ErroPersistente
                  mensagem={erroServidorCriar}
                  onRetry={() => void salvar()}
                  salvando={salvando}
                  testId="erro-servidor-produto"
                />
              ) : null}
              <FichaDoProduto
                key={`criar-${versaoCriar}`}
                prefixo="produto"
                rascunho={rascunho}
                setRascunho={setRascunho}
                categorias={categorias}
                aoMudarNome={nomeNoCriar}
                aoMudarNcm={ncmNoCriar}
                badgeNcm={badgeDeNcm(sugestaoCriar, rascunho.ncm, "ncm-sugerido-criar")}
                padraoRtc={padraoRtc}
                erros={errosCriar}
              />
            </form>
          </div>
          <SheetFooter
            className="flex shrink-0 flex-col gap-2 border-t border-border bg-background px-4 py-3 sm:flex-row sm:justify-end sm:px-6"
            style={{ paddingBottom: "max(1rem, env(safe-area-inset-bottom))" }}
          >
            <Button
              type="button"
              variant="ghost"
              className="w-full sm:w-auto"
              onClick={() => pedirFechar("criar")}
              disabled={salvando}
            >
              {t("Cancelar")}
            </Button>
            <Button
              type="button"
              variant="outline"
              className="w-full sm:w-auto"
              onClick={() => void salvar({ eCadastrarOutro: true })}
              disabled={salvando}
              data-testid="salvar-e-novo"
            >
              {t("Salvar e cadastrar outro")}
            </Button>
            <Button
              type="button"
              className="w-full sm:w-auto"
              onClick={() => void salvar()}
              disabled={salvando}
              loading={salvando}
              data-testid="salvar-produto"
            >
              {t(salvando ? "Salvando…" : "Salvar produto")}
            </Button>
          </SheetFooter>
        </SheetContent>
      </Sheet>

      <Sheet
        open={editando !== null}
        onOpenChange={(aberto) => {
          if (!aberto) pedirFechar("editar");
        }}
      >
        <SheetContent
          side="right"
          busy={salvandoEdicao || excluindo}
          className="flex h-dvh w-full flex-col gap-0 p-0 sm:max-w-2xl"
          data-testid="form-editar-produto"
          onOpenAutoFocus={(e) => {
            e.preventDefault();
            editarTituloRef.current?.focus();
          }}
        >
          <SheetHeader className="shrink-0 space-y-1 border-b border-border px-4 py-4 pr-14 text-left sm:px-6">
            <SheetTitle
              ref={editarTituloRef}
              tabIndex={-1}
              className="rounded-sm focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
            >
              {t("Editar produto")}
            </SheetTitle>
            <SheetDescription>
              {editando ? `${editando.codigo} — ${editando.nome}` : ""}
            </SheetDescription>
          </SheetHeader>
          <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4 sm:px-6">
            <form
              id="form-editar-produto"
              noValidate
              className="space-y-4"
              onSubmit={(e) => {
                e.preventDefault();
                void salvarEdicao();
              }}
            >
              {erroServidorEditar ? (
                <ErroPersistente
                  mensagem={erroServidorEditar}
                  onRetry={() => void salvarEdicao()}
                  salvando={salvandoEdicao}
                  testId="erro-servidor-edicao"
                />
              ) : null}
              {editando ? (
                <FichaDoProduto
                  key={`editar-${editando.id}-${versaoEditar}`}
                  prefixo="editar"
                  rascunho={rascunhoEdicao}
                  setRascunho={setRascunhoEdicao}
                  categorias={categorias}
                  aoMudarNome={nomeNaEdicao}
                  aoMudarNcm={ncmNaEdicao}
                  badgeNcm={badgeDeNcm(sugestaoEditar, rascunhoEdicao.ncm, "ncm-sugerido-editar")}
                  padraoRtc={padraoRtc}
                  statusRtc={statusRtcDoProduto(editando.id, editando.ativo)}
                  erros={errosEdicao}
                  codigo={editando.codigo}
                  fotoSlot={
                    <FotosDoProduto
                      productId={editando.id}
                      podeEditar={podeEditar}
                      fotosIniciais={fotosPorProduto[editando.id] ?? FOTOS_NENHUMA}
                      aoMudar={recarregarFotos}
                    />
                  }
                />
              ) : null}
            </form>
          </div>
          <SheetFooter
            className="flex shrink-0 flex-col gap-2 border-t border-border bg-background px-4 py-3 sm:flex-row sm:items-center sm:justify-between sm:px-6"
            style={{ paddingBottom: "max(1rem, env(safe-area-inset-bottom))" }}
          >
            <Button
              type="button"
              variant="ghost"
              className="w-full text-destructive hover:text-destructive sm:mr-auto sm:w-auto"
              disabled={excluindo || salvandoEdicao}
              onClick={() => setExcluindoDialogo(true)}
              data-testid="excluir-produto"
            >
              {t("Excluir produto")}
            </Button>
            <div className="flex flex-col gap-2 sm:flex-row">
              <Button
                type="button"
                variant="ghost"
                className="w-full sm:w-auto"
                onClick={() => pedirFechar("editar")}
                disabled={salvandoEdicao || excluindo}
              >
                {t("Cancelar")}
              </Button>
              <Button
                type="button"
                className="w-full sm:w-auto"
                onClick={() => void salvarEdicao()}
                disabled={salvandoEdicao || excluindo}
                loading={salvandoEdicao}
                data-testid="salvar-edicao"
              >
                {t(salvandoEdicao ? "Salvando…" : "Salvar alterações")}
              </Button>
            </div>
          </SheetFooter>
        </SheetContent>
      </Sheet>

      <AlertDialog
        open={dialogoDescarte !== null}
        onOpenChange={(aberto) => {
          if (!aberto) setDialogoDescarte(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("Descartar alterações?")}</AlertDialogTitle>
            <AlertDialogDescription>
              {t("As alterações que você digitou não foram salvas.")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("Continuar editando")}</AlertDialogCancel>
            <AlertDialogAction
              className={buttonVariants({ variant: "destructive" })}
              onClick={(e) => {
                e.preventDefault();
                const qual = dialogoDescarte;
                setDialogoDescarte(null);
                if (qual) fecharAgora(qual);
              }}
            >
              {t("Descartar")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog
        open={excluindoDialogo}
        onOpenChange={(aberto) => {
          if (!aberto && !excluindo) setExcluindoDialogo(false);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("Excluir este produto?")}</AlertDialogTitle>
            <AlertDialogDescription>
              {editando
                ? t(`${editando.nome} sai do catálogo. Isso não pode ser desfeito.`)
                : ""}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={excluindo}>{t("Cancelar")}</AlertDialogCancel>
            <AlertDialogAction
              disabled={excluindo}
              className={buttonVariants({ variant: "destructive" })}
              onClick={(e) => {
                e.preventDefault();
                void excluirProduto();
              }}
            >
              {t(excluindo ? "Excluindo…" : "Excluir produto")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );

  if (esconderCabecalho) {
    return <div data-testid="tela-produtos">{corpo}</div>;
  }

  return (
    <div className="mx-auto w-full max-w-6xl space-y-4 p-4 sm:p-6" data-testid="tela-produtos">
      {cabecalho}
      {corpo}
    </div>
  );
}
