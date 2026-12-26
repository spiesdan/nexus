/**
 * POC F0 — Expedição v2 (Live Ops), direção inspirada no console Fleet-Ops
 * adaptada ao white-label do Nexus e à decisão de mapa de 25/12/2026.
 *
 * O que esta bancada prova:
 *   - mapa como canvas principal + fila lateral + drawer de detalhe/timeline;
 *   - Google Maps como provedor principal (código real atrás de
 *     NEXT_PUBLIC_GOOGLE_MAPS_API_KEY) e degradação automática para
 *     OpenFreeMap vetorial → OSM raster quando a chave falta ou a quota cai;
 *   - rota OSRM real (fixture calculada pelo OSRM público), pinos com estado
 *     em símbolo+cor+rótulo, agrupamento em zoom baixo, legenda com filtro;
 *   - 1440×900 e 390×844, claro/escuro, sem overflow nem controle cru.
 *
 * Nenhum código/estilo/asset do Fleetbase é usado; tokens e ícones são do Nexus.
 */
import * as React from "react";
import { createRoot } from "react-dom/client";

import {
  escolherProvedor,
  mensagemDeDegradacao,
  type IdProvedorMapa,
  type TemaDoMapa,
} from "@/lib/mapas/provedor";
import { PINOS, type EstadoDoPino } from "@/lib/rotas/pinos";
import {
  ArrowRight,
  ArrowsOutSimple,
  CheckCircle,
  Clock,
  Crosshair,
  Info,
  List,
  MapPin,
  MagnifyingGlass,
  Moon,
  Plus,
  Sun,
  Truck,
  Warning,
  X,
} from "@/lib/ui/icons";
import { cn } from "@/lib/utils";

import {
  CARGAS,
  CARGA_INICIAL,
  LEGENDA,
  ORIGEM,
  PARADA_INICIAL,
  formatarDataHora,
  formatarDistancia,
  formatarDuracao,
  formatarHora,
  formatarMoeda,
  type CargaPoc,
  type EventoPoc,
  type ParadaPoc,
} from "./fixtures";
import type { DadosDoMapa, MapaRenderizado, VisibilidadeDoMapa } from "./mapa-renderizador";
import "./poc.css";
import { criarMapaGoogle } from "./renderer-google";
import { criarMapaMaplibre } from "./renderer-maplibre";
import { corDoEstadoCss } from "./tokens-mapa";

declare global {
  interface Window {
    __pocEstado?: {
      pronto: boolean;
      provedor: IdProvedorMapa;
      tema: TemaDoMapa;
      paradaSelecionada: string | null;
      cargaSelecionada: string;
      zoom?: number;
    };
    __pocProntoEm?: number;
  }
}

const INICIO_POC = typeof performance !== "undefined" ? performance.now() : 0;
const CHAVE_GOOGLE = (process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY ?? "").trim();

function parametroUrl(nome: string): string | null {
  if (typeof window === "undefined") return null;
  return new URLSearchParams(window.location.search).get(nome);
}

/** Hook de avaliação da F0, não é controle da interface do operador. */
const FORCAR_FALLBACK_OSM = parametroUrl("fallback") === "osm";
const SIMULAR_QUOTA = parametroUrl("simular") === "quota";

function paddingDoMapa(_detalheAberto: boolean) {
  if (typeof window === "undefined") {
    return { top: 24, bottom: 24, left: 24, right: 24 };
  }
  if (window.innerWidth >= 1024) {
    // No desktop a fila e o drawer são colunas do grid, fora do canvas:
    // o mapa não é coberto, então o enquadramento só precisa de respiro.
    return { top: 24, bottom: 24, left: 24, right: 24 };
  }
  return {
    top: 56,
    bottom: _detalheAberto ? 24 : 220,
    left: 20,
    right: 20,
  };
}

function classeTextoEstado(estado: EstadoDoPino): string {
  switch (estado) {
    case "proxima":
      return "text-info-fg";
    case "atendimento":
      return "text-warning-fg";
    case "entregue":
      return "text-success-fg";
    case "problema":
      return "text-error-fg";
    default:
      return "text-muted-foreground";
  }
}

function rotuloDoEvento(evento: EventoPoc): { Icone: typeof Clock; classe: string } {
  switch (evento.tipo) {
    case "entrega":
    case "chegada":
      return { Icone: CheckCircle, classe: "text-success-fg" };
    case "ocorrencia":
      return { Icone: Warning, classe: "text-warning-fg" };
    case "saida":
    case "rota":
      return { Icone: Truck, classe: "text-info-fg" };
    case "sinal":
    default:
      return { Icone: Clock, classe: "text-muted-foreground" };
  }
}

export function BancadaPoc() {
  const [tema, setTema] = React.useState<TemaDoMapa>(() =>
    parametroUrl("tema") === "escuro" ? "escuro" : "claro",
  );
  const [cargaId, setCargaId] = React.useState(CARGA_INICIAL.id);
  const [paradaId, setParadaId] = React.useState<string | null>(PARADA_INICIAL.id);
  const [detalheAberto, setDetalheAberto] = React.useState<boolean>(() =>
    typeof window === "undefined" ? true : window.innerWidth >= 1024,
  );
  const [abaMobile, setAbaMobile] = React.useState<"mapa" | "lista">("mapa");
  const [busca, setBusca] = React.useState("");
  const [camadasAberto, setCamadasAberto] = React.useState(false);
  const [mostrarRota, setMostrarRota] = React.useState(true);
  const [mostrarParadas, setMostrarParadas] = React.useState(true);
  const [ocultos, setOcultos] = React.useState<ReadonlySet<EstadoDoPino>>(new Set());
  const [googleFalhou, setGoogleFalhou] = React.useState(false);
  const [openFreeMapIndisponivel, setOpenFreeMapIndisponivel] = React.useState(FORCAR_FALLBACK_OSM);
  const [mapaPronto, setMapaPronto] = React.useState(false);
  const [erroMapa, setErroMapa] = React.useState<string | null>(null);
  const [tentativa, setTentativa] = React.useState(0);

  const mapContainerRef = React.useRef<HTMLDivElement>(null);
  const mapInstanceRef = React.useRef<MapaRenderizado | null>(null);
  const botaoCamadasRef = React.useRef<HTMLButtonElement>(null);
  const botaoZoomRef = React.useRef<HTMLButtonElement>(null);
  const gatilhoDetalheRef = React.useRef<HTMLElement | null>(null);
  const primeiraCargaRef = React.useRef(true);
  const jaProntoRef = React.useRef(false);

  const escolha = React.useMemo(
    () =>
      escolherProvedor({
        chaveGoogle: CHAVE_GOOGLE,
        disponivel: {
          google: !googleFalhou,
          openfreemap: !openFreeMapIndisponivel,
        },
        tetoDeQuotaAtingido: SIMULAR_QUOTA,
      }),
    [googleFalhou, openFreeMapIndisponivel],
  );
  const provedor = escolha.provedor;
  const degradacao = mensagemDeDegradacao(escolha);

  const carga: CargaPoc = React.useMemo(
    () => CARGAS.find((c) => c.id === cargaId) ?? CARGA_INICIAL,
    [cargaId],
  );

  const paradasComCoordenada = React.useMemo(
    () =>
      CARGAS.flatMap((c) => c.paradas)
        .filter((p): p is ParadaPoc & { lat: number; lng: number } => p.lat != null && p.lng != null)
        .map((p) => ({
          id: p.id,
          cargaId: p.cargaId,
          ordem: p.ordem,
          cliente: p.cliente,
          endereco: p.endereco,
          lat: p.lat,
          lng: p.lng,
          estado: p.estado,
        })),
    [],
  );

  const dadosMapa: DadosDoMapa = React.useMemo(
    () => ({
      paradas: paradasComCoordenada,
      rota: carga.rota ? { geometria: carga.rota.geometria } : null,
      origem: { lat: ORIGEM.lat, lng: ORIGEM.lng, titulo: `${ORIGEM.nome} — ${ORIGEM.endereco}` },
      motorista: carga.ultimaPosicao
        ? {
            lat: carga.ultimaPosicao.lat,
            lng: carga.ultimaPosicao.lng,
            titulo: `Motorista ${carga.motorista} · última posição às ${formatarHora(carga.ultimaPosicao.em)}`,
          }
        : null,
      selecionadaId: paradaId,
      cargaSelecionadaId: carga.id,
    }),
    [paradasComCoordenada, carga, paradaId],
  );

  const visibilidade: VisibilidadeDoMapa = React.useMemo(
    () => ({ mostrarRota, mostrarParadas, estadosOcultos: ocultos }),
    [mostrarRota, mostrarParadas, ocultos],
  );

  const dadosRef = React.useRef(dadosMapa);
  const visibilidadeRef = React.useRef(visibilidade);
  const paradaSelecionadaRef = React.useRef<ParadaPoc | null>(null);

  const paradaSelecionada = React.useMemo(
    () => carga.paradas.find((p) => p.id === paradaId) ?? null,
    [carga, paradaId],
  );

  // Refs lidos por efeitos/handlers; atualizados fora do render.
  React.useEffect(() => {
    dadosRef.current = dadosMapa;
  }, [dadosMapa]);
  React.useEffect(() => {
    visibilidadeRef.current = visibilidade;
  }, [visibilidade]);
  React.useEffect(() => {
    paradaSelecionadaRef.current = paradaSelecionada;
  }, [paradaSelecionada]);

  // Tema no documento (tokens do Nexus).
  React.useEffect(() => {
    document.documentElement.setAttribute("data-theme", tema === "claro" ? "light" : "dark");
    document.documentElement.style.colorScheme = tema === "claro" ? "light" : "dark";
  }, [tema]);

  function abrirDetalhe(id: string, gatilho?: HTMLElement | null) {
    const alvo = CARGAS.flatMap((c) => c.paradas).find((p) => p.id === id);
    if (!alvo) return;
    const gatilhoResolvido =
      gatilho ??
      document.querySelector<HTMLElement>(`[data-parada-id="${id}"]`) ??
      document.querySelector<HTMLElement>(`[data-chave="${id}"]`);
    gatilhoDetalheRef.current = gatilhoResolvido ?? null;
    setParadaId(id);
    setDetalheAberto(true);
    if (alvo.lat != null && alvo.lng != null) {
      mapInstanceRef.current?.focarParada(
        id,
        typeof window !== "undefined" && window.innerWidth < 1024
          ? {
              top: 12,
              bottom: Math.round((mapContainerRef.current?.clientHeight ?? window.innerHeight) * 0.78),
              left: 16,
              right: 16,
            }
          : undefined,
      );
    }
  }

  function fecharDetalhe() {
    setDetalheAberto(false);
    // O gatilho pode ter sido desmontado com o bottom sheet (o botão "Ver
    // detalhes" é remontado no estado recolhido). Espera o commit e foca o
    // equivalente vivo antes de cair no botão de camadas.
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        const alvo = gatilhoDetalheRef.current;
        if (alvo && alvo.isConnected) {
          alvo.focus();
          return;
        }
        const equivalente =
          document.querySelector<HTMLElement>("[data-poc-ver-detalhes]") ??
          (paradaSelecionadaRef.current
            ? document.querySelector<HTMLElement>(`[data-parada-id="${paradaSelecionadaRef.current.id}"]`)
            : null);
        (equivalente ?? botaoCamadasRef.current)?.focus();
      });
    });
  }

  function selecionarCarga(id: string) {
    const alvo = CARGAS.find((c) => c.id === id);
    if (!alvo) return;
    setCargaId(id);
    setParadaId(alvo.paradas[0]?.id ?? null);
    setDetalheAberto(false);
    setBusca("");
    setAbaMobile("mapa");
    deveEnquadrarRef.current = true;
  }

  // Instancia o renderizador conforme a decisão automática do adaptador.
  React.useEffect(() => {
    const container = mapContainerRef.current;
    if (!container) return;
    setMapaPronto(false);
    setErroMapa(null);
    jaProntoRef.current = false;
    mapInstanceRef.current?.destruir();
    mapInstanceRef.current = null;
    container.replaceChildren();

    const aoErro = (erro: Error) => {
      if (provedor.id === "google") {
        setGoogleFalhou(true);
        return;
      }
      if (provedor.id === "openfreemap") {
        setOpenFreeMapIndisponivel(true);
        return;
      }
      setErroMapa(`Não foi possível carregar o mapa (${erro.message}).`);
    };

    const opcoes = {
      container,
      provedor,
      tema,
      dados: dadosRef.current,
      visibilidade: visibilidadeRef.current,
      chaveGoogle: CHAVE_GOOGLE,
      aoSelecionarParada: (id: string) => abrirDetalhe(id),
      aoPronto: () => {
        setMapaPronto(true);
        if (!jaProntoRef.current) {
          jaProntoRef.current = true;
          window.__pocProntoEm = performance.now() - INICIO_POC;
        }
      },
      aoErro,
    };

    try {
      const instancia =
        provedor.id === "google" ? criarMapaGoogle(opcoes) : criarMapaMaplibre(opcoes);
      mapInstanceRef.current = instancia;
    } catch (erro) {
      aoErro(erro instanceof Error ? erro : new Error("renderizador_falhou"));
    }

    const aoRedimensionar = () => mapInstanceRef.current?.redimensionar();
    window.addEventListener("resize", aoRedimensionar);
    return () => {
      window.removeEventListener("resize", aoRedimensionar);
      mapInstanceRef.current?.destruir();
      mapInstanceRef.current = null;
    };
    // `abrirDetalhe` é estável pelos setters do React; não recria o mapa a cada seleção.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [provedor.id, tema, tentativa]);

  // Atualiza dados/visibilidade sem recriar o mapa (troca de carga, seleção, legenda).
  React.useEffect(() => {
    mapInstanceRef.current?.definirDados(dadosMapa);
  }, [dadosMapa]);

  React.useEffect(() => {
    mapInstanceRef.current?.definirVisibilidade(visibilidade);
  }, [visibilidade]);

  const deveEnquadrarRef = React.useRef(false);
  React.useEffect(() => {
    if (primeiraCargaRef.current) {
      primeiraCargaRef.current = false;
      return;
    }
    if (!deveEnquadrarRef.current) return;
    deveEnquadrarRef.current = false;
    requestAnimationFrame(() => {
      mapInstanceRef.current?.enquadrarRota(paddingDoMapa(detalheAberto));
    });
    // Só a troca de carga deve reenquadrar; `detalheAberto` é lido no momento do clique.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cargaId]);

  // Esc fecha camadas/detalhe e devolve o foco ao gatilho.
  React.useEffect(() => {
    if (!detalheAberto && !camadasAberto) return;
    const aoTeclar = (ev: KeyboardEvent) => {
      if (ev.key !== "Escape") return;
      // O painel de camadas fica acima do drawer; Esc fecha o que está na frente.
      if (camadasAberto) {
        ev.preventDefault();
        setCamadasAberto(false);
        botaoCamadasRef.current?.focus();
      } else if (detalheAberto) {
        ev.preventDefault();
        fecharDetalhe();
      }
    };
    window.addEventListener("keydown", aoTeclar);
    return () => window.removeEventListener("keydown", aoTeclar);
  }, [detalheAberto, camadasAberto]);

  React.useEffect(() => {
    window.__pocEstado = {
      pronto: mapaPronto,
      provedor: provedor.id,
      tema,
      paradaSelecionada: paradaId,
      cargaSelecionada: cargaId,
    };
  }, [mapaPronto, provedor.id, tema, paradaId, cargaId]);

  function alternarEstado(estado: EstadoDoPino) {
    setOcultos((anterior) => {
      const proximo = new Set(anterior);
      if (proximo.has(estado)) proximo.delete(estado);
      else proximo.add(estado);
      return proximo;
    });
  }

  const paradasDaCarga = carga.paradas;
  const foraDoMapa = paradasDaCarga.filter((p) => p.lat == null || p.lng == null);
  const contagemPorEstado = React.useMemo(() => {
    const contagem = Object.fromEntries(LEGENDA.map((e) => [e, 0])) as Record<EstadoDoPino, number>;
    for (const p of paradasDaCarga) contagem[p.estado] += 1;
    return contagem;
  }, [paradasDaCarga]);

  const termo = busca.trim().toLowerCase();
  const paradasVisiveis = paradasDaCarga.filter((p) => {
    if (p.lat == null || p.lng == null) return false;
    if (ocultos.has(p.estado) && p.id !== paradaId) return false;
    if (!termo) return true;
    return (
      p.cliente.toLowerCase().includes(termo) ||
      p.endereco.toLowerCase().includes(termo) ||
      p.cidade.toLowerCase().includes(termo) ||
      p.pedidos.some((ped) => String(ped.numero).includes(termo))
    );
  });

  const entregues = paradasDaCarga.filter((p) => p.estado === "entregue").length;
  const totalParadas = paradasDaCarga.length;

  function selecionarParada(id: string, gatilho: HTMLElement) {
    gatilhoDetalheRef.current = gatilho;
    setParadaId(id);
    setDetalheAberto(true);
    const p = paradasDaCarga.find((x) => x.id === id);
    if (p && p.lat != null && p.lng != null) {
      mapInstanceRef.current?.focarParada(
        id,
        typeof window !== "undefined" && window.innerWidth < 1024
          ? {
              top: 12,
              bottom: Math.round((mapContainerRef.current?.clientHeight ?? window.innerHeight) * 0.78),
              left: 16,
              right: 16,
            }
          : undefined,
      );
    }
  }

  return (
    <div className="flex h-[100dvh] w-full flex-col overflow-hidden bg-background text-text">
      <header className="relative z-30 flex shrink-0 flex-wrap items-center gap-x-3 gap-y-2 border-b border-border bg-surface px-3 py-2 lg:flex-nowrap lg:px-4">
        <div className="flex min-w-0 items-center gap-2">
          <span
            aria-hidden
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-accent text-accent-fg"
          >
            <Truck size={17} />
          </span>
          <div className="min-w-0">
            <p className="hidden text-[12px] leading-tight font-medium tracking-wide text-muted-foreground uppercase sm:block">
              Expedição · Live Ops
            </p>
            <h1 className="truncate text-[15px] leading-tight font-semibold text-text">
              <span className="sm:hidden">Expedição</span>
              <span className="hidden sm:inline">Central de cargas</span>
            </h1>
          </div>
        </div>

        <div className="ml-auto flex flex-wrap items-center justify-end gap-1.5 sm:gap-2">
          <span className="hidden text-[12px] text-muted-foreground xl:inline">
            {CARGAS.filter((c) => c.status === "em_rota").length} cargas em rota ·{" "}
            {paradasDaCarga.length} paradas na carga {String(carga.numero).padStart(3, "0")}
          </span>

          <span
            className={cn(
              "hidden items-center gap-1.5 rounded-full border border-border bg-muted px-2.5 py-1 text-[12px] font-medium text-text md:inline-flex",
            )}
            title={degradacao ?? "Provedor principal ativo"}
          >
            <span
              aria-hidden
              className={cn(
                "h-1.5 w-1.5 rounded-full",
                escolha.principal ? "bg-success" : "bg-warning",
              )}
            />
            {provedor.rotulo}
            {escolha.principal ? "" : " · degradação"}
          </span>

          <div
            role="group"
            aria-label="Alternar entre mapa e lista"
            className="inline-flex shrink-0 rounded-xl border border-border bg-muted p-0.5 lg:hidden"
          >
            <button
              type="button"
              aria-pressed={abaMobile === "mapa"}
              onClick={() => setAbaMobile("mapa")}
              className={cn(
                "inline-flex min-h-11 min-w-11 items-center justify-center gap-1 rounded-[10px] px-2 text-[12px] font-medium focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
                abaMobile === "mapa" ? "bg-surface text-text shadow-sm" : "text-muted-foreground",
              )}
            >
              <MapPin size={15} aria-hidden /> Mapa
            </button>
            <button
              type="button"
              aria-pressed={abaMobile === "lista"}
              onClick={() => setAbaMobile("lista")}
              className={cn(
                "inline-flex min-h-11 min-w-11 items-center justify-center gap-1 rounded-[10px] px-2 text-[12px] font-medium focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
                abaMobile === "lista" ? "bg-surface text-text shadow-sm" : "text-muted-foreground",
              )}
            >
              <List size={15} aria-hidden /> Lista
            </button>
          </div>

          <button
            type="button"
            onClick={() => setTema((atual) => (atual === "claro" ? "escuro" : "claro"))}
            aria-label={tema === "claro" ? "Usar tema escuro" : "Usar tema claro"}
            title={tema === "claro" ? "Usar tema escuro" : "Usar tema claro"}
            className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-border bg-surface text-text hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background focus-visible:outline-none lg:h-9 lg:w-9"
          >
            {tema === "claro" ? <Moon size={17} aria-hidden /> : <Sun size={17} aria-hidden />}
          </button>

          <button
            ref={botaoCamadasRef}
            type="button"
            aria-label="Camadas e legenda"
            aria-expanded={camadasAberto}
            aria-controls="poc-camadas"
            onClick={() => setCamadasAberto((v) => !v)}
            className="inline-flex h-11 min-w-11 shrink-0 items-center justify-center gap-1.5 rounded-xl border border-border bg-surface px-2.5 text-[13px] font-medium text-text hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background focus-visible:outline-none lg:h-9 lg:px-3"
          >
            <List size={16} aria-hidden />
            <span className="hidden sm:inline" aria-hidden="true">
              Camadas
            </span>
          </button>
        </div>
      </header>

      {degradacao ? (
        <div
          role="status"
          className="relative z-30 flex shrink-0 items-start gap-2 border-b border-warning/40 bg-warning-bg px-3 py-2 text-[12px] leading-snug text-warning-fg lg:px-4"
        >
          <Warning size={15} aria-hidden className="mt-0.5 shrink-0" />
          <p className="min-w-0">{degradacao}</p>
        </div>
      ) : null}

      <main
        className={cn(
          "relative min-h-0 flex-1 overflow-hidden lg:grid lg:h-full lg:grid-rows-1",
          detalheAberto
            ? "lg:grid-cols-[304px_minmax(0,1fr)_368px]"
            : "lg:grid-cols-[304px_minmax(0,1fr)]",
        )}
      >
        <div
          role="region"
          aria-label="Mapa da operação"
          data-poc-mapa="true"
          data-provedor-mapa={provedor.id}
          className="absolute inset-0 z-0 isolate lg:relative lg:inset-auto lg:col-start-2 lg:row-start-1 lg:z-0 lg:h-full lg:w-full"
        >
          {/* O MapLibre aplica `.maplibregl-map { position: relative }` no
              contêiner; o wrapper externo é que faz o papel de célula do grid
              no desktop e de canvas absoluto no mobile. */}
          <div
            ref={mapContainerRef}
            data-testid="poc-map"
            data-mapa-pronto={mapaPronto ? "true" : "false"}
            data-provedor={provedor.id}
            className="h-full w-full"
          />
        </div>

        {!mapaPronto && !erroMapa ? (
          <div
            role="status"
            aria-live="polite"
            className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center bg-background/65 backdrop-blur-[2px]"
          >
            <div className="flex items-center gap-2 rounded-2xl border border-border bg-surface px-4 py-3 text-sm text-text shadow-sm">
              <span
                aria-hidden
                className="inline-block h-4 w-4 animate-spin rounded-full border-2 border-border border-t-accent"
              />
              Carregando mapa…
            </div>
          </div>
        ) : null}

        {erroMapa ? (
          <div
            role="alert"
            className="absolute inset-0 z-30 flex items-center justify-center bg-background p-4"
          >
            <div className="max-w-sm rounded-2xl border border-border bg-surface p-4 text-sm shadow-sm">
              <p className="font-semibold text-text">Não foi possível carregar o mapa.</p>
              <p className="mt-1 text-muted-foreground">{erroMapa}</p>
              <button
                type="button"
                onClick={() => {
                  setErroMapa(null);
                  setTentativa((n) => n + 1);
                }}
                className="mt-3 inline-flex min-h-11 items-center rounded-xl bg-accent px-3 py-2 text-[13px] font-medium text-accent-fg focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:outline-none"
              >
                Tentar novamente
              </button>
            </div>
          </div>
        ) : null}

        {/* FILA / PARADAS — painel esquerdo no desktop, tela cheia na aba Lista do mobile */}
        <aside
          aria-label="Cargas e paradas"
          className={cn(
            "absolute z-20 flex flex-col gap-2 overflow-y-auto bg-background/95 p-3 backdrop-blur-sm lg:relative lg:inset-auto lg:z-auto lg:col-start-1 lg:row-start-1 lg:h-full lg:w-auto lg:overflow-hidden lg:border-r lg:border-border lg:bg-surface lg:p-3 lg:backdrop-blur-none",
            abaMobile === "lista" ? "inset-0 flex" : "inset-x-0 bottom-0 top-auto hidden lg:flex",
          )}
        >
          <section className="rounded-2xl border border-border bg-surface/95 p-3 shadow-sm backdrop-blur-sm">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="text-[12px] font-medium tracking-wide text-muted-foreground uppercase">
                  Carga {String(carga.numero).padStart(3, "0")}
                </p>
                <h2 className="mt-0.5 truncate text-[15px] font-semibold text-text">
                  {carga.motorista} · {carga.veiculoTipo} {carga.placa}
                </h2>
              </div>
              <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-info-bg px-2.5 py-1 text-[12px] font-semibold text-info-fg">
                <span aria-hidden className="h-1.5 w-1.5 rounded-full bg-info" />
                Em rota
              </span>
            </div>

            <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-muted-foreground">
              <span className="tabular-nums">
                {entregues}/{totalParadas} entregues
              </span>
              {carga.rota ? (
                <>
                  <span className="inline-flex items-center gap-1 tabular-nums">
                    <Crosshair size={13} aria-hidden />
                    {formatarDistancia(carga.rota.distanciaM)} · {formatarDuracao(carga.rota.duracaoS)}
                  </span>
                  <span>OSRM · calculada às {formatarHora(carga.rota.calculadoEm)}</span>
                </>
              ) : (
                <span className="text-warning-fg">Rota ainda não calculada</span>
              )}
            </div>

            <div className="mt-2 flex items-center gap-2">
              <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted">
                <div
                  className="h-full rounded-full bg-accent"
                  style={{ width: `${totalParadas > 0 ? Math.round((entregues / totalParadas) * 100) : 0}%` }}
                />
              </div>
              <span className="text-[12px] text-muted-foreground">
                {formatarHora(carga.rotaPublicadaEm)} · v{carga.versaoRota}
              </span>
            </div>
          </section>

          <section className="rounded-2xl border border-border bg-surface/95 p-2 shadow-sm backdrop-blur-sm">
            <div className="space-y-1">
              {CARGAS.map((c) => {
                const selecionada = c.id === cargaId;
                const feitas = c.paradas.filter((p) => p.estado === "entregue").length;
                return (
                  <button
                    key={c.id}
                    type="button"
                    aria-pressed={selecionada}
                    onClick={() => selecionarCarga(c.id)}
                    className={cn(
                      "flex min-h-11 w-full items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-left transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
                      selecionada ? "bg-accent-soft text-text" : "text-muted-foreground hover:bg-muted/60",
                    )}
                  >
                    <span className="min-w-0">
                      <span className="block truncate text-[13px] font-semibold text-text">
                        Carga {String(c.numero).padStart(3, "0")} · {c.motorista}
                      </span>
                      <span className="block truncate text-[12px] text-muted-foreground">
                        {c.ultimaPosicao
                          ? `Último sinal ${formatarHora(c.ultimaPosicao.em)}`
                          : "Sem sinal desde a publicação"}
                        {" · "}
                        {feitas}/{c.paradas.length} entregues
                      </span>
                    </span>
                    {selecionada ? <CheckCircle size={16} aria-hidden className="shrink-0 text-accent-ink" /> : null}
                  </button>
                );
              })}
            </div>
          </section>

          <section className="flex min-h-0 flex-1 flex-col rounded-2xl border border-border bg-surface/95 shadow-sm backdrop-blur-sm">
            <div className="border-b border-border p-3">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-[13px] font-semibold text-text">
                  Paradas da carga{" "}
                  <span className="font-normal text-muted-foreground tabular-nums">
                    ({paradasDaCarga.length})
                  </span>
                </h3>
                <span className="text-[12px] text-muted-foreground">ordem da rua</span>
              </div>
              <div className="relative mt-2">
                <label htmlFor="poc-busca" className="sr-only">
                  Buscar cliente, endereço ou pedido
                </label>
                <MagnifyingGlass
                  size={15}
                  aria-hidden
                  className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-muted-foreground"
                />
                <input
                  id="poc-busca"
                  type="search"
                  value={busca}
                  onChange={(e) => setBusca(e.target.value)}
                  placeholder="Buscar cliente, endereço ou pedido"
                  className="h-11 w-full rounded-xl border border-border-control bg-surface pr-3 pl-9 text-[13px] text-text placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none lg:h-9 lg:text-[12px]"
                />
              </div>
            </div>

            <div
              tabIndex={0}
              aria-label="Lista de paradas da carga"
              className="min-h-0 flex-1 overflow-y-auto p-2 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring focus-visible:outline-none"
            >
              {paradasVisiveis.length === 0 ? (
                <div className="rounded-xl border border-dashed border-border px-3 py-6 text-center text-[13px] text-muted-foreground">
                  <p>Nenhuma parada encontrada com esse termo.</p>
                  <button
                    type="button"
                    onClick={() => setBusca("")}
                    className="mt-2 inline-flex min-h-11 items-center rounded-lg px-2 text-[13px] font-medium text-accent-ink underline underline-offset-4 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                  >
                    Limpar busca
                  </button>
                </div>
              ) : (
                <ul className="space-y-1.5">
                  {paradasVisiveis.map((p) => {
                    const token = PINOS[p.estado];
                    const selecionada = p.id === paradaId;
                    const valor = p.pedidos.reduce((soma, ped) => soma + ped.valorCents, 0);
                    return (
                      <li key={p.id}>
                        <button
                          type="button"
                          data-parada-id={p.id}
                          aria-current={selecionada ? "true" : undefined}
                          onClick={(e) => selecionarParada(p.id, e.currentTarget)}
                          className={cn(
                            "flex min-h-11 w-full items-start gap-2.5 rounded-xl border px-2.5 py-2 text-left transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-surface focus-visible:outline-none",
                            selecionada
                              ? "border-accent bg-accent-soft"
                              : "border-transparent hover:bg-muted/60",
                          )}
                        >
                          <span
                            aria-hidden
                            className="mt-0.5 inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[12px] font-bold"
                            style={{ background: corDoEstadoCss(p.estado), color: "var(--map-pin-text)" }}
                          >
                            {token.simbolo ?? p.ordem}
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="flex items-start justify-between gap-2">
                              <span className="min-w-0 truncate text-[13px] font-semibold text-text">
                                {p.ordem}. {p.cliente}
                              </span>
                              <span className="shrink-0 text-[12px] text-muted-foreground tabular-nums">
                                {p.eta ?? "—"}
                              </span>
                            </span>
                            <span className="block truncate text-[12px] text-muted-foreground">
                              {p.endereco} · {p.cidade}
                            </span>
                            <span className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[12px]">
                              <span className={cn("font-medium", classeTextoEstado(p.estado))}>
                                {token.rotulo}
                              </span>
                              <span className="text-muted-foreground tabular-nums">
                                {p.pedidos.length} {p.pedidos.length === 1 ? "pedido" : "pedidos"} ·{" "}
                                {formatarMoeda(valor)}
                              </span>
                            </span>
                          </span>
                          <ArrowRight size={15} aria-hidden className="mt-1 shrink-0 text-muted-foreground" />
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}

              {foraDoMapa.length > 0 ? (
                <div className="mt-3 rounded-xl border border-warning/40 bg-warning-bg/70 p-2">
                  <p className="flex items-center gap-1.5 px-1 text-[12px] font-semibold text-warning-fg">
                    <Warning size={14} aria-hidden /> Fora do mapa ({foraDoMapa.length}) — sem pino inventado
                  </p>
                  <ul className="mt-1 space-y-1">
                    {foraDoMapa.map((p) => {
                      const selecionada = p.id === paradaId;
                      return (
                        <li key={p.id}>
                          <button
                            type="button"
                            data-parada-id={p.id}
                            onClick={(e) => selecionarParada(p.id, e.currentTarget)}
                            className={cn(
                              "flex min-h-11 w-full items-center justify-between gap-2 rounded-lg px-2 py-2 text-left text-[12px] focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
                              selecionada ? "bg-surface text-text" : "text-text hover:bg-surface/70",
                            )}
                          >
                            <span className="min-w-0">
                              <span className="block truncate font-semibold">{p.cliente}</span>
                              <span className="block truncate text-muted-foreground">{p.endereco}</span>
                            </span>
                            <span className="shrink-0 font-medium text-warning-fg">Sem localização</span>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              ) : null}
            </div>
          </section>
        </aside>

        {/* CONTROLES DO MAPA */}
        <div
          className={cn(
            "absolute top-3 z-20 flex-col gap-1.5",
            abaMobile === "lista" ? "hidden lg:flex" : "flex",
            detalheAberto ? "right-3 lg:right-[388px]" : "right-3",
          )}
          role="group"
          aria-label="Controles do mapa"
        >
          <button
            ref={botaoZoomRef}
            type="button"
            aria-label="Aumentar zoom"
            title="Aumentar zoom"
            onClick={() => mapInstanceRef.current?.zoomIn()}
            className="inline-flex h-11 w-11 items-center justify-center rounded-xl border border-border bg-surface text-text shadow-sm hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none lg:h-9 lg:w-9"
          >
            <Plus size={17} aria-hidden />
          </button>
          <button
            type="button"
            aria-label="Diminuir zoom"
            title="Diminuir zoom"
            onClick={() => mapInstanceRef.current?.zoomOut()}
            className="inline-flex h-11 w-11 items-center justify-center rounded-xl border border-border bg-surface text-text shadow-sm hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none lg:h-9 lg:w-9"
          >
            <span aria-hidden className="text-[18px] leading-none">
              −
            </span>
          </button>
          <button
            type="button"
            aria-label="Enquadrar rota da carga"
            title="Enquadrar rota"
            onClick={() => mapInstanceRef.current?.enquadrarRota(paddingDoMapa(detalheAberto))}
            className="inline-flex h-11 w-11 items-center justify-center rounded-xl border border-border bg-surface text-text shadow-sm hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none lg:h-9 lg:w-9"
          >
            <Crosshair size={17} aria-hidden />
          </button>
          <button
            type="button"
            aria-label="Visão geral com agrupamento de paradas"
            title="Visão geral (clusters)"
            onClick={() => mapInstanceRef.current?.enquadrarTudo(paddingDoMapa(detalheAberto))}
            className="inline-flex h-11 w-11 items-center justify-center rounded-xl border border-border bg-surface text-text shadow-sm hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none lg:h-9 lg:w-9"
          >
            <ArrowsOutSimple size={17} aria-hidden />
          </button>
        </div>

        {/* PAINEL DE CAMADAS E LEGENDA */}
        {camadasAberto ? (
          <section
            id="poc-camadas"
            aria-label="Camadas e legenda"
            onKeyDown={(ev) => {
              if (ev.key === "Escape") {
                ev.stopPropagation();
                setCamadasAberto(false);
                botaoCamadasRef.current?.focus();
              }
            }}
            className={cn(
              "absolute top-3 z-40 w-72 max-w-[calc(100%-24px)] rounded-2xl border border-border bg-surface p-3 text-[13px] shadow-lg",
              detalheAberto ? "right-3 lg:right-[388px]" : "right-3",
            )}
          >
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-[13px] font-semibold text-text">Camadas e legenda</h2>
              <button
                type="button"
                aria-label="Fechar camadas"
                onClick={() => {
                  setCamadasAberto(false);
                  botaoCamadasRef.current?.focus();
                }}
                className="inline-flex h-11 w-11 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none lg:h-9 lg:w-9"
              >
                <X size={16} aria-hidden />
              </button>
            </div>

            <div className="mt-1 space-y-1">
              <label className="flex min-h-11 cursor-pointer items-center gap-2 rounded-lg px-1">
                <input
                  type="checkbox"
                  checked={mostrarRota}
                  onChange={(e) => setMostrarRota(e.target.checked)}
                  className="h-6 w-6 accent-[var(--map-state-next)]"
                />
                <span>Mostrar rota OSRM</span>
              </label>
              <label className="flex min-h-11 cursor-pointer items-center gap-2 rounded-lg px-1">
                <input
                  type="checkbox"
                  checked={mostrarParadas}
                  onChange={(e) => setMostrarParadas(e.target.checked)}
                  className="h-6 w-6 accent-[var(--map-state-next)]"
                />
                <span>Mostrar paradas e motorista</span>
              </label>
            </div>

            <div className="mt-1 border-t border-border pt-2">
              <p className="text-[12px] font-medium text-muted-foreground">
                Filtrar estados no mapa
              </p>
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                {LEGENDA.map((estado) => {
                  const token = PINOS[estado];
                  const ativo = !ocultos.has(estado);
                  return (
                    <button
                      key={estado}
                      type="button"
                      aria-pressed={ativo}
                      onClick={() => alternarEstado(estado)}
                      className={cn(
                        "inline-flex min-h-11 items-center gap-1.5 rounded-full border px-2 py-1 text-[12px] focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none lg:min-h-7",
                        ativo
                          ? "border-border bg-muted text-text"
                          : "border-dashed border-border text-muted-foreground line-through",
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
                        {token.simbolo ?? ""}
                      </span>
                      {token.rotulo} ({contagemPorEstado[estado]})
                    </button>
                  );
                })}
              </div>
            </div>

            <p className="mt-2 flex items-start gap-1.5 border-t border-border pt-2 text-[12px] text-muted-foreground">
              <Info size={14} aria-hidden className="mt-0.5 shrink-0" />
              Google Maps é o provedor principal; sem chave ou com quota esgotada o adaptador degrada
              automaticamente para OpenFreeMap/OSM.
            </p>
          </section>
        ) : null}

        {/* BOTTOM SHEET COLAPSADO (mobile, detalhe fechado) */}
        {abaMobile === "mapa" && !detalheAberto ? (
          <section
            aria-label="Resumo da parada selecionada"
            className="absolute inset-x-0 bottom-0 z-20 rounded-t-2xl border-t border-border bg-surface/97 p-4 shadow-lg backdrop-blur-sm lg:hidden"
          >
            {paradaSelecionada ? (
              <div className="flex items-start gap-3">
                <span
                  aria-hidden
                  className="mt-0.5 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[13px] font-bold"
                  style={{ background: corDoEstadoCss(paradaSelecionada.estado), color: "var(--map-pin-text)" }}
                >
                  {PINOS[paradaSelecionada.estado].simbolo ?? paradaSelecionada.ordem}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="text-[12px] font-medium text-muted-foreground">
                    Parada {paradaSelecionada.ordem} · {PINOS[paradaSelecionada.estado].rotulo}
                  </p>
                  <h2 className="truncate text-[15px] font-semibold text-text">
                    {paradaSelecionada.cliente}
                  </h2>
                  <p className="truncate text-[12px] text-muted-foreground">
                    {paradaSelecionada.endereco} · {paradaSelecionada.cidade}
                  </p>
                </div>
              </div>
            ) : (
              <p className="text-[13px] text-muted-foreground">Selecione uma parada no mapa.</p>
            )}
            <div className="mt-3 flex items-center gap-2">
              {paradaSelecionada ? (
                <button
                  type="button"
                  data-poc-ver-detalhes="true"
                  onClick={(e) => {
                    gatilhoDetalheRef.current = e.currentTarget;
                    setDetalheAberto(true);
                    const p = paradaSelecionadaRef.current;
                    if (p && p.lat != null && p.lng != null) {
                      requestAnimationFrame(() => {
                        mapInstanceRef.current?.focarParada(p.id, {
                          top: 12,
                          bottom: Math.round(
                            (mapContainerRef.current?.clientHeight ?? window.innerHeight) * 0.78,
                          ),
                          left: 16,
                          right: 16,
                        });
                      });
                    }
                  }}
                  className="inline-flex min-h-11 flex-1 items-center justify-center gap-1.5 rounded-xl bg-accent px-3 text-[13px] font-semibold text-accent-fg focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:outline-none"
                >
                  Ver detalhes <ArrowRight size={15} aria-hidden />
                </button>
              ) : null}
              <button
                type="button"
                onClick={() => setAbaMobile("lista")}
                className="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl border border-border px-3 text-[13px] font-medium text-text focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
              >
                <List size={15} aria-hidden /> Lista
              </button>
            </div>
          </section>
        ) : null}

        {/* DRAWER DE DETALHE (direita no desktop; bottom sheet no mobile) */}
        <div
          id="poc-drawer"
          role="dialog"
          aria-label={
            paradaSelecionada ? `Detalhes de ${paradaSelecionada.cliente}` : "Detalhes da carga"
          }
          className={cn(
            "absolute z-30 flex-col overflow-hidden border border-border bg-surface shadow-xl",
            "inset-x-0 bottom-0 max-h-[74%] rounded-t-2xl lg:relative lg:inset-auto lg:z-auto lg:col-start-3 lg:row-start-1 lg:h-full lg:w-auto lg:max-h-none lg:rounded-none lg:border-y-0 lg:border-r-0 lg:border-l lg:border-border lg:shadow-none",
            detalheAberto
              ? abaMobile === "lista"
                ? "hidden lg:flex"
                : "flex"
              : "hidden",
          )}
        >
          {paradaSelecionada ? (
            <DetalheDaParada
              parada={paradaSelecionada}
              carga={carga}
              aoFechar={fecharDetalhe}
            />
          ) : (
            <div className="p-4 text-sm text-muted-foreground">Nenhuma parada selecionada.</div>
          )}
        </div>
      </main>

      <footer className="relative z-30 flex shrink-0 flex-wrap items-center justify-between gap-x-3 gap-y-0.5 border-t border-border bg-surface px-3 py-1.5 text-[12px] leading-snug text-muted-foreground lg:px-4">
        <span
          className="[&_a]:text-muted-foreground [&_a]:underline [&_a]:underline-offset-2"
          dangerouslySetInnerHTML={{ __html: provedor.atribuicao }}
        />
        <span className="tabular-nums">
          POC F0 · dados fictícios · {provedor.rotulo} · {mapaPronto ? "pronto" : "carregando"}
        </span>
      </footer>
    </div>
  );
}

function DetalheDaParada({
  parada,
  carga,
  aoFechar,
}: {
  parada: ParadaPoc;
  carga: CargaPoc;
  aoFechar: () => void;
}) {
  const token = PINOS[parada.estado];
  const totalCents = parada.pedidos.reduce((soma, p) => soma + p.valorCents, 0);
  const semCoordenada = parada.lat == null || parada.lng == null;

  return (
    <>
      <div className="flex shrink-0 items-start justify-between gap-2 border-b border-border px-4 py-3">
        <div className="min-w-0">
          <p className="text-[12px] font-medium tracking-wide text-muted-foreground uppercase">
            Parada {parada.ordem} · Carga {String(carga.numero).padStart(3, "0")}
          </p>
          <h2 className="mt-0.5 text-[16px] leading-tight font-semibold text-text">
            {parada.cliente}
          </h2>
        </div>
        <button
          type="button"
          aria-label="Fechar detalhes"
          title="Fechar detalhes"
          onClick={aoFechar}
          className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-border text-text hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none lg:h-9 lg:w-9"
        >
          <X size={17} aria-hidden />
        </button>
      </div>

      <div
        tabIndex={0}
        aria-label="Conteúdo dos detalhes da parada"
        className="min-h-0 flex-1 overflow-y-auto p-4 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring focus-visible:outline-none"
      >
        <div className="flex flex-wrap items-center gap-2">
          <span
            className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[12px] font-semibold"
            style={{ background: corDoEstadoCss(parada.estado), color: "var(--map-pin-text)" }}
          >
            {token.simbolo ? <span aria-hidden>{token.simbolo}</span> : null}
            {token.rotulo}
          </span>
          {parada.eta ? (
            <span className="rounded-full bg-muted px-2.5 py-1 text-[12px] text-muted-foreground tabular-nums">
              ETA {parada.eta}
            </span>
          ) : null}
        </div>

        <div className="mt-3 space-y-1.5 text-[13px]">
          <p className="flex items-start gap-1.5 text-text">
            <MapPin size={15} aria-hidden className="mt-0.5 shrink-0 text-muted-foreground" />
            <span>
              {parada.endereco}
              <span className="block text-[12px] text-muted-foreground">{parada.cidade}</span>
            </span>
          </p>
          <p className="flex items-start gap-1.5 text-muted-foreground">
            <Truck size={15} aria-hidden className="mt-0.5 shrink-0" />
            <span>
              {carga.motorista} · {carga.veiculoTipo} {carga.placa}
              <span className="block text-[12px]">
                Versão {carga.versaoRota} publicada às {formatarHora(carga.rotaPublicadaEm)} ·{" "}
                {carga.ultimaPosicao
                  ? `último sinal ${formatarHora(carga.ultimaPosicao.em)}`
                  : "sem sinal desde a publicação"}
              </span>
            </span>
          </p>
        </div>

        {semCoordenada ? (
          <div className="mt-3 rounded-xl border border-warning/40 bg-warning-bg p-3 text-[12px] text-warning-fg">
            <p className="flex items-start gap-1.5 font-semibold">
              <Warning size={15} aria-hidden className="mt-0.5 shrink-0" />
              Fora do mapa — sem pino inventado
            </p>
            <p className="mt-1 leading-snug">{parada.semCoordenadaMotivo}</p>
          </div>
        ) : null}

        <section className="mt-4">
          <h3 className="text-[12px] font-semibold tracking-wide text-muted-foreground uppercase">
            Pedidos
          </h3>
          <ul className="mt-1.5 space-y-1.5">
            {parada.pedidos.map((pedido) => (
              <li
                key={pedido.numero}
                className="flex items-center justify-between gap-2 rounded-xl border border-border bg-muted/40 px-3 py-2 text-[13px]"
              >
                <span className="font-medium text-text tabular-nums">Pedido {pedido.numero}</span>
                <span className="text-muted-foreground tabular-nums">{formatarMoeda(pedido.valorCents)}</span>
              </li>
            ))}
          </ul>
          <p className="mt-1.5 text-right text-[12px] text-muted-foreground tabular-nums">
            Total {formatarMoeda(totalCents)}
          </p>
        </section>

        <section className="mt-4">
          <h3 className="text-[12px] font-semibold tracking-wide text-muted-foreground uppercase">
            Linha do tempo
          </h3>
          <ol className="mt-2 space-y-2.5">
            {parada.timeline.map((evento) => {
              const { Icone, classe } = rotuloDoEvento(evento);
              return (
                <li key={evento.id} className="flex items-start gap-2.5">
                  <span
                    className={cn(
                      "mt-0.5 inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-muted",
                      classe,
                    )}
                  >
                    <Icone size={14} aria-hidden />
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="text-[13px] leading-snug font-medium text-text">{evento.titulo}</p>
                    {evento.descricao ? (
                      <p className="text-[12px] leading-snug text-muted-foreground">{evento.descricao}</p>
                    ) : null}
                    <p className="mt-0.5 text-[12px] text-muted-foreground tabular-nums">
                      {formatarDataHora(evento.dataHora)}
                      {evento.autor ? ` · ${evento.autor}` : ""}
                    </p>
                  </div>
                </li>
              );
            })}
          </ol>
        </section>

        <p className="mt-4 rounded-xl bg-muted/50 px-3 py-2 text-[12px] leading-snug text-muted-foreground">
          F1 somente leitura: esta POC não cria, edita, publica nem inicia rota.
        </p>
      </div>
    </>
  );
}

// Monta a bancada apenas no browser.
const raiz = document.getElementById("raiz");
if (raiz) {
  createRoot(raiz).render(<BancadaPoc />);
}
