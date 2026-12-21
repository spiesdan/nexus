"use client";

import * as React from "react";
import Link from "next/link";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useT } from "@/hooks/i18n/useT";
import {
  ArrowsOutSimple,
  CaretLeft,
  CaretRight,
  CheckCircle,
  Clock,
  List,
  MapPin,
  Warning,
} from "@/lib/ui/icons";
import { comoMoeda } from "@/lib/format/moeda";
import { fonteEhPontoConfirmado } from "@/lib/rotas/entradas";
import { cn } from "@/lib/utils";

import type { PontoParadaMapa } from "./_mapa-rota";

/**
 * BANCADA DE ROTA — LISTA E MAPA NA MESMA MESA.
 *
 * O problema que ela resolve: a rota era um mapa grande com painéis soltos
 * embaixo, e a parada selecionada no mapa não era a linha que a pessoa estava
 * lendo. Aqui a lista manda: clicar numa parada destaca o pino, clicar no pino
 * destaca a linha, e a mesma parada não aparece em dois lugares com nomes
 * diferentes.
 *
 * ## O que este componente NÃO decide
 *
 * Estado de publicação, versão da rota, precondição de motorista/veículo e
 * qualquer transição são do domínio — a bancada é apresentacional. Ela recebe
 * `paradas`, `resumo`, o `mapa` já montado (o chamador passa `<MapaRota …>`) e
 * um slot `acoes` para os botões da página. Nada aqui chama API.
 *
 * ## Responsivo
 *
 * Em `lg` são duas colunas: lista (320–420 px) e mapa. A lista pode ser
 * recolhida — o mapa ocupa a largura e a seleção continua. Em telas estreitas
 * há um seletor Lista/Mapa; o mapa fica montado (escondido por CSS) para não
 * perder enquadramento nem recriar o MapLibre a cada troca.
 */

/** Uma parada na bancada: o ponto do mapa + o que a lista mostra a mais. */
export interface ParadaDaBancada extends PontoParadaMapa {
  /** ETA até esta parada, já formatado pelo chamador ("14:20", "~35 min"). */
  etaTexto?: string | null;
  /** Por que não há ETA — só faz sentido quando `etaTexto` é nulo. */
  etaMotivo?: "sem_saida" | "nao_calculada" | null;
  /** Distância até esta parada, já formatada ("12,4 km"). */
  distanciaTexto?: string | null;
  /** Campos que faltam no endereço (servidor) — sem eles não há pino. */
  campos_faltando?: string[];
  /** Por que o endereço completo ainda não virou pino. */
  geo_motivo?: string | null;
  /** Fonte do pino: nominatim, entrada ou manual. */
  geo_fonte?: string | null;
}

/** De onde veio a distância/duração — o rótulo não pode fingir precisão. */
export type FonteDoCalculo = "ruas" | "aproximada" | "nao_calculada";

/**
 * O nome vem do cadastro e pode repetir a razão social depois do hífen
 * ("X - X."). A lista mostra uma vez; o `title` guarda o original.
 */
export function nomeDoClienteSemRepeticao(nome: string): string {
  const partes = nome.split(" - ");
  if (partes.length === 2) {
    const a = partes[0]?.trim() ?? "";
    const b = partes[1]?.trim() ?? "";
    const primeiro = a.replace(/\.$/, "").toLocaleLowerCase();
    const segundo = b.replace(/\.$/, "").toLocaleLowerCase();
    if (primeiro && primeiro === segundo) return a;
  }
  return nome;
}

/**
 * O rótulo da fonte do pino. "Porta" é o resultado final (entrada ou pino
 * manual); os nominatim de rua/bairro/cidade são aproximações e precisam dizer
 * isso — o operador não pode achar que a porta foi localizada.
 */
export function rotuloDaFonte(fonte: string | null | undefined): string | null {
  if (!fonte) return null;
  if (fonte === "nominatim:rua") return "Pino de rua";
  if (fonte === "nominatim:bairro") return "Pino de bairro";
  if (fonte === "nominatim:cidade") return "Pino de cidade";
  if (fonte.startsWith("aproximado:")) return "Pino aproximado";
  if (fonteEhPontoConfirmado(fonte)) return "Porta";
  return null;
}

export interface ResumoDaBancada {
  total: number;
  /** Paradas sem latitude/longitude: continuam na lista e fora do mapa. */
  semCoordenada: number;
  /** Paradas com pino de rua/bairro/cidade (precisão aproximada). */
  aproximadas: number;
  fonte: FonteDoCalculo;
  distanciaTexto?: string | null;
  duracaoTexto?: string | null;
  /** "Calculado há 5 min" — o chamador formata; aqui só se exibe. */
  atualizadoEmTexto?: string | null;
}

const TOM_DO_ESTADO: Record<
  PontoParadaMapa["estado"],
  { rotulo: string; variante: "neutral" | "info" | "warning" | "success" | "error" }
> = {
  pendente: { rotulo: "Pendente", variante: "neutral" },
  proxima: { rotulo: "Próxima", variante: "info" },
  atendimento: { rotulo: "Em atendimento", variante: "warning" },
  entregue: { rotulo: "Entregue", variante: "success" },
  problema: { rotulo: "Problema", variante: "error" },
};

const ROTULO_DO_ETA: Record<NonNullable<ParadaDaBancada["etaMotivo"]>, string> = {
  sem_saida: "sem horário de saída",
  nao_calculada: "rota não calculada",
};

/** O traço é o "sem valor" da origem: aqui ele não pode virar hora. */
function comEta(parada: ParadaDaBancada): boolean {
  return Boolean(parada.etaTexto && parada.etaTexto.trim() !== "" && parada.etaTexto !== "—");
}

/**
 * Piso da coluna do mapa no desktop: 20rem do mapa + a linha do GPS/estado.
 * É a altura MÍNIMA da coluna, não um teto — lista curta não espreme o mapa.
 */
const ALTURA_MINIMA_DA_COLUNA = 360;

const ROTULO_DA_FONTE: Record<FonteDoCalculo, string> = {
  ruas: "Rota pelas ruas",
  aproximada: "Ordem aproximada (linha reta)",
  nao_calculada: "Sem cálculo de rota",
};

export function BancadaRota({
  paradas,
  selecionada,
  aoSelecionar,
  aoFocarParada,
  resumo,
  mapa,
  acoes,
  vazio,
  aoMarcarEntrada,
}: {
  paradas: ParadaDaBancada[];
  selecionada: string | null;
  aoSelecionar: (chave: string) => void;
  /** Pede o foco no mapa mesmo quando a parada já está selecionada. */
  aoFocarParada?: (chave: string) => void;
  resumo: ResumoDaBancada;
  /** O mapa já montado pelo chamador (MapaRota), com a mesma seleção. */
  mapa: React.ReactNode;
  /** Botões da página (calcular, otimizar, publicar…). O estado é do domínio. */
  acoes?: React.ReactNode;
  /** Estado vazio próprio, quando a carga não tem parada. */
  vazio?: React.ReactNode;
  /** Ação por parada completa sem pino: seleciona e entra no modo de marcação. */
  aoMarcarEntrada?: (chave: string) => void;
}) {
  const t = useT();
  /** No celular só uma das duas aparece por vez; o mapa continua montado. */
  const [vista, setVista] = React.useState<"lista" | "mapa">("lista");
  /** Paradas frescas para o efeito de seleção sem reinscrevê-lo a cada poll. */
  const paradasRef = React.useRef(paradas);
  React.useEffect(() => {
    paradasRef.current = paradas;
  });
  /** No desktop a lista pode sair de cena e devolver a largura ao mapa. */
  const [recolhida, setRecolhida] = React.useState(false);
  const listaRef = React.useRef<HTMLUListElement>(null);
  const listaColunaRef = React.useRef<HTMLDivElement>(null);
  const mapaRef = React.useRef<HTMLDivElement>(null);
  const [alturaDoMapa, setAlturaDoMapa] = React.useState<number | null>(null);
  const [topoSticky, setTopoSticky] = React.useState(0);
  const [podeSticky, setPodeSticky] = React.useState(false);
  /**
   * O PRIMEIRO DISPARO NÃO ROLA. A página abre com a primeira parada já
   * selecionada (as ações moram na seleção); rolar a linha para "nearest"
   * nesse primeiro paint empurrava a tela ~144 px no celular e escondia
   * "Voltar"/título/selo. Só uma seleção posterior (do usuário) rola.
   */
  const primeiraSelecao = React.useRef(true);

  // A seleção pode vir do mapa (clique no pino). A lista acompanha.
  React.useEffect(() => {
    if (primeiraSelecao.current) {
      // Consome o primeiro valor não nulo — ele veio do carregamento, não de
      // um clique. Se o primeiro render ainda for nulo, espera o dado.
      if (selecionada != null) primeiraSelecao.current = false;
      return;
    }
    if (!selecionada) return;
    const parada = paradasRef.current.find((p) => p.chave === selecionada);
    // Pedido sem coordenada não tem pino no mapa: o foco vai para a linha dele
    // no bloco "Fora do mapa", que é o lugar onde o operador pode agir.
    if (parada && (parada.lat == null || parada.lng == null)) {
      const bloco = document.querySelector('[data-testid="fora-do-mapa"]');
      const linhaFora = bloco?.querySelector<HTMLElement>(
        `[data-chave-fora="${CSS.escape(selecionada)}"]`,
      );
      if (typeof linhaFora?.scrollIntoView === "function") {
        linhaFora.scrollIntoView({ block: "nearest" });
      }
      // Um quadro depois: o clique no botão da lista ainda pode devolver o foco
      // ao botão no mesmo turno; o foco no bloco é o destino final.
      window.requestAnimationFrame(() => linhaFora?.focus({ preventScroll: true }));
      return;
    }
    if (!listaRef.current) return;
    const linha = listaRef.current.querySelector<HTMLElement>(
      `[data-chave="${CSS.escape(selecionada)}"]`,
    );
    // jsdom não implementa `scrollIntoView`; no navegador ele existe.
    if (typeof linha?.scrollIntoView === "function") linha.scrollIntoView({ block: "nearest" });
  }, [selecionada]);

  // A coluna do mapa termina onde a lista termina. O grid estica a célula até
  // a linha, mas a lista pode parar antes (padding/margem da ul), deixando um
  // vão de ~20 px. Medir a ul e fixar a altura da coluna em lg fecha os dois
  // fundos sem depender de conta de padding.
  React.useEffect(() => {
    if (typeof window === "undefined") return;
    const medir = () => {
      if (window.innerWidth < 1024) {
        setAlturaDoMapa(null);
        setPodeSticky(false);
        return;
      }
      const lista = listaColunaRef.current;
      if (!lista) return;
      // O cabeçalho interno é sticky; o mapa precisa parar abaixo dele, não
      // no topo do main. Medir o header e a lista evita realimentar o próprio
      // ResizeObserver da coluna do mapa.
      const header = document.querySelector("[data-carga-header]");
      const alturaHeader = Math.max(0, Math.round(header?.getBoundingClientRect().height ?? 0));
      const alturaDaLista = Math.max(0, Math.round(lista.scrollHeight));
      const alturaVisivel = Math.max(0, window.innerHeight - 56 - alturaHeader);
      // O mapa nunca encolhe abaixo do mínimo. Se o conteúdo não couber no
      // viewport, a coluna cresce e a página rola — em vez de estourar por
      // cima da lista.
      const altura = Math.max(ALTURA_MINIMA_DA_COLUNA, Math.min(alturaDaLista, alturaVisivel));
      setTopoSticky(alturaHeader);
      setAlturaDoMapa(altura);
      // Sticky só quando a coluna inteira cabe abaixo do cabeçalho.
      setPodeSticky(altura <= alturaVisivel);
    };
    medir();
    const observador = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(medir);
    if (listaColunaRef.current) observador?.observe(listaColunaRef.current);
    window.addEventListener("resize", medir);
    return () => {
      observador?.disconnect();
      window.removeEventListener("resize", medir);
    };
  }, [paradas, recolhida, vista]);

  const selecionadaNaLista = paradas.find((p) => p.chave === selecionada) ?? null;
  const foraDoMapa = paradas.filter((p) => p.lat == null || p.lng == null);
  const blocoForaDoMapa =
    foraDoMapa.length > 0 ? (
      <section
        aria-label={t("Fora do mapa")}
        data-testid="fora-do-mapa"
        className="mt-3 max-h-64 shrink-0 overflow-y-auto rounded-xl border border-warning/40 bg-warning-bg p-3 text-sm text-warning-fg"
      >
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <p className="font-medium">
            {t("Fora do mapa")} ({foraDoMapa.length})
          </p>
          <p className="text-[12px] opacity-80">
            {t("Sem latitude/longitude não há pino. Resolva ou informe o campo que falta.")}
          </p>
        </div>
        <ul className="mt-2 divide-y divide-warning/20">
          {foraDoMapa.map((parada) => (
            <li
              key={parada.chave}
              data-chave-fora={parada.chave}
              tabIndex={-1}
              aria-current={parada.chave === selecionada ? "true" : undefined}
              className={cn(
                "flex flex-wrap items-center justify-between gap-2 rounded-lg py-2 outline-hidden first:pt-0 last:pb-0 focus:ring-2 focus:ring-warning/60",
                parada.chave === selecionada && "bg-warning/10",
              )}
            >
              <div className="min-w-0">
                <p className="truncate font-medium">{parada.cliente}</p>
                <p className="min-w-0 truncate text-[12px] opacity-80">
                  {parada.endereco?.trim() || t("Endereço não informado")}
                  {parada.situacaoNumero === "km"
                    ? ` · ${t("marco de km")}`
                    : parada.semNumero
                      ? ` · ${t("sem número no cadastro")}`
                      : ""}
                </p>
                {parada.campos_faltando && parada.campos_faltando.length > 0 ? (
                  <p className="text-[12px] font-medium">
                    {t("Falta no endereço")}: {parada.campos_faltando.join(", ")}
                  </p>
                ) : null}
                {rotuloDaFonte(parada.geo_fonte) ? (
                  <p className="text-[12px] opacity-80">{rotuloDaFonte(parada.geo_fonte)}</p>
                ) : null}
                {parada.geo_motivo ? (
                  <p className="text-[12px] opacity-80">{t(parada.geo_motivo)}</p>
                ) : null}
              </div>
              {parada.campos_faltando && parada.campos_faltando.length > 0 ? (
                <div className="flex shrink-0 flex-col items-end gap-1">
                  {[...new Set(parada.pedidos.map((p) => p.order_id))].map((orderId) => (
                    <Link
                      key={orderId}
                      href={`/app/pedidos/${orderId}`}
                      className="text-xs font-medium underline underline-offset-2"
                    >
                      {t("Corrigir no pedido")}
                    </Link>
                  ))}
                </div>
              ) : aoMarcarEntrada ? (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="shrink-0"
                  data-testid={`marcar-no-mapa-${parada.chave}`}
                  onClick={() => aoMarcarEntrada(parada.chave)}
                >
                  {t("Marcar no mapa")}
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      </section>
    ) : null;

  return (
    <section aria-label={t("Bancada da rota")} className="min-w-0">
      <div
        className={cn(
          "grid min-w-0 gap-4",
          recolhida
            ? "lg:grid-cols-[auto_minmax(0,1fr)]"
            : "lg:grid-cols-[minmax(20rem,26rem)_minmax(0,1fr)]",
        )}
      >
        {/* ── LISTA / CONTROLES ─────────────────────────────────────────── */}
        <div
          ref={listaColunaRef}
          data-testid="bancada-coluna-lista"
          className={cn(
            "min-w-0 space-y-3 lg:overflow-y-auto lg:pr-1",
            vista === "mapa" && "hidden lg:block",
          )}
          style={alturaDoMapa != null ? { maxHeight: `${alturaDoMapa}px` } : undefined}
        >
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="min-w-0">
              <h2 className="text-base font-medium text-text">{t("Paradas da rota")}</h2>
              <p className="mt-0.5 text-xs text-muted-foreground" data-testid="bancada-resumo">
                {resumo.total} {resumo.total === 1 ? t("parada") : t("paradas")}
                {resumo.semCoordenada > 0 ? ` · ${resumo.semCoordenada} ${t("fora do mapa")}` : ""}
                {resumo.aproximadas > 0
                  ? ` · ${resumo.aproximadas} ${t("com pino aproximado")}`
                  : ""}
              </p>
            </div>
            <div className="flex shrink-0 items-center gap-1.5">
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className="hidden min-h-11 lg:inline-flex"
                aria-expanded={!recolhida}
                aria-controls="bancada-lista"
                onClick={() => setRecolhida((v) => !v)}
              >
                {recolhida ? (
                  <CaretRight size={15} aria-hidden />
                ) : (
                  <CaretLeft size={15} aria-hidden />
                )}
                {recolhida ? t("Mostrar lista") : t("Recolher lista")}
              </Button>
            </div>
          </div>

          {acoes ? <div className="flex flex-wrap items-center gap-2">{acoes}</div> : null}

          {/* A fonte do cálculo é uma frase, não um número solto. */}
          <p
            className={cn(
              "flex flex-wrap items-center gap-x-2 gap-y-1 rounded-lg border px-3 py-2 text-xs",
              resumo.fonte === "ruas"
                ? "border-border bg-stage-2 text-text"
                : "border-warning/40 bg-warning-bg text-warning-fg",
            )}
            data-testid="bancada-fonte"
          >
            {resumo.fonte === "ruas" ? (
              <CheckCircle size={14} aria-hidden className="shrink-0" />
            ) : (
              <Warning size={14} aria-hidden className="shrink-0" />
            )}
            <span className="font-medium">{t(ROTULO_DA_FONTE[resumo.fonte])}</span>
            {resumo.fonte === "aproximada" ? (
              <span>{t("distância e tempo são estimativas, não rota de ruas.")}</span>
            ) : null}
            {resumo.fonte !== "nao_calculada" && resumo.distanciaTexto ? (
              <span className="tabular-nums">· {resumo.distanciaTexto}</span>
            ) : null}
            {resumo.fonte !== "nao_calculada" && resumo.duracaoTexto ? (
              <span className="inline-flex items-center gap-1 tabular-nums">
                <Clock size={13} aria-hidden /> {resumo.duracaoTexto}
              </span>
            ) : null}
            {resumo.atualizadoEmTexto ? (
              <span className="text-text-subtle">· {resumo.atualizadoEmTexto}</span>
            ) : null}
          </p>

          <div id="bancada-lista" className={cn(recolhida && "lg:hidden")}>
            {paradas.length === 0 ? (
              (vazio ?? (
                <p className="rounded-xl border border-border bg-surface px-4 py-6 text-sm text-muted-foreground">
                  {t("Nenhuma parada nesta rota ainda.")}
                </p>
              ))
            ) : (
              <ul ref={listaRef} className="space-y-2" aria-label={t("Paradas na ordem")}>
                {paradas.map((parada) => {
                  const estado = TOM_DO_ESTADO[parada.estado];
                  const ativa = parada.chave === selecionada;
                  const semCoord = parada.lat == null || parada.lng == null;
                  return (
                    <li key={parada.chave}>
                      <button
                        type="button"
                        data-chave={parada.chave}
                        aria-current={ativa ? "true" : undefined}
                        onClick={() => {
                          aoSelecionar(parada.chave);
                          aoFocarParada?.(parada.chave);
                          if (semCoord) {
                            // Pedido sem coordenada: o destino do foco é a
                            // linha no bloco "Fora do mapa", não o mapa.
                            window.requestAnimationFrame(() => {
                              document
                                .querySelector<HTMLElement>(
                                  `[data-chave-fora="${CSS.escape(parada.chave)}"]`,
                                )
                                ?.focus({ preventScroll: true });
                            });
                          }
                        }}
                        className={cn(
                          "flex w-full items-start gap-3 rounded-xl border bg-surface p-3 text-left transition-colors focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-hidden",
                          ativa
                            ? "border-accent bg-accent-soft/30"
                            : "border-border hover:border-accent/40",
                        )}
                      >
                        <span
                          aria-hidden
                          className={cn(
                            "mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-semibold tabular-nums",
                            ativa
                              ? "bg-accent text-accent-foreground"
                              : "bg-muted text-muted-foreground",
                          )}
                        >
                          {parada.ordem}
                        </span>
                        <span className="min-w-0 flex-1 space-y-1">
                          <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                            <span
                              className="line-clamp-2 min-w-0 text-sm font-medium break-words text-text"
                              title={parada.cliente}
                            >
                              {nomeDoClienteSemRepeticao(parada.cliente)}
                            </span>
                            <Badge variant={estado.variante}>{t(estado.rotulo)}</Badge>
                            {semCoord ? (
                              <Badge variant="warning">{t("Sem coordenada")}</Badge>
                            ) : parada.precisao === "aproximada" ? (
                              <Badge variant="neutral">{t("Pino aproximado")}</Badge>
                            ) : rotuloDaFonte(parada.geo_fonte) ? (
                              <Badge variant="success">
                                {t(rotuloDaFonte(parada.geo_fonte) as string)}
                                {parada.geo_precisao_m != null
                                  ? ` · ${Math.round(parada.geo_precisao_m)} m`
                                  : ""}
                              </Badge>
                            ) : parada.precisao === "confirmada" ? (
                              <Badge variant="success">{t("Pino confirmado")}</Badge>
                            ) : (
                              // `precisao` é opcional na origem: ausência não
                              // vira "confirmado". A tela só afirma o que sabe.
                              <Badge variant="neutral">{t("Precisão não informada")}</Badge>
                            )}
                          </span>
                          <span className="flex items-start gap-1.5 text-xs text-muted-foreground">
                            <MapPin size={13} aria-hidden className="mt-0.5 shrink-0" />
                            <span className="min-w-0 break-words">
                              {parada.endereco?.trim() || t("Endereço não informado")}
                              {parada.situacaoNumero === "km" ? (
                                <>
                                  {" · "}
                                  <span className="font-medium text-text-subtle">
                                    {t("marco de km")}
                                  </span>
                                </>
                              ) : parada.semNumero ? (
                                <>
                                  {" · "}
                                  {/* O selo é a frase do CADASTRO (spec
                                      `entrada-do-endereco`); "sem número"
                                      sozinho não diz onde corrigir. */}
                                  <span className="font-medium text-warning-fg">
                                    {t("sem número no cadastro")}
                                  </span>
                                </>
                              ) : null}
                            </span>
                          </span>
                          <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[12px] text-text-subtle">
                            <span>
                              {parada.pedidos.length}{" "}
                              {parada.pedidos.length === 1 ? t("pedido") : t("pedidos")} ·{" "}
                              <span className="tabular-nums">
                                {comoMoeda(
                                  parada.pedidos.reduce((s, p) => s + (p.total_cents || 0), 0),
                                  "BRL",
                                )}
                              </span>
                            </span>
                            {parada.veiculoRotulo ? <span>· {parada.veiculoRotulo}</span> : null}
                            {comEta(parada) ? (
                              <span className="tabular-nums">
                                · {t("ETA")} {parada.etaTexto}
                              </span>
                            ) : parada.estado === "entregue" ||
                              parada.estado === "problema" ? null : (
                              // Ausência de ETA não é ETA: o traço ("—") que a
                              // origem mandava era exibido como se fosse hora.
                              <span>
                                · {t("Sem ETA")}
                                {parada.etaMotivo ? ` · ${t(ROTULO_DO_ETA[parada.etaMotivo])}` : ""}
                              </span>
                            )}
                            {parada.distanciaTexto ? (
                              <span className="tabular-nums">· {parada.distanciaTexto}</span>
                            ) : null}
                          </span>
                        </span>
                        <CaretRight
                          size={14}
                          aria-hidden
                          className="mt-1.5 shrink-0 text-text-subtle"
                        />
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          <p aria-live="polite" className="sr-only">
            {selecionadaNaLista
              ? `${t("Parada selecionada")}: ${selecionadaNaLista.ordem} ${selecionadaNaLista.cliente}`
              : ""}
          </p>
        </div>

        {/* ── MAPA ──────────────────────────────────────────────────────── */}
        <div
          ref={mapaRef}
          className={cn(
            "flex min-w-0 flex-col lg:self-start",
            podeSticky && "lg:sticky",
            vista === "lista" && "hidden lg:flex",
          )}
          style={{
            ...(alturaDoMapa != null ? { height: `${alturaDoMapa}px` } : {}),
            ...(topoSticky > 0 ? { top: `${topoSticky}px` } : {}),
          }}
        >
          {mapa}
        </div>

        {/* FORA DO MAPA FORA DA COLUNA STICKY.
            Dentro da coluna de altura calculada, o bloco (até 256 px) mais o
            mapa (piso de 20rem) estouravam a altura e subiam por cima da lista
            ao rolar. Aqui ele é um item próprio do grid: no desktop, ocupa a
            linha inteira ACIMA de lista/mapa (`lg:order-first`); no celular,
            segue no fluxo abaixo do mapa. Não entra na conta de altura nem no
            sticky. */}
        {blocoForaDoMapa ? (
          <div className="lg:order-first lg:col-span-2">{blocoForaDoMapa}</div>
        ) : null}
      </div>

      {/* Seletor do celular: o mapa fica montado o tempo todo. */}
      <div className="mt-3 flex items-center gap-2 lg:hidden" role="group" aria-label={t("Ver")}>
        <Button
          type="button"
          size="sm"
          variant={vista === "lista" ? "default" : "outline"}
          aria-pressed={vista === "lista"}
          data-testid="alternar-lista"
          className="min-h-11 flex-1"
          onClick={() => setVista("lista")}
        >
          <List size={15} aria-hidden /> {t("Lista")}
        </Button>
        <Button
          type="button"
          size="sm"
          variant={vista === "mapa" ? "default" : "outline"}
          aria-pressed={vista === "mapa"}
          data-testid="alternar-mapa"
          className="min-h-11 flex-1"
          onClick={() => setVista("mapa")}
        >
          <ArrowsOutSimple size={15} aria-hidden /> {t("Mapa")}
        </Button>
      </div>
    </section>
  );
}
