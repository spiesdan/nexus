"use client";

import * as React from "react";

import { Button } from "@/components/ui/button";
import type { MapaForcadoDaPrevia } from "@/lib/expedicao/live-ops/preview";
import { escolherProvedor, mensagemDeDegradacao, type TemaDoMapa } from "@/lib/mapas/provedor";
import type {
  DadosDoMapa,
  MapaRenderizado,
  ParadaNoMapa,
  VisibilidadeDoMapa,
} from "@/lib/mapas/renderizador-tipos";
import { corDoEstadoCss, SIMBOLO_DO_ESTADO } from "@/lib/mapas/tokens-mapa";
import { ORDEM_DA_LEGENDA, PINOS, type EstadoDoPino } from "@/lib/rotas/pinos";
import {
  ArrowsOutSimple,
  Crosshair,
  Funnel,
  NavigationArrow,
  Plus,
  Warning,
  X,
} from "@/lib/ui/icons";
import { cn } from "@/lib/utils";

interface MapaLiveOpsProps {
  dados: DadosDoMapa;
  selecionadaId: string | null;
  cargaSelecionadaId: string | null;
  podeSeguir: boolean;
  seguindo: boolean;
  compactoMobile?: boolean;
  focoCargaNonce: number;
  mapaForcado: MapaForcadoDaPrevia;
  /** Chave de navegador validada no servidor (lib/env.ts), nunca NEXT_PUBLIC_. */
  chaveGoogle?: string;
  aoSelecionarParada: (paradaId: string, cargaId: string) => void;
  aoArrastarMapa: () => void;
  aoAlternarSeguir: () => void;
}

function useTemaDoDocumento(): TemaDoMapa {
  const [tema, setTema] = React.useState<TemaDoMapa>("claro");
  React.useEffect(() => {
    const ler = () => {
      setTema(document.documentElement.dataset.theme === "dark" ? "escuro" : "claro");
    };
    ler();
    const obs = new MutationObserver(ler);
    obs.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    return () => obs.disconnect();
  }, []);
  return tema;
}

const BOTAO_MAPA =
  "inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-border bg-surface text-text shadow-sm hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-surface focus-visible:outline-hidden disabled:pointer-events-none disabled:opacity-50 lg:h-9 lg:w-9";

export function MapaLiveOps({
  dados,
  selecionadaId,
  cargaSelecionadaId,
  podeSeguir,
  seguindo,
  compactoMobile = false,
  focoCargaNonce,
  mapaForcado,
  chaveGoogle: chaveGoogleProp = "",
  aoSelecionarParada,
  aoArrastarMapa,
  aoAlternarSeguir,
}: MapaLiveOpsProps) {
  const containerRef = React.useRef<HTMLDivElement>(null);
  const mapRef = React.useRef<MapaRenderizado | null>(null);
  const dadosRef = React.useRef(dados);
  const visRef = React.useRef<VisibilidadeDoMapa>({
    mostrarRotas: true,
    mostrarParadas: true,
    estadosOcultos: new Set(),
  });
  const onParadaRef = React.useRef(aoSelecionarParada);
  const onArrastarRef = React.useRef(aoArrastarMapa);

  const tema = useTemaDoDocumento();
  const chaveGoogle = chaveGoogleProp.trim();
  const [googleFalhou, setGoogleFalhou] = React.useState(false);
  const [openFreeFalhou, setOpenFreeFalhou] = React.useState(mapaForcado === "osm");
  const [erroMapa, setErroMapa] = React.useState<string | null>(null);
  const [tentativa, setTentativa] = React.useState(0);
  const [mapaPronto, setMapaPronto] = React.useState(false);
  const [mostrarRotas, setMostrarRotas] = React.useState(true);
  const [mostrarParadas, setMostrarParadas] = React.useState(true);
  const [ocultos, setOcultos] = React.useState<ReadonlySet<EstadoDoPino>>(new Set());
  const [legendaAberta, setLegendaAberta] = React.useState(false);
  const botaoLegendaRef = React.useRef<HTMLButtonElement>(null);
  const ultimoNonceRef = React.useRef(0);

  React.useEffect(() => {
    if (mapaForcado === "osm") setOpenFreeFalhou(true);
  }, [mapaForcado]);

  const escolha = React.useMemo(
    () =>
      escolherProvedor({
        chaveGoogle,
        disponivel: { google: !googleFalhou, openfreemap: !openFreeFalhou },
        tetoDeQuotaAtingido: false,
      }),
    [chaveGoogle, googleFalhou, openFreeFalhou],
  );
  const provedor = escolha.provedor;
  const degradacao = mensagemDeDegradacao(escolha);

  const visibilidade = React.useMemo<VisibilidadeDoMapa>(
    () => ({ mostrarRotas, mostrarParadas, estadosOcultos: ocultos }),
    [mostrarRotas, mostrarParadas, ocultos],
  );

  const contagemPorEstado = React.useMemo(() => {
    const contagem = Object.fromEntries(ORDEM_DA_LEGENDA.map((e) => [e, 0])) as Record<EstadoDoPino, number>;
    for (const p of dados.paradas) contagem[p.estado] += 1;
    return contagem;
  }, [dados.paradas]);

  React.useEffect(() => {
    dadosRef.current = dados;
  }, [dados]);
  React.useEffect(() => {
    visRef.current = visibilidade;
  }, [visibilidade]);
  React.useEffect(() => {
    onParadaRef.current = aoSelecionarParada;
  }, [aoSelecionarParada]);
  React.useEffect(() => {
    onArrastarRef.current = aoArrastarMapa;
  }, [aoArrastarMapa]);

  // Cria o renderizador escolhido pelo adaptador; em erro do principal,
  // degrada automaticamente (Google → OpenFreeMap → OSM), nunca tela branca.
  React.useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    let ativo = true;
    let instancia: MapaRenderizado | null = null;
    setMapaPronto(false);
    setErroMapa(null);
    container.replaceChildren();

    const aoErro = (erro: Error) => {
      if (!ativo) return;
      if (provedor.id === "google") {
        setGoogleFalhou(true);
        return;
      }
      if (provedor.id === "openfreemap") {
        setOpenFreeFalhou(true);
        return;
      }
      setErroMapa(erro.message || "Falha ao carregar o mapa.");
    };

    const iniciar = (criar: (o: Parameters<typeof import("@/lib/mapas/renderizador-maplibre").criarMapaMaplibre>[0]) => MapaRenderizado) => {
      if (!ativo) return;
      try {
        instancia = criar({
          container,
          provedor,
          tema,
          dados: dadosRef.current,
          visibilidade: visRef.current,
          chaveGoogle,
          aoSelecionarParada: (paradaId, cargaId) => onParadaRef.current(paradaId, cargaId),
          aoArrastarMapa: () => onArrastarRef.current(),
          aoPronto: () => {
            if (ativo) setMapaPronto(true);
          },
          aoErro,
        });
        mapRef.current = instancia;
      } catch (erro) {
        aoErro(erro instanceof Error ? erro : new Error("renderizador_falhou"));
      }
    };

    if (provedor.id === "google") {
      void import("@/lib/mapas/renderizador-google").then((mod) => iniciar(mod.criarMapaGoogle));
    } else {
      void import("@/lib/mapas/renderizador-maplibre").then((mod) => iniciar(mod.criarMapaMaplibre));
    }

    return () => {
      ativo = false;
      instancia?.destruir();
      mapRef.current = null;
    };
    // `escolha` é estável pelo id do provedor; callbacks vêm dos refs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [provedor.id, tema, tentativa]);

  React.useEffect(() => {
    mapRef.current?.definirDados(dados);
  }, [dados]);

  React.useEffect(() => {
    mapRef.current?.definirVisibilidade(visibilidade);
  }, [visibilidade]);

  React.useEffect(() => {
    if (!mapaPronto) return;
    if (focoCargaNonce === 0 || focoCargaNonce === ultimoNonceRef.current) return;
    ultimoNonceRef.current = focoCargaNonce;
    if (cargaSelecionadaId) mapRef.current?.enquadrarCarga(cargaSelecionadaId);
  }, [focoCargaNonce, cargaSelecionadaId, mapaPronto]);

  React.useEffect(() => {
    if (!mapaPronto || !selecionadaId) return;
    mapRef.current?.focarParada(selecionadaId);
  }, [mapaPronto, selecionadaId]);

  React.useEffect(() => {
    if (!mapaPronto || !seguindo || !cargaSelecionadaId) return;
    mapRef.current?.seguirCarga(cargaSelecionadaId);
  }, [mapaPronto, seguindo, cargaSelecionadaId, dados.motoristas]);

  function alternarEstado(estado: EstadoDoPino) {
    setOcultos((anterior) => {
      const proximo = new Set(anterior);
      if (proximo.has(estado)) proximo.delete(estado);
      else proximo.add(estado);
      return proximo;
    });
  }

  function onKeyDownLegenda(ev: React.KeyboardEvent) {
    if (ev.key !== "Escape") return;
    ev.stopPropagation();
    setLegendaAberta(false);
    botaoLegendaRef.current?.focus();
  }

  const principal = escolha.principal;
  const rotuloProvedor = provedor.id === "osm" ? "OpenStreetMap" : provedor.rotulo;

  return (
    <section
      aria-label="Mapa da operação"
      data-f1-mapa-area="true"
      data-provedor-mapa={provedor.id}
      className="relative min-h-0 flex-1 overflow-hidden bg-[var(--map-bg)]"
    >
      <h2 className="sr-only">Mapa da operação</h2>

      <div
        ref={containerRef}
        data-testid="f1-mapa"
        data-provedor={provedor.id}
        data-mapa-pronto={mapaPronto && !erroMapa ? "true" : "false"}
        className="absolute inset-0 isolate z-0 h-full w-full"
      />

      {!mapaPronto && !erroMapa ? (
        <div
          role="status"
          aria-live="polite"
          className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center bg-background/65 p-4"
        >
          <div className="flex items-center gap-2 rounded-2xl border border-border bg-surface px-4 py-3 text-sm text-text shadow-sm">
            <span
              aria-hidden
              className="inline-block h-4 w-4 animate-spin rounded-full border-2 border-border border-t-accent motion-reduce:animate-none"
            />
            Carregando o mapa…
          </div>
        </div>
      ) : null}

      <div className="pointer-events-none absolute inset-0 z-30">
        <div
          className={cn(
            "pointer-events-auto absolute top-2 left-2 flex flex-col items-start gap-2",
            compactoMobile
              ? "max-w-[calc(100%-1rem)] lg:max-w-[calc(100%-4.75rem)]"
              : "max-w-[calc(100%-4.75rem)]",
          )}
        >
          {!principal && !erroMapa ? (
            <p
              role="status"
              title={degradacao ?? undefined}
              className="flex max-w-full items-start gap-1.5 rounded-xl border border-border px-2.5 py-1.5 text-[12px] leading-snug text-text shadow-sm"
              style={{ background: "var(--map-attribution-bg)" }}
            >
              <Warning size={14} aria-hidden className="mt-0.5 shrink-0" />
              <span className="min-w-0">
                Mapa em modo simplificado · {rotuloProvedor}
              </span>
            </p>
          ) : null}

          <Button variant="ghost" size="sm"
            ref={botaoLegendaRef}
            type="button"
            aria-label="Camadas e legenda"
            aria-expanded={legendaAberta}
            aria-controls={legendaAberta ? "f1-legenda" : undefined}
            onClick={() => setLegendaAberta((v) => !v)}
            className={cn(
              "min-h-11 min-w-11 items-center justify-center gap-1.5 rounded-xl border border-border bg-surface px-2.5 text-[13px] font-medium text-text shadow-sm hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-surface focus-visible:outline-hidden lg:min-h-9",
              compactoMobile ? "hidden lg:inline-flex" : "inline-flex",
            )}
          >
            <Funnel size={16} aria-hidden />
            <span className="hidden sm:inline">Legenda</span>
          </Button>

          {legendaAberta ? (
            <section
              id="f1-legenda"
              aria-label="Camadas e legenda"
              onKeyDown={onKeyDownLegenda}
              className={cn(
                "w-[min(288px,calc(100vw-4.5rem))] rounded-2xl border border-border bg-surface p-3 text-[13px] text-text shadow-lg",
                compactoMobile && "hidden lg:block",
              )}
            >
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-[13px] font-semibold text-text">Camadas e legenda</h3>
                <Button variant="ghost" size="icon"
                  type="button"
                  aria-label="Fechar camadas e legenda"
                  onClick={() => {
                    setLegendaAberta(false);
                    botaoLegendaRef.current?.focus();
                  }}
                  className="inline-flex h-11 w-11 items-center justify-center rounded-lg text-text-muted hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-hidden lg:h-9 lg:w-9"
                >
                  <X size={16} aria-hidden />
                </Button>
              </div>

              <div className="mt-1 space-y-1">
                <Button variant="ghost" size="sm"
                  type="button"
                  aria-pressed={mostrarRotas}
                  onClick={() => setMostrarRotas((v) => !v)}
                  className={cn(
                    "flex h-auto min-h-11 w-full items-center justify-start gap-2 whitespace-normal rounded-lg border px-2 text-left text-[13px] font-normal focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-hidden lg:min-h-9",
                    mostrarRotas ? "border-border bg-muted text-text" : "border-dashed border-border text-text-muted line-through",
                  )}
                >
                  <span
                    aria-hidden
                    className="inline-block h-4 w-4 rounded-md border-2"
                    style={{
                      borderColor: mostrarRotas ? "var(--map-route)" : "var(--color-border-control)",
                      background: mostrarRotas ? "var(--map-route)" : "transparent",
                    }}
                  />
                  Mostrar rotas
                </Button>
                <Button variant="ghost" size="sm"
                  type="button"
                  aria-pressed={mostrarParadas}
                  onClick={() => setMostrarParadas((v) => !v)}
                  className={cn(
                    "flex h-auto min-h-11 w-full items-center justify-start gap-2 whitespace-normal rounded-lg border px-2 text-left text-[13px] font-normal focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-hidden lg:min-h-9",
                    mostrarParadas ? "border-border bg-muted text-text" : "border-dashed border-border text-text-muted line-through",
                  )}
                >
                  <span
                    aria-hidden
                    className="inline-block h-4 w-4 rounded-full border-2"
                    style={{
                      borderColor: mostrarParadas ? "var(--map-state-next)" : "var(--color-border-control)",
                      background: mostrarParadas ? "var(--map-state-next)" : "transparent",
                    }}
                  />
                  Mostrar paradas e motoristas
                </Button>
              </div>

              <div className="mt-2 border-t border-border pt-2">
                <p className="text-[12px] font-medium text-text-muted">Filtrar estados no mapa</p>
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  {ORDEM_DA_LEGENDA.map((estado) => {
                    const token = PINOS[estado];
                    const ativo = !ocultos.has(estado);
                    return (
                      <Button variant="ghost" size="sm"
                        key={estado}
                        type="button"
                        aria-pressed={ativo}
                        aria-label={`${token.rotulo} no mapa (${contagemPorEstado[estado]})`}
                        onClick={() => alternarEstado(estado)}
                        className={cn(
                          "inline-flex h-auto min-h-11 items-center gap-1.5 whitespace-nowrap rounded-full border px-2 py-1 text-[12px] font-normal focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-hidden lg:min-h-8",
                          ativo
                            ? "border-border bg-muted text-text"
                            : "border-dashed border-border text-text-muted line-through",
                        )}
                      >
                        <span
                          aria-hidden
                          className="inline-flex h-4 min-w-4 items-center justify-center rounded-full text-[12px] leading-none font-bold"
                          style={{
                            background: ativo ? corDoEstadoCss(estado) : "var(--color-border-control)",
                            color: "var(--map-pin-text)",
                          }}
                        >
                          {SIMBOLO_DO_ESTADO[estado]}
                        </span>
                        {token.rotulo} ({contagemPorEstado[estado]})
                      </Button>
                    );
                  })}
                </div>
              </div>

              <p className="mt-2 border-t border-border pt-2 text-[12px] leading-snug text-text-muted">
                O anel claro de cada pino separa o estado do mapa nos dois temas. A visão geral
                agrupa paradas em zoom baixo. Posições atualizadas a cada 8 s (polling declarado).
              </p>
            </section>
          ) : null}
        </div>

        <div
          role="group"
          aria-label="Controles do mapa"
          className={cn(
            "pointer-events-auto absolute top-2 right-2 flex-col gap-1.5",
            compactoMobile ? "hidden lg:flex" : "flex",
          )}
        >
          <Button variant="ghost" size="icon"
            type="button"
            aria-label="Aumentar zoom"
            title="Aumentar zoom"
            onClick={() => mapRef.current?.zoomIn()}
            className={BOTAO_MAPA}
          >
            <Plus size={17} aria-hidden />
          </Button>
          <Button variant="ghost" size="icon"
            type="button"
            aria-label="Diminuir zoom"
            title="Diminuir zoom"
            onClick={() => mapRef.current?.zoomOut()}
            className={BOTAO_MAPA}
          >
            <span aria-hidden className="text-[18px] leading-none">
              −
            </span>
          </Button>
          <Button variant="ghost" size="icon"
            type="button"
            aria-label={cargaSelecionadaId ? "Enquadrar carga selecionada" : "Enquadrar todas as cargas"}
            title={cargaSelecionadaId ? "Enquadrar carga selecionada" : "Enquadrar todas as cargas"}
            onClick={() => {
              if (cargaSelecionadaId) mapRef.current?.enquadrarCarga(cargaSelecionadaId);
              else mapRef.current?.enquadrarTudo();
            }}
            className={BOTAO_MAPA}
          >
            <Crosshair size={17} aria-hidden />
          </Button>
          <Button variant="ghost" size="icon"
            type="button"
            aria-label="Visão geral com agrupamento de paradas"
            title="Visão geral (agrupar paradas)"
            onClick={() => mapRef.current?.visaoGeral()}
            className={BOTAO_MAPA}
          >
            <ArrowsOutSimple size={17} aria-hidden />
          </Button>
          <Button variant="ghost" size="icon"
            type="button"
            aria-label="Seguir carga selecionada"
            title={
              podeSeguir
                ? seguindo
                  ? "Seguindo a carga selecionada — arrastar o mapa desliga"
                  : "Seguir a carga selecionada"
                : "Selecione uma carga em rota com posição para seguir"
            }
            aria-pressed={seguindo}
            disabled={!podeSeguir}
            onClick={aoAlternarSeguir}
            className={cn(BOTAO_MAPA, seguindo && "border-accent bg-accent text-accent-foreground hover:bg-accent-hover")}
          >
            <NavigationArrow size={17} aria-hidden />
          </Button>
        </div>

        {principal ? null : (
          <p className="sr-only" aria-live="polite">
            {degradacao}
          </p>
        )}
      </div>

      {erroMapa ? (
        <div role="alert" className="absolute inset-0 z-40 flex items-center justify-center bg-background p-4">
          <div className="max-w-sm rounded-2xl border border-border bg-surface p-4 text-sm shadow-sm">
            <p className="font-semibold text-text">Não foi possível carregar o mapa.</p>
            <p className="mt-1 text-text-muted">{erroMapa}</p>
            <Button
              type="button"
              size="sm"
              className="mt-3"
              onClick={() => {
                setErroMapa(null);
                setTentativa((n) => n + 1);
              }}
            >
              Tentar novamente
            </Button>
          </div>
        </div>
      ) : null}

      {provedor.id !== "google" ? (
        <div
          data-f1-atribuicao="true"
          className="absolute inset-x-0 bottom-0 z-30 flex flex-wrap items-center justify-between gap-x-3 gap-y-0 px-2 py-1 text-[12px] leading-snug"
          style={{ background: "var(--map-attribution-bg)", color: "var(--map-label)" }}
        >
          <span
            className="[&_a]:inline-block [&_a]:py-1 [&_a]:text-inherit [&_a]:underline [&_a]:underline-offset-2"
            dangerouslySetInnerHTML={{ __html: provedor.atribuicao }}
          />
          <span className="hidden tabular-nums sm:inline">Atualização automática · 8 s</span>
        </div>
      ) : null}
    </section>
  );
}

export type { ParadaNoMapa };
