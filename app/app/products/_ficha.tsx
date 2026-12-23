"use client";

import * as React from "react";
import Link from "next/link";
import { Copy } from "lucide-react";

import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Field, FormErrorSummary } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import { useT } from "@/hooks/i18n/useT";
import { copyToClipboard } from "@/lib/clipboard";
import type { Categoria } from "@/lib/schemas/precos";
import {
  conflitoCativsn90,
  MENSAGEM_CATIVSN_90,
  opcoesCativsn,
  ROTULO_MODO,
  type RtcModo,
} from "@/app/app/notas/_components/rtc-referencia";

/**
 * A FICHA DO PRODUTO — a mesma nos dois formulários (cadastro e edição).
 *
 * Uma coluna só, sem abas: os campos do dia a dia ficam visíveis em três
 * grupos (Identificação, Preço e estoque, Promoção e destaque) e o resto mora
 * no Accordion "Mais informações", com quatro blocos independentes fechados
 * por padrão. Os rótulos fiscais existentes são preservados nesta entrega.
 */

/** O que o formulário edita, tudo como texto (o parse é no envio). */
export interface Rascunho {
  ean: string;
  nome: string;
  marca: string;
  categoria: string;
  /** Moeda do preço de tabela. Hoje só BRL circula, mas o valor é o do produto. */
  moeda: string;
  preco: string;
  custo: string;
  quantidade: string;
  controla_estoque: boolean;
  ncm: string;
  unidade: string;
  multiplo: string;
  ipi: string;
  comissao: string;
  observacoes: string;
  pesoBruto: string;
  largura: string;
  altura: string;
  comprimento: string;
  caixaPeso: string;
  caixaLargura: string;
  caixaAltura: string;
  caixaComprimento: string;
  /** Cores separadas por vírgula ("azul, verde") — a tela mostra em chips. */
  cores: string;
  /** Tamanhos separados por vírgula ("500 ml, 1 L"). */
  tamanhos: string;
  destaque: boolean;
  emPromocao: boolean;
  precoPromocional: string;
  promocaoAte: string;
  /** RTC/IBS-CBS do item — vazio = herda o padrão da empresa. */
  rtcCst: string;
  rtcCclassTrib: string;
  rtcCativsn: string;
  rtcPRedIbs: string;
  rtcPRedCbs: string;
}

/** O padrão da empresa que o produto herda quando o campo do item está vazio. */
export interface PadraoRtcEmpresa {
  modo: RtcModo | null;
  cst: string | null;
  cclassTrib: string | null;
  cativsn: string | null;
}

/** Status do produto na mesma régua do servidor (GET /fiscal-rtc/prontidao). */
export interface StatusRtcProduto {
  completo: boolean;
  pendencias: Array<{ campo: string; motivo: string }>;
}

export type BlocoAvancado = "fiscais" | "comissao" | "peso" | "variacoes";

export type CampoDoProduto =
  | "nome"
  | "ean"
  | "categoria"
  | "unidade"
  | "marca"
  | "preco"
  | "custo"
  | "quantidade"
  | "multiplo"
  | "precoPromocional"
  | "promocaoAte"
  | "ncm"
  | "ipi"
  | "rtcCst"
  | "rtcCclassTrib"
  | "rtcCativsn"
  | "rtcPRedIbs"
  | "rtcPRedCbs"
  | "comissao"
  | "observacoes"
  | "moeda"
  | "pesoBruto"
  | "largura"
  | "altura"
  | "comprimento"
  | "caixaPeso"
  | "caixaLargura"
  | "caixaAltura"
  | "caixaComprimento"
  | "cores"
  | "tamanhos";

export type ErrosDoProduto = Partial<Record<CampoDoProduto, string>>;

export interface CampoDeErroInfo {
  campo: CampoDoProduto;
  sufixo: string;
  rotulo: string;
  bloco?: BlocoAvancado;
}

/** Ordem de leitura da ficha — também é a ordem do resumo e do foco. */
export const CAMPOS_DO_PRODUTO: CampoDeErroInfo[] = [
  { campo: "nome", sufixo: "nome", rotulo: "Nome do produto" },
  { campo: "ean", sufixo: "ean", rotulo: "Código de barras (EAN)" },
  { campo: "categoria", sufixo: "categoria", rotulo: "Categoria" },
  { campo: "unidade", sufixo: "unidade", rotulo: "Unidade de medida" },
  { campo: "marca", sufixo: "marca", rotulo: "Marca" },
  { campo: "preco", sufixo: "preco", rotulo: "Preço de venda" },
  { campo: "custo", sufixo: "custo", rotulo: "Custo" },
  { campo: "quantidade", sufixo: "quantidade", rotulo: "Estoque" },
  { campo: "multiplo", sufixo: "multiplo", rotulo: "Venda em múltiplos de" },
  { campo: "precoPromocional", sufixo: "preco-promocional", rotulo: "Preço promocional" },
  { campo: "promocaoAte", sufixo: "promocao-ate", rotulo: "Válido até" },
  { campo: "ncm", sufixo: "ncm", rotulo: "NCM", bloco: "fiscais" },
  { campo: "ipi", sufixo: "ipi", rotulo: "IPI (%)", bloco: "fiscais" },
  { campo: "rtcCst", sufixo: "rtc-cst", rotulo: "CST IBS/CBS do item", bloco: "fiscais" },
  { campo: "rtcCclassTrib", sufixo: "rtc-cclass-trib", rotulo: "cClassTrib IBS/CBS do item", bloco: "fiscais" },
  { campo: "rtcCativsn", sufixo: "rtc-cativsn", rotulo: "cAtivSN do item", bloco: "fiscais" },
  { campo: "rtcPRedIbs", sufixo: "rtc-p-red-ibs", rotulo: "Redução do IBS (%)", bloco: "fiscais" },
  { campo: "rtcPRedCbs", sufixo: "rtc-p-red-cbs", rotulo: "Redução da CBS (%)", bloco: "fiscais" },
  { campo: "comissao", sufixo: "comissao", rotulo: "Comissão (%)", bloco: "comissao" },
  { campo: "observacoes", sufixo: "observacoes", rotulo: "Observações", bloco: "comissao" },
  { campo: "moeda", sufixo: "moeda", rotulo: "Moeda", bloco: "comissao" },
  { campo: "pesoBruto", sufixo: "peso-bruto", rotulo: "Peso bruto (kg)", bloco: "peso" },
  { campo: "largura", sufixo: "largura", rotulo: "Largura (cm)", bloco: "peso" },
  { campo: "altura", sufixo: "altura", rotulo: "Altura (cm)", bloco: "peso" },
  { campo: "comprimento", sufixo: "comprimento", rotulo: "Comprimento (cm)", bloco: "peso" },
  { campo: "caixaPeso", sufixo: "caixa-peso", rotulo: "Peso bruto da caixa (kg)", bloco: "peso" },
  { campo: "caixaLargura", sufixo: "caixa-largura", rotulo: "Largura da caixa (cm)", bloco: "peso" },
  { campo: "caixaAltura", sufixo: "caixa-altura", rotulo: "Altura da caixa (cm)", bloco: "peso" },
  { campo: "caixaComprimento", sufixo: "caixa-comprimento", rotulo: "Comprimento da caixa (cm)", bloco: "peso" },
  { campo: "cores", sufixo: "cores", rotulo: "Cores", bloco: "variacoes" },
  { campo: "tamanhos", sufixo: "tamanhos", rotulo: "Tamanhos", bloco: "variacoes" },
];

const CAMPOS_POR_CHAVE = new Map(CAMPOS_DO_PRODUTO.map((c) => [c.campo, c]));

export function idDoCampo(prefixo: "produto" | "editar", campo: CampoDoProduto): string {
  const info = CAMPOS_POR_CHAVE.get(campo);
  return `${prefixo}-${info?.sufixo ?? campo}`;
}

export function camposComErro(erros: ErrosDoProduto | undefined): CampoDeErroInfo[] {
  if (!erros) return [];
  return CAMPOS_DO_PRODUTO.filter((c) => Boolean(erros[c.campo]));
}

export const RASCUNHO_VAZIO: Rascunho = {
  ean: "",
  nome: "",
  marca: "",
  categoria: "",
  moeda: "BRL",
  preco: "",
  custo: "",
  quantidade: "0",
  controla_estoque: true,
  ncm: "",
  unidade: "",
  multiplo: "1",
  ipi: "",
  comissao: "",
  observacoes: "",
  pesoBruto: "",
  largura: "",
  altura: "",
  comprimento: "",
  caixaPeso: "",
  caixaLargura: "",
  caixaAltura: "",
  caixaComprimento: "",
  cores: "",
  tamanhos: "",
  destaque: false,
  emPromocao: false,
  precoPromocional: "",
  promocaoAte: "",
  rtcCst: "",
  rtcCclassTrib: "",
  rtcCativsn: "",
  rtcPRedIbs: "",
  rtcPRedCbs: "",
};

/** Vírgula (ou ponto e vírgula) separa; espaço nas pontas e vazio saem. */
export function listaDeTexto(texto: string): string[] {
  return [
    ...new Set(
      texto
        .split(/[,;]/)
        .map((v) => v.trim())
        .filter((v) => v !== ""),
    ),
  ];
}

/** O inverso: array → "azul, verde", para o campo de edição. */
export function textoDeLista(valores: string[] | undefined): string {
  return (valores ?? []).join(", ");
}

const VAZIO_ERROS: ErrosDoProduto = {};

function CampoDeTexto({
  id,
  rotulo,
  valor,
  onChange,
  erro,
  descricao,
  placeholder,
  tipo = "text",
  inputMode,
  obrigatorio,
}: {
  id: string;
  rotulo: string;
  valor: string;
  onChange: (v: string) => void;
  erro?: string;
  descricao?: React.ReactNode;
  placeholder?: string;
  tipo?: string;
  inputMode?: React.HTMLAttributes<HTMLInputElement>["inputMode"];
  obrigatorio?: boolean;
}) {
  return (
    <Field
      id={id}
      label={rotulo}
      description={descricao}
      error={erro}
      required={obrigatorio}
    >
      <Input
        id={id}
        data-testid={id}
        type={tipo}
        inputMode={inputMode}
        value={valor}
        placeholder={placeholder}
        onChange={(e) => onChange(e.target.value)}
      />
    </Field>
  );
}

export function FichaDoProduto({
  prefixo,
  rascunho,
  setRascunho,
  categorias,
  aoMudarNome,
  aoMudarNcm,
  badgeNcm,
  fotoSlot,
  padraoRtc,
  statusRtc,
  erros = VAZIO_ERROS,
  codigo,
}: {
  /** `produto` no cadastro, `editar` na edição — é o prefixo dos `data-testid`. */
  prefixo: "produto" | "editar";
  rascunho: Rascunho;
  setRascunho: React.Dispatch<React.SetStateAction<Rascunho>>;
  categorias: Categoria[];
  aoMudarNome: (nome: string) => void;
  aoMudarNcm: (ncm: string) => void;
  /** O selo "NCM sugerido — confira" que a busca de NCM produz (pode ser null). */
  badgeNcm: React.ReactNode;
  /** A coluna da foto (o mesmo componente da lista, com upload). */
  fotoSlot?: React.ReactNode;
  /** Padrão RTC da empresa (GET /fiscal-settings) — o que o item herda. */
  padraoRtc?: PadraoRtcEmpresa | null;
  /** Completude do produto na régua do servidor (GET /fiscal-rtc/prontidao). */
  statusRtc?: StatusRtcProduto | null;
  /** Erros da validação local ou do servidor, por campo. */
  erros?: ErrosDoProduto;
  /** Código gerado/legado, somente leitura na edição. */
  codigo?: string | null;
}) {
  const t = useT();
  const rootRef = React.useRef<HTMLDivElement>(null);
  const opcoesCativ = React.useMemo(() => opcoesCativsn(), []);
  const cclassEfetivo = rascunho.rtcCclassTrib.trim() || padraoRtc?.cclassTrib || "";
  const ncmSoDigitos = rascunho.ncm.replace(/\D/g, "");
  const avisoCativsn90 = conflitoCativsn90(rascunho.rtcCativsn, cclassEfetivo);
  const padraoModo = padraoRtc?.modo ?? null;
  const textoPadrao = (valor: string | null | undefined) =>
    valor && valor.trim() !== "" ? valor : t("não definido");

  const pesoPreenchido = [
    rascunho.pesoBruto,
    rascunho.largura,
    rascunho.altura,
    rascunho.comprimento,
    rascunho.caixaPeso,
    rascunho.caixaLargura,
    rascunho.caixaAltura,
    rascunho.caixaComprimento,
  ].some((v) => v.trim() !== "");

  const [abertos, setAbertos] = React.useState<string[]>(() => {
    if (prefixo !== "editar") return [];
    const iniciais: BlocoAvancado[] = [];
    if (
      rascunho.ncm.trim() ||
      rascunho.ipi.trim() ||
      rascunho.rtcCst.trim() ||
      rascunho.rtcCclassTrib.trim() ||
      rascunho.rtcCativsn.trim() ||
      rascunho.rtcPRedIbs.trim() ||
      rascunho.rtcPRedCbs.trim() ||
      statusRtc?.completo === false
    ) {
      iniciais.push("fiscais");
    }
    if (
      rascunho.comissao.trim() ||
      rascunho.observacoes.trim() ||
      (rascunho.moeda && rascunho.moeda !== "BRL")
    ) {
      iniciais.push("comissao");
    }
    if (pesoPreenchido) iniciais.push("peso");
    if (listaDeTexto(rascunho.cores).length > 0 || listaDeTexto(rascunho.tamanhos).length > 0) {
      iniciais.push("variacoes");
    }
    return iniciais;
  });

  /**
   * A prontidão RTC chega depois do primeiro render (fetch do cliente):
   * Dados fiscais abre só quando há pendência real (`completo === false`),
   * não em todo produto ativo sem dado fiscal.
   */
  React.useEffect(() => {
    if (prefixo !== "editar" || statusRtc?.completo !== false) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- abre o bloco quando a pendência real chega do fetch
    setAbertos((atuais) =>
      atuais.includes("fiscais") ? atuais : [...atuais, "fiscais"],
    );
  }, [prefixo, statusRtc?.completo]);

  /** Erro em bloco fechado abre o bloco; o foco vai ao primeiro inválido. */
  React.useEffect(() => {
    const comErro = camposComErro(erros);
    if (comErro.length === 0) return;
    const blocos = [
      ...new Set(comErro.map((c) => c.bloco).filter((b): b is BlocoAvancado => Boolean(b))),
    ];
    if (blocos.length > 0) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- erro em bloco fechado precisa abrir o bloco antes do foco
      setAbertos((atuais) => {
        const novos = blocos.filter((b) => !atuais.includes(b));
        return novos.length > 0 ? [...atuais, ...novos] : atuais;
      });
    }
    const timer = window.setTimeout(() => {
      for (const item of comErro) {
        const el = document.getElementById(idDoCampo(prefixo, item.campo));
        if (el) {
          el.focus();
          if (typeof el.scrollIntoView === "function") {
            el.scrollIntoView({ block: "nearest" });
          }
          break;
        }
      }
    }, 60);
    return () => window.clearTimeout(timer);
  }, [erros, prefixo]);

  const itensComErro = camposComErro(erros).map((c) => ({
    id: idDoCampo(prefixo, c.campo),
    label: t(c.rotulo),
    message: erros[c.campo] ?? "",
  }));

  /** Categoria é lista, não texto: o Mercos oferece as que a loja cadastrou. */
  const nomesDeCategoria = React.useMemo(() => {
    const nomes = categorias.map((c) => c.nome);
    if (rascunho.categoria && !nomes.includes(rascunho.categoria)) {
      nomes.push(rascunho.categoria);
    }
    return nomes;
  }, [categorias, rascunho.categoria]);

  const cores = listaDeTexto(rascunho.cores);
  const tamanhos = listaDeTexto(rascunho.tamanhos);

  const resumoFiscais = rascunho.ncm.trim() ? `NCM ${rascunho.ncm.trim()}` : "";
  const resumoComissao = [
    rascunho.comissao.trim() ? `${t("Comissão")} ${rascunho.comissao.trim()}%` : "",
    rascunho.observacoes.trim() ? t("Com observações") : "",
  ]
    .filter(Boolean)
    .join(" · ");
  const resumoPeso = pesoPreenchido ? t("Peso e dimensões informados") : "";
  const resumoVariacoes =
    cores.length > 0 || tamanhos.length > 0 ? t("Cores e tamanhos definidos") : "";

  async function copiarCodigo() {
    if (!codigo) return;
    await copyToClipboard(codigo);
  }

  return (
    <div ref={rootRef} className="space-y-6" data-testid={`${prefixo}-ficha`}>
      {itensComErro.length > 1 ? (
        <div data-testid={`${prefixo}-form-error-summary`}>
          <FormErrorSummary
            id={`${prefixo}-form-error-summary-lista`}
            title={t("Corrija os campos destacados para salvar o produto.")}
            errors={itensComErro}
          />
        </div>
      ) : null}

      <section className="space-y-4" aria-labelledby={`${prefixo}-secao-identificacao`}>
        <h3 id={`${prefixo}-secao-identificacao`} className="text-base font-semibold text-text">
          {t("Identificação")}
        </h3>

        {prefixo === "editar" && codigo ? (
          <div className="space-y-1.5">
            <p className="text-sm font-medium text-text">{t("Código do produto")}</p>
            <div className="flex min-h-11 items-center gap-2 rounded-lg border border-border bg-surface-elevated px-3 py-2 lg:min-h-10">
              <code
                className="min-w-0 flex-1 select-all break-all font-mono text-sm text-text"
                data-testid={`${prefixo}-codigo`}
              >
                {codigo}
              </code>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                onClick={() => void copiarCodigo()}
                aria-label={t("Copiar código")}
                title={t("Copiar código")}
              >
                <Copy aria-hidden="true" />
              </Button>
            </div>
            <p className="text-xs text-muted-foreground">
              {t("Gerado automaticamente. Não pode ser alterado.")}
            </p>
          </div>
        ) : (
          <p className="text-xs text-muted-foreground">
            {t("O código do produto é gerado automaticamente ao salvar.")}
          </p>
        )}

        <div className="grid gap-4 sm:grid-cols-[104px_minmax(0,1fr)]">
          <div className="space-y-1.5">
            <span className="text-sm font-medium text-text">{t("Foto")}</span>
            <div className="flex min-h-24 w-20 items-center justify-center rounded-lg border bg-muted/30 p-2">
              {fotoSlot ?? (
                <span className="px-2 text-center text-[12px] text-muted-foreground">
                  {t("salve para enviar")}
                </span>
              )}
            </div>
          </div>
          <div className="space-y-4">
            <CampoDeTexto
              id={`${prefixo}-nome`}
              rotulo={t("Nome do produto")}
              obrigatorio
              valor={rascunho.nome}
              onChange={aoMudarNome}
              erro={erros.nome}
              placeholder={t("Ex.: Água sanitária 5 L")}
            />
            <CampoDeTexto
              id={`${prefixo}-ean`}
              rotulo={t("Código de barras (EAN)")}
              valor={rascunho.ean}
              onChange={(v) => setRascunho((r) => ({ ...r, ean: v }))}
              erro={erros.ean}
              inputMode="numeric"
              placeholder={t("Opcional. Ex.: 7891234567895")}
              descricao={t("Aceita GTIN-8, 12, 13 ou 14. O último dígito é conferido automaticamente.")}
            />
          </div>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <Field
            id={`${prefixo}-categoria`}
            label={t("Categoria")}
            error={erros.categoria}
            description={
              categorias.length === 0 ? (
                <>
                  {t("Nenhuma categoria cadastrada ainda.")}{" "}
                  <Link
                    href="/app/products?config=categorias"
                    className="underline underline-offset-2 hover:text-text"
                  >
                    {t("Categorias e tabelas")}
                  </Link>
                </>
              ) : undefined
            }
          >
            <NativeSelect
              id={`${prefixo}-categoria`}
              data-testid={`${prefixo}-categoria`}
              value={rascunho.categoria}
              onChange={(e) => setRascunho((r) => ({ ...r, categoria: e.target.value }))}
            >
              <option value="">{t("Sem categoria")}</option>
              {nomesDeCategoria.map((nome) => (
                <option key={nome} value={nome}>
                  {nome}
                </option>
              ))}
            </NativeSelect>
          </Field>
          <CampoDeTexto
            id={`${prefixo}-unidade`}
            rotulo={t("Unidade de medida")}
            valor={rascunho.unidade}
            onChange={(v) => setRascunho((r) => ({ ...r, unidade: v }))}
            erro={erros.unidade}
            placeholder={t("Ex.: Un, Kg, Cx")}
          />
          <CampoDeTexto
            id={`${prefixo}-marca`}
            rotulo={t("Marca")}
            valor={rascunho.marca}
            onChange={(v) => setRascunho((r) => ({ ...r, marca: v }))}
            erro={erros.marca}
            placeholder={t("Opcional")}
          />
        </div>
      </section>

      <section className="space-y-4" aria-labelledby={`${prefixo}-secao-preco`}>
        <h3 id={`${prefixo}-secao-preco`} className="text-base font-semibold text-text">
          {t("Preço e estoque")}
        </h3>
        <div className="grid gap-4 sm:grid-cols-2">
          <CampoDeTexto
            id={`${prefixo}-preco`}
            rotulo={t("Preço de venda")}
            obrigatorio
            valor={rascunho.preco}
            onChange={(v) => setRascunho((r) => ({ ...r, preco: v }))}
            erro={erros.preco}
            inputMode="decimal"
            placeholder="0,00"
            descricao={t("Preço que o cliente paga.")}
          />
          <CampoDeTexto
            id={`${prefixo}-custo`}
            rotulo={t("Custo")}
            valor={rascunho.custo}
            onChange={(v) => setRascunho((r) => ({ ...r, custo: v }))}
            erro={erros.custo}
            inputMode="decimal"
            placeholder="0,00"
            descricao={t("Opcional. Quanto você paga pelo produto.")}
          />
          <CampoDeTexto
            id={`${prefixo}-quantidade`}
            rotulo={t("Estoque")}
            valor={rascunho.quantidade}
            onChange={(v) => setRascunho((r) => ({ ...r, quantidade: v }))}
            erro={erros.quantidade}
            inputMode="numeric"
            descricao={t("Quantidade disponível hoje.")}
          />
          <div className="space-y-1.5">
            <Checkbox
              id={`${prefixo}-controla-estoque`}
              data-testid={`${prefixo}-controla-estoque`}
              label={t("Controlar estoque deste produto")}
              checked={rascunho.controla_estoque}
              onChange={(e) =>
                setRascunho((r) => ({ ...r, controla_estoque: e.target.checked }))
              }
              wrapperClassName="py-1"
            />
          </div>
          <CampoDeTexto
            id={`${prefixo}-multiplo`}
            rotulo={t("Venda em múltiplos de")}
            valor={rascunho.multiplo}
            onChange={(v) => setRascunho((r) => ({ ...r, multiplo: v }))}
            erro={erros.multiplo}
            inputMode="numeric"
            placeholder="1"
            descricao={t(
              "Use 1 para vender unidade por unidade. Use 6, por exemplo, para vender só em caixas de 6.",
            )}
          />
        </div>
      </section>

      <section className="space-y-4" aria-labelledby={`${prefixo}-secao-promocao`}>
        <h3 id={`${prefixo}-secao-promocao`} className="text-base font-semibold text-text">
          {t("Promoção e destaque")}
        </h3>
        <div className="space-y-3 rounded-xl border border-border p-3">
          <div className="space-y-1">
            <Checkbox
              id={`${prefixo}-destaque`}
              data-testid={`${prefixo}-destaque`}
              label={t("Destacar produto")}
              checked={rascunho.destaque}
              onChange={(e) => setRascunho((r) => ({ ...r, destaque: e.target.checked }))}
              wrapperClassName="py-1"
            />
            <p className="text-xs text-muted-foreground">{t("Aparece na aba Destaques.")}</p>
          </div>
          <div className="space-y-3">
            <Checkbox
              id={`${prefixo}-em-promocao`}
              data-testid={`${prefixo}-em-promocao`}
              label={t("Preço promocional")}
              checked={rascunho.emPromocao}
              onChange={(e) =>
                setRascunho((r) => ({ ...r, emPromocao: e.target.checked }))
              }
              wrapperClassName="py-1"
            />
            {rascunho.emPromocao ? (
              <div className="grid gap-4 sm:grid-cols-2">
                <CampoDeTexto
                  id={`${prefixo}-preco-promocional`}
                  rotulo={t("Preço promocional")}
                  valor={rascunho.precoPromocional}
                  onChange={(v) => setRascunho((r) => ({ ...r, precoPromocional: v }))}
                  erro={erros.precoPromocional}
                  inputMode="decimal"
                  placeholder="0,00"
                />
                <CampoDeTexto
                  id={`${prefixo}-promocao-ate`}
                  rotulo={t("Válido até")}
                  valor={rascunho.promocaoAte}
                  onChange={(v) => setRascunho((r) => ({ ...r, promocaoAte: v }))}
                  erro={erros.promocaoAte}
                  tipo="date"
                  descricao={t("Deixe em branco para não ter data de fim.")}
                />
              </div>
            ) : null}
          </div>
        </div>
      </section>

      <section
        className="space-y-2"
        aria-labelledby={`${prefixo}-secao-mais-informacoes`}
        data-testid={`${prefixo}-mais-informacoes`}
      >
        <div className="space-y-1">
          <h3 id={`${prefixo}-secao-mais-informacoes`} className="text-base font-semibold text-text">
            {t("Mais informações")}
          </h3>
          <p className="text-xs text-muted-foreground">
            {t(
              "Abra só o bloco que precisar: dados fiscais, comissão e observações, peso e dimensões ou variações.",
            )}
          </p>
        </div>

        <Accordion
          type="multiple"
          value={abertos}
          onValueChange={setAbertos}
          className="rounded-xl border border-border px-4"
        >
          <AccordionItem value="fiscais">
            <AccordionTrigger data-testid={`${prefixo}-bloco-fiscais`}>
              <span className="flex min-w-0 flex-col items-start gap-0.5">
                <span>{t("Dados fiscais")}</span>
                {resumoFiscais ? (
                  <span className="text-xs font-normal text-muted-foreground">{resumoFiscais}</span>
                ) : null}
                {badgeNcm ? (
                  <span className="text-xs font-medium text-accent-ink">{badgeNcm}</span>
                ) : null}
              </span>
            </AccordionTrigger>
            <AccordionContent className="space-y-4">
              <p className="text-xs text-muted-foreground">
                {t("Preencha com o contador. O NCM é usado na nota fiscal.")}
              </p>
              <div className="grid gap-4 sm:grid-cols-2">
                <CampoDeTexto
                  id={`${prefixo}-ncm`}
                  rotulo={t("NCM")}
                  valor={rascunho.ncm}
                  onChange={aoMudarNcm}
                  erro={erros.ncm}
                  inputMode="numeric"
                  placeholder="8 dígitos"
                  descricao={t("8 dígitos. Ao digitar o nome, tentamos sugerir.")}
                />
                <CampoDeTexto
                  id={`${prefixo}-ipi`}
                  rotulo={t("IPI (%)")}
                  valor={rascunho.ipi}
                  onChange={(v) => setRascunho((r) => ({ ...r, ipi: v }))}
                  erro={erros.ipi}
                  inputMode="decimal"
                  placeholder="0,00"
                />
              </div>

              <div
                data-testid={`${prefixo}-rtc-heranca`}
                className="rounded-lg border border-border bg-surface/60 p-3 text-xs text-muted-foreground"
              >
                <p className="font-medium text-text">
                  {t("Herda o padrão da empresa:")} cAtivSN {textoPadrao(padraoRtc?.cativsn)} · CST{" "}
                  {textoPadrao(padraoRtc?.cst)} · cClassTrib {textoPadrao(padraoRtc?.cclassTrib)} ·{" "}
                  {t("modo")} {t(ROTULO_MODO[padraoModo ?? ""])}
                </p>
                <p className="mt-1">
                  {t(
                    "Campo vazio no item herda o padrão da empresa; o item preenchido vence o padrão.",
                  )}
                </p>
              </div>

              {statusRtc ? (
                <div
                  data-testid={`${prefixo}-rtc-status`}
                  role="status"
                  className={
                    statusRtc.completo
                      ? "rounded-lg border border-success/30 bg-success-bg p-3 text-sm text-success-fg"
                      : "rounded-lg border border-warning/40 bg-warning-bg p-3 text-sm text-warning-fg"
                  }
                >
                  {statusRtc.completo ? (
                    <p className="font-medium">{t("RTC/IBS-CBS: completo para este produto.")}</p>
                  ) : (
                    <>
                      <p className="font-medium">
                        {t("RTC/IBS-CBS: produto com pendência para ativar.")}
                      </p>
                      <ul className="mt-1 list-disc space-y-0.5 pl-5 text-xs">
                        {statusRtc.pendencias.map((p) => (
                          <li key={`${p.campo}-${p.motivo}`}>{p.motivo}</li>
                        ))}
                      </ul>
                    </>
                  )}
                </div>
              ) : null}

              <div className="grid gap-4 sm:grid-cols-2">
                <CampoDeTexto
                  id={`${prefixo}-rtc-cst`}
                  rotulo={t("CST IBS/CBS do item")}
                  valor={rascunho.rtcCst}
                  onChange={(v) =>
                    setRascunho((r) => ({
                      ...r,
                      rtcCst: v.replace(/\D/g, "").slice(0, 3),
                    }))
                  }
                  erro={erros.rtcCst}
                  inputMode="numeric"
                  placeholder={t("Herda o padrão (3 dígitos)")}
                  descricao={t("Vazio = herda o padrão da empresa.")}
                />
                <CampoDeTexto
                  id={`${prefixo}-rtc-cclass-trib`}
                  rotulo={t("cClassTrib IBS/CBS do item")}
                  valor={rascunho.rtcCclassTrib}
                  onChange={(v) =>
                    setRascunho((r) => ({
                      ...r,
                      rtcCclassTrib: v.replace(/\D/g, "").slice(0, 6),
                    }))
                  }
                  erro={erros.rtcCclassTrib}
                  inputMode="numeric"
                  placeholder={t("Herda o padrão (6 dígitos)")}
                  descricao={t("Vazio = herda o padrão; os 3 primeiros dígitos precisam ser o CST.")}
                />
              </div>

              <Field
                id={`${prefixo}-rtc-cativsn`}
                label={t("cAtivSN do item")}
                error={erros.rtcCativsn}
                description={t(
                  "Opcional: o item com cAtivSN próprio vence o padrão da empresa. A lista traz mercadoria (01 a 04) e não tributável (90).",
                )}
              >
                <NativeSelect
                  id={`${prefixo}-rtc-cativsn`}
                  data-testid={`${prefixo}-rtc-cativsn`}
                  value={rascunho.rtcCativsn}
                  onChange={(e) =>
                    setRascunho((r) => ({ ...r, rtcCativsn: e.target.value }))
                  }
                >
                  <option value="">
                    {`${t("Herda o padrão da empresa")} (${
                      padraoRtc?.cativsn ? padraoRtc.cativsn : t("não definido")
                    })`}
                  </option>
                  {opcoesCativ.map((opcao) => (
                    <option key={opcao.valor} value={opcao.valor}>
                      {opcao.rotulo}
                    </option>
                  ))}
                </NativeSelect>
              </Field>

              {avisoCativsn90 ? (
                <p
                  role="alert"
                  data-testid={`${prefixo}-rtc-aviso-cativsn-90`}
                  className="rounded-lg border border-error/40 bg-error-bg p-3 text-xs text-error-fg"
                >
                  {t(MENSAGEM_CATIVSN_90)}
                </p>
              ) : null}

              {padraoModo === "regular" ? (
                <div className="grid gap-4 sm:grid-cols-2">
                  <CampoDeTexto
                    id={`${prefixo}-rtc-p-red-ibs`}
                    rotulo={t("Redução do IBS (%)")}
                    valor={rascunho.rtcPRedIbs}
                    onChange={(v) => setRascunho((r) => ({ ...r, rtcPRedIbs: v }))}
                    erro={erros.rtcPRedIbs}
                    inputMode="decimal"
                    placeholder="0 a 99,99"
                  />
                  <CampoDeTexto
                    id={`${prefixo}-rtc-p-red-cbs`}
                    rotulo={t("Redução da CBS (%)")}
                    valor={rascunho.rtcPRedCbs}
                    onChange={(v) => setRascunho((r) => ({ ...r, rtcPRedCbs: v }))}
                    erro={erros.rtcPRedCbs}
                    inputMode="decimal"
                    placeholder="0 a 99,99"
                  />
                </div>
              ) : (
                <p
                  data-testid={`${prefixo}-rtc-reducao-aviso`}
                  className="rounded-lg border border-border bg-surface/60 p-2.5 text-xs text-muted-foreground"
                >
                  {t(
                    "A redução de IBS/CBS (%) só se aplica no regime regular. No Simples puro não há redutor de 60% nem gRed.",
                  )}
                </p>
              )}

              <p className="rounded-lg border border-border bg-surface/60 p-2.5 text-xs text-muted-foreground">
                {t(
                  "No Simples puro, o item com CST 200 / cClassTrib 200035 usa o mesmo par cheio de alíquota do 000001 (alíquota efetiva do DAS × partilha), sem redução de 60% e sem gRed.",
                )}
              </p>

              {ncmSoDigitos === "96190000" ? (
                <p
                  role="status"
                  data-testid={`${prefixo}-rtc-aviso-ncm-9619`}
                  className="rounded-lg border border-warning/40 bg-warning-bg p-3 text-xs text-warning-fg"
                >
                  {t(
                    "NCM 9619.00.00: o enquadramento depende da descrição — fraldas e artigos higiênicos usam 200035; absorventes e tampões usam 200013 (a confirmar pela contadora). A classificação atual não é alterada automaticamente; revise manualmente.",
                  )}
                </p>
              ) : null}
            </AccordionContent>
          </AccordionItem>

          <AccordionItem value="comissao">
            <AccordionTrigger data-testid={`${prefixo}-bloco-comissao`}>
              <span className="flex min-w-0 flex-col items-start gap-0.5">
                <span>{t("Comissão e observações")}</span>
                {resumoComissao ? (
                  <span className="text-xs font-normal text-muted-foreground">{resumoComissao}</span>
                ) : null}
              </span>
            </AccordionTrigger>
            <AccordionContent className="space-y-4">
              <div className="grid gap-4 sm:grid-cols-2">
                <CampoDeTexto
                  id={`${prefixo}-comissao`}
                  rotulo={t("Comissão (%)")}
                  valor={rascunho.comissao}
                  onChange={(v) => setRascunho((r) => ({ ...r, comissao: v }))}
                  erro={erros.comissao}
                  inputMode="decimal"
                  placeholder="0,00"
                />
                {rascunho.moeda && rascunho.moeda !== "BRL" ? (
                  <Field id={`${prefixo}-moeda`} label={t("Moeda")} error={erros.moeda}>
                    <NativeSelect
                      id={`${prefixo}-moeda`}
                      data-testid={`${prefixo}-moeda`}
                      value={rascunho.moeda}
                      onChange={(e) => setRascunho((r) => ({ ...r, moeda: e.target.value }))}
                    >
                      <option value="BRL">R$ (BRL)</option>
                      <option value={rascunho.moeda}>{rascunho.moeda}</option>
                    </NativeSelect>
                  </Field>
                ) : null}
              </div>
              <Field
                id={`${prefixo}-observacoes`}
                label={t("Observações")}
                error={erros.observacoes}
              >
                <Textarea
                  id={`${prefixo}-observacoes`}
                  data-testid={`${prefixo}-observacoes`}
                  value={rascunho.observacoes}
                  onChange={(e) => setRascunho((r) => ({ ...r, observacoes: e.target.value }))}
                  placeholder={t("Descreva informações adicionais deste produto")}
                />
              </Field>
            </AccordionContent>
          </AccordionItem>

          <AccordionItem value="peso">
            <AccordionTrigger data-testid={`${prefixo}-bloco-peso`}>
              <span className="flex min-w-0 flex-col items-start gap-0.5">
                <span>{t("Peso e dimensões")}</span>
                {resumoPeso ? (
                  <span className="text-xs font-normal text-muted-foreground">{resumoPeso}</span>
                ) : null}
              </span>
            </AccordionTrigger>
            <AccordionContent className="space-y-5">
              <fieldset className="space-y-3">
                <legend className="text-sm font-medium text-text">
                  {t("Peso e dimensões unitárias")}
                </legend>
                <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                  <CampoDeTexto
                    id={`${prefixo}-peso-bruto`}
                    rotulo={t("Peso bruto (kg)")}
                    valor={rascunho.pesoBruto}
                    onChange={(v) => setRascunho((r) => ({ ...r, pesoBruto: v }))}
                    erro={erros.pesoBruto}
                    inputMode="decimal"
                  />
                  <CampoDeTexto
                    id={`${prefixo}-largura`}
                    rotulo={t("Largura (cm)")}
                    valor={rascunho.largura}
                    onChange={(v) => setRascunho((r) => ({ ...r, largura: v }))}
                    erro={erros.largura}
                    inputMode="decimal"
                  />
                  <CampoDeTexto
                    id={`${prefixo}-altura`}
                    rotulo={t("Altura (cm)")}
                    valor={rascunho.altura}
                    onChange={(v) => setRascunho((r) => ({ ...r, altura: v }))}
                    erro={erros.altura}
                    inputMode="decimal"
                  />
                  <CampoDeTexto
                    id={`${prefixo}-comprimento`}
                    rotulo={t("Comprimento (cm)")}
                    valor={rascunho.comprimento}
                    onChange={(v) => setRascunho((r) => ({ ...r, comprimento: v }))}
                    erro={erros.comprimento}
                    inputMode="decimal"
                  />
                </div>
              </fieldset>
              <fieldset className="space-y-3">
                <legend className="text-sm font-medium text-text">
                  {t("Peso e dimensões da caixa master")}
                </legend>
                <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                  <CampoDeTexto
                    id={`${prefixo}-caixa-peso`}
                    rotulo={t("Peso bruto (kg)")}
                    valor={rascunho.caixaPeso}
                    onChange={(v) => setRascunho((r) => ({ ...r, caixaPeso: v }))}
                    erro={erros.caixaPeso}
                    inputMode="decimal"
                  />
                  <CampoDeTexto
                    id={`${prefixo}-caixa-largura`}
                    rotulo={t("Largura (cm)")}
                    valor={rascunho.caixaLargura}
                    onChange={(v) => setRascunho((r) => ({ ...r, caixaLargura: v }))}
                    erro={erros.caixaLargura}
                    inputMode="decimal"
                  />
                  <CampoDeTexto
                    id={`${prefixo}-caixa-altura`}
                    rotulo={t("Altura (cm)")}
                    valor={rascunho.caixaAltura}
                    onChange={(v) => setRascunho((r) => ({ ...r, caixaAltura: v }))}
                    erro={erros.caixaAltura}
                    inputMode="decimal"
                  />
                  <CampoDeTexto
                    id={`${prefixo}-caixa-comprimento`}
                    rotulo={t("Comprimento (cm)")}
                    valor={rascunho.caixaComprimento}
                    onChange={(v) => setRascunho((r) => ({ ...r, caixaComprimento: v }))}
                    erro={erros.caixaComprimento}
                    inputMode="decimal"
                  />
                </div>
              </fieldset>
            </AccordionContent>
          </AccordionItem>

          <AccordionItem value="variacoes">
            <AccordionTrigger data-testid={`${prefixo}-bloco-variacoes`}>
              <span className="flex min-w-0 flex-col items-start gap-0.5">
                <span>{t("Variações")}</span>
                {resumoVariacoes ? (
                  <span className="text-xs font-normal text-muted-foreground">{resumoVariacoes}</span>
                ) : null}
              </span>
            </AccordionTrigger>
            <AccordionContent className="space-y-4">
              <p className="text-xs text-muted-foreground">
                {t(
                  "Cores e tamanhos. Não gera um código por combinação: o produto continua sendo um só.",
                )}
              </p>
              <div className="grid gap-4 sm:grid-cols-2">
                <CampoDeTexto
                  id={`${prefixo}-cores`}
                  rotulo={t("Cores")}
                  valor={rascunho.cores}
                  onChange={(v) => setRascunho((r) => ({ ...r, cores: v }))}
                  erro={erros.cores}
                  placeholder={t("azul, verde, incolor")}
                />
                <CampoDeTexto
                  id={`${prefixo}-tamanhos`}
                  rotulo={t("Tamanhos")}
                  valor={rascunho.tamanhos}
                  onChange={(v) => setRascunho((r) => ({ ...r, tamanhos: v }))}
                  erro={erros.tamanhos}
                  placeholder={t("500 ml, 1 L, 5 L")}
                />
              </div>
              {cores.length > 0 || tamanhos.length > 0 ? (
                <div className="space-y-1.5">
                  {cores.length > 0 ? (
                    <p className="flex flex-wrap items-center gap-1 text-xs">
                      <span className="text-muted-foreground">{t("Cores:")}</span>
                      {cores.map((c) => (
                        <span key={c} className="rounded-full bg-muted px-2 py-0.5">
                          {c}
                        </span>
                      ))}
                    </p>
                  ) : null}
                  {tamanhos.length > 0 ? (
                    <p className="flex flex-wrap items-center gap-1 text-xs">
                      <span className="text-muted-foreground">{t("Tamanhos:")}</span>
                      {tamanhos.map((tam) => (
                        <span key={tam} className="rounded-full bg-muted px-2 py-0.5">
                          {tam}
                        </span>
                      ))}
                    </p>
                  ) : null}
                </div>
              ) : null}
            </AccordionContent>
          </AccordionItem>
        </Accordion>
      </section>
    </div>
  );
}
