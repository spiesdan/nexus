"use client";

import * as React from "react";

import { DetalheCarga } from "@/components/expedicao/live-ops/DetalheCarga";
import { MapaLiveOps } from "@/components/expedicao/live-ops/MapaLiveOps";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { Skeleton } from "@/components/ui/skeleton";
import { useTagDeIdioma } from "@/hooks/i18n/useLocaleDeData";
import {
  estadoDoPinoDaParada,
  rotuloDoStatusDaCarga,
  sinalDaPosicao,
  type CargaDoMapa,
  type MetaDoMapa,
  type ParadaDoMapa,
  type ParametrosDoMapa,
  type RespostaDoMapa,
} from "@/lib/expedicao/live-ops/contrato";
import { IDS_NUCLEARES } from "@/lib/expedicao/live-ops/fixtures";
import { criarFonteFixtures, type FonteLiveOps } from "@/lib/expedicao/live-ops/fonte";
import { criarFonteApi } from "@/lib/expedicao/live-ops/fonte-api";
import { formatarHora, formatarMoeda } from "@/lib/expedicao/live-ops/formato";
import type { OpcoesDaPrevia } from "@/lib/expedicao/live-ops/preview";
import type {
  DadosDoMapa,
  MotoristaNoMapa,
  ParadaNoMapa,
  RotaNoMapa,
} from "@/lib/mapas/renderizador-tipos";
import { PINOS } from "@/lib/rotas/pinos";
import {
  ArrowRight,
  CaretLeft,
  CaretRight,
  CircleNotch,
  Funnel,
  Info,
  List,
  MagnifyingGlass,
  MapPin,
  NavigationArrow,
  Package,
  Truck,
  Warning,
} from "@/lib/ui/icons";
import { cn } from "@/lib/utils";

const LIMITE_FILA = 20;
const LIMITE_MAPA = 200;
const INTERVALO_POLL_MS = 8_000;
const CHAVES_DE_EXCECAO = [
  "precisa_atencao",
  "montagem_parada",
  "sem_localizacao",
  "sem_motorista_veiculo",
  "prontas_para_sair",
] as const;

type AbaMobile = "mapa" | "lista";
type AbaFila = "cargas" | "pedidos" | "excecoes";
type StatusFiltro = "todas" | "em_rota" | "montando";

interface FiltrosAplicados {
  status: StatusFiltro;
  busca: string;
  cidade: string;
  equipe: string;
  de: string;
  ate: string;
  excecao: string;
}

interface RascunhoFiltros {
  status: StatusFiltro;
  cidade: string;
  equipe: string;
  de: string;
  ate: string;
}

const FILTROS_VAZIOS: FiltrosAplicados = {
  status: "todas",
  busca: "",
  cidade: "",
  equipe: "",
  de: "",
  ate: "",
  excecao: "",
};

const COR_DO_ESTADO: Record<string, string> = {
  pendente: "var(--map-state-queued)",
  proxima: "var(--map-state-next)",
  atendimento: "var(--map-state-active)",
  entregue: "var(--map-state-done)",
  problema: "var(--map-state-issue)",
};

function parametrosDoMapa(filtros: FiltrosAplicados): ParametrosDoMapa {
  return {
    status: filtros.status === "todas" ? undefined : filtros.status,
    busca: filtros.busca || undefined,
    cidade: filtros.cidade || undefined,
    equipe: filtros.equipe || undefined,
    de: filtros.de || undefined,
    ate: filtros.ate || undefined,
  };
}

function lupaDoEstado(estado: string): string {
  switch (estado) {
    case "entregue":
      return "Entregue";
    case "em_atendimento":
      return "Em atendimento";
    case "em_rota":
      return "Próxima";
    case "devolvido":
      return "Problema";
    default:
      return "Na fila";
  }
}

function IconeDaCarga({ status }: { status: string }) {
  if (status === "em_rota") return <NavigationArrow size={14} aria-hidden />;
  if (status === "montando") return <Package size={14} aria-hidden />;
  return <Truck size={14} aria-hidden />;
}

function emptyStateFields() {
  return { ...FILTROS_VAZIOS };
}

export function LiveOpsPreview({
  opcoes,
  papel,
  chaveGoogleMapa,
}: {
  opcoes: OpcoesDaPrevia;
  papel: string;
  chaveGoogleMapa?: string;
}) {
  const fonte = React.useMemo<FonteLiveOps>(
    () => (opcoes.fonte === "api" ? criarFonteApi() : criarFonteFixtures(opcoes)),
    [opcoes],
  );
  const tagIdioma = useTagDeIdioma();
  const filtrosIniciais = React.useMemo<FiltrosAplicados>(
    () => ({
      ...FILTROS_VAZIOS,
      busca: opcoes.filtroVazio ? "carga inexistente xyz" : "",
    }),
    [opcoes.filtroVazio],
  );

  const [buscaTexto, setBuscaTexto] = React.useState(filtrosIniciais.busca);
  const [filtros, setFiltros] = React.useState<FiltrosAplicados>(filtrosIniciais);
  const [rascunho, setRascunho] = React.useState<RascunhoFiltros>({
    status: "todas",
    cidade: "",
    equipe: "",
    de: "",
    ate: "",
  });
  const [filtrosAbertos, setFiltrosAbertos] = React.useState(false);
  const [erroFiltro, setErroFiltro] = React.useState<string | null>(null);
  const [abaFila, setAbaFila] = React.useState<AbaFila>("cargas");
  const [abaMobile, setAbaMobile] = React.useState<AbaMobile>("mapa");
  const [pagina, setPagina] = React.useState(1);
  const [tentativa, setTentativa] = React.useState(0);

  const [respostaMapa, setRespostaMapa] = React.useState<RespostaDoMapa | null>(null);
  const [respostaFila, setRespostaFila] = React.useState<RespostaDoMapa | null>(null);
  const [carregando, setCarregando] = React.useState(true);
  const [erro, setErro] = React.useState<string | null>(null);
  const [agoraMs, setAgoraMs] = React.useState(0);

  const [cargaSelecionadaId, setCargaSelecionadaId] = React.useState<string | null>(null);
  const [paradaSelecionadaId, setParadaSelecionadaId] = React.useState<string | null>(null);
  const [detalheAberto, setDetalheAberto] = React.useState(false);
  const [seguindo, setSeguindo] = React.useState(false);
  const [focoCargaNonce, setFocoCargaNonce] = React.useState(0);

  const gatilhoDetalheRef = React.useRef<HTMLElement | null>(null);
  const abriuDetalheRef = React.useRef(false);
  const botaoFiltrosRef = React.useRef<HTMLButtonElement | null>(null);

  // ── Leitura do mapa + fila (contrato B1) ────────────────────────────────
  React.useEffect(() => {
    let cancelado = false;
    setCarregando(true);
    setErro(null);
    setRespostaMapa(null);
    setRespostaFila(null);
    const base = parametrosDoMapa(filtros);
    Promise.all([
      fonte.consultarMapa({ ...base, limite: LIMITE_MAPA, pagina: 1 }),
      fonte.consultarMapa({ ...base, limite: LIMITE_FILA, pagina }),
    ])
      .then(([mapa, fila]) => {
        if (cancelado) return;
        setRespostaMapa(mapa);
        setRespostaFila(fila);
        setAgoraMs(Date.now());
        setCarregando(false);
      })
      .catch((e) => {
        if (cancelado) return;
        setErro(e instanceof Error ? e.message : "Falha ao carregar as cargas.");
        setCarregando(false);
      });
    return () => {
      cancelado = true;
    };
  }, [
    fonte,
    filtros.status,
    filtros.busca,
    filtros.cidade,
    filtros.equipe,
    filtros.de,
    filtros.ate,
    pagina,
    tentativa,
  ]);

  // Atualização declarada das posições (polling de 8 s ≤ 10 s do contrato;
  // em produção pode ser trocada por Realtime em shipment_positions).
  React.useEffect(() => {
    if (erro) return;
    const base = parametrosDoMapa(filtros);
    const id = window.setInterval(() => {
      fonte.avancarPosicaoDemo?.();
      Promise.all([
        fonte.consultarMapa({ ...base, limite: LIMITE_MAPA, pagina: 1 }),
        fonte.consultarMapa({ ...base, limite: LIMITE_FILA, pagina }),
      ])
        .then(([mapa, fila]) => {
          setRespostaMapa(mapa);
          setRespostaFila(fila);
          setAgoraMs(Date.now());
        })
        .catch(() => {
          // Falha silenciosa no polling mantém a última leitura conhecida.
        });
    }, INTERVALO_POLL_MS);
    return () => window.clearInterval(id);
  }, [
    fonte,
    filtros.status,
    filtros.busca,
    filtros.cidade,
    filtros.equipe,
    filtros.de,
    filtros.ate,
    pagina,
    erro,
  ]);

  React.useEffect(() => {
    const id = window.setInterval(() => setAgoraMs(Date.now()), 30_000);
    return () => window.clearInterval(id);
  }, []);

  const cargasMapa = React.useMemo(() => respostaMapa?.cargas ?? [], [respostaMapa]);
  const cargasFila = React.useMemo(() => respostaFila?.cargas ?? [], [respostaFila]);
  const totalMapa = respostaMapa?.meta.total ?? 0;
  const totalFila = respostaFila?.meta.total ?? 0;
  const limiteMin = respostaMapa?.gps_sem_sinal_minutos ?? 15;

  const cargaSelecionada = React.useMemo(
    () =>
      cargasMapa.find((c) => c.id === cargaSelecionadaId) ??
      cargasFila.find((c) => c.id === cargaSelecionadaId) ??
      null,
    [cargasMapa, cargasFila, cargaSelecionadaId],
  );

  // Seleção inicial: a carga nuclear com posição (101) se estiver no recorte.
  React.useEffect(() => {
    if (!respostaMapa || !respostaFila) return;
    if (cargaSelecionadaId) return;
    const preferida =
      [...cargasMapa, ...cargasFila].find((c) => c.id === IDS_NUCLEARES.comPosicao101) ??
      cargasMapa[0] ??
      cargasFila[0] ??
      null;
    if (preferida) setCargaSelecionadaId(preferida.id);
  }, [respostaMapa, respostaFila, cargasMapa, cargasFila, cargaSelecionadaId]);

  // Se o recorte novo não contém mais a carga selecionada, fecha o detalhe.
  React.useEffect(() => {
    if (carregando || !respostaMapa || !respostaFila) return;
    if (!cargaSelecionadaId) return;
    const existe =
      cargasMapa.some((c) => c.id === cargaSelecionadaId) ||
      cargasFila.some((c) => c.id === cargaSelecionadaId);
    if (!existe) {
      setCargaSelecionadaId(null);
      setParadaSelecionadaId(null);
      setDetalheAberto(false);
    }
  }, [carregando, respostaMapa, respostaFila, cargasMapa, cargasFila, cargaSelecionadaId]);

  const fecharDetalhe = React.useCallback(() => {
    setDetalheAberto(false);
    const gatilho = gatilhoDetalheRef.current;
    window.requestAnimationFrame(() => {
      window.requestAnimationFrame(() => {
        if (gatilho && gatilho.isConnected && gatilho.offsetParent !== null) {
          gatilho.focus();
          return;
        }
        // Gatilho desmontado (ex.: "Ver detalhes" do sheet recolhido): tenta a
        // linha da carga selecionada e, por fim, o alternador Mapa/Lista —
        // sempre checando que o alvo está visível de fato (não só no DOM).
        const linha = cargaSelecionadaId
          ? document.querySelector<HTMLElement>(`[data-f1-carga-id="${CSS.escape(cargaSelecionadaId)}"]`)
          : null;
        if (linha && linha.isConnected && linha.offsetParent !== null && linha.getBoundingClientRect().height > 0) {
          linha.focus();
          return;
        }
        const alternar = document.querySelector<HTMLElement>("[data-f1-alternar-vista] button");
        if (alternar && alternar.isConnected && alternar.offsetParent !== null) alternar.focus();
      });
    });
  }, [cargaSelecionadaId]);

  // Esc fecha o detalhe e devolve o foco ao gatilho (linha, pino ou botão).
  React.useEffect(() => {
    if (!detalheAberto) {
      abriuDetalheRef.current = false;
      return;
    }
    if (!abriuDetalheRef.current) {
      abriuDetalheRef.current = true;
      window.requestAnimationFrame(() => {
        window.requestAnimationFrame(() => {
          const visiveis = [...document.querySelectorAll<HTMLElement>("[data-f1-detalhe]")].filter(
            (el) => el.offsetParent !== null,
          );
          const titulo = visiveis[0]?.querySelector<HTMLHeadingElement>("h2[tabindex]");
          titulo?.focus();
        });
      });
    }
    const aoTeclar = (ev: KeyboardEvent) => {
      if (ev.key !== "Escape") return;
      ev.preventDefault();
      fecharDetalhe();
    };
    document.addEventListener("keydown", aoTeclar);
    return () => document.removeEventListener("keydown", aoTeclar);
  }, [detalheAberto, fecharDetalhe]);

  const selecionarCarga = React.useCallback(
    (carga: CargaDoMapa, gatilho?: HTMLElement | null) => {
      gatilhoDetalheRef.current =
        gatilho ??
        document.querySelector<HTMLElement>(`[data-f1-carga-id="${CSS.escape(carga.id)}"]`);
      setCargaSelecionadaId(carga.id);
      setParadaSelecionadaId(null);
      setSeguindo(false);
      setDetalheAberto(true);
      setFocoCargaNonce((n) => n + 1);
    },
    [],
  );

  const selecionarParada = React.useCallback(
    (parada: ParadaDoMapa, carga: CargaDoMapa, gatilho?: HTMLElement | null) => {
      // Com o detalhe já aberto, trocar a parada dentro do drawer não troca o
      // gatilho de retorno: fechar devolve o foco a quem abriu (linha ou pino).
      if (!detalheAberto) gatilhoDetalheRef.current = gatilho ?? null;
      setCargaSelecionadaId(carga.id);
      setParadaSelecionadaId(`${carga.id}::${parada.chave}`);
      setSeguindo(false);
      setDetalheAberto(true);
    },
    [detalheAberto],
  );

  const aoSelecionarParadaDoMapa = React.useCallback(
    (paradaId: string, cargaId: string) => {
      const carga =
        cargasMapa.find((c) => c.id === cargaId) ?? cargasFila.find((c) => c.id === cargaId);
      const parada = carga?.paradas.find((p) => `${carga.id}::${p.chave}` === paradaId);
      if (!carga || !parada) return;
      const el = document.querySelector<HTMLElement>(
        `[data-parada-id="${CSS.escape(paradaId)}"]`,
      );
      selecionarParada(parada, carga, el);
    },
    [cargasMapa, cargasFila, selecionarParada],
  );

  const aoArrastarMapa = React.useCallback(() => setSeguindo(false), []);
  const aoAlternarSeguir = React.useCallback(() => setSeguindo((v) => !v), []);

  function abrirFiltros() {
    setRascunho({
      status: filtros.status,
      cidade: filtros.cidade,
      equipe: filtros.equipe,
      de: filtros.de,
      ate: filtros.ate,
    });
    setErroFiltro(null);
    setFiltrosAbertos((v) => !v);
  }

  function aplicarFiltros(ev: React.FormEvent) {
    ev.preventDefault();
    if (rascunho.de && rascunho.ate && rascunho.de > rascunho.ate) {
      setErroFiltro("A data inicial não pode ser depois da data final.");
      return;
    }
    setErroFiltro(null);
    setFiltros((prev) => ({
      ...prev,
      status: rascunho.status,
      cidade: rascunho.cidade.trim(),
      equipe: rascunho.equipe.trim(),
      de: rascunho.de,
      ate: rascunho.ate,
      busca: buscaTexto.trim(),
    }));
    setPagina(1);
    setFiltrosAbertos(false);
    setDetalheAberto(false);
    setParadaSelecionadaId(null);
    setAbaFila("cargas");
  }

  function submeterBusca(ev: React.FormEvent) {
    ev.preventDefault();
    setFiltros((prev) => ({ ...prev, busca: buscaTexto.trim() }));
    setPagina(1);
    setDetalheAberto(false);
    setParadaSelecionadaId(null);
  }

  function limparFiltros() {
    setFiltros(emptyStateFields());
    setBuscaTexto("");
    setRascunho({ status: "todas", cidade: "", equipe: "", de: "", ate: "" });
    setErroFiltro(null);
    setFiltrosAbertos(false);
    setPagina(1);
    setDetalheAberto(false);
    setParadaSelecionadaId(null);
    setAbaFila("cargas");
  }

  function limparExcecao() {
    setFiltros((prev) => ({ ...prev, excecao: "" }));
  }

  // ── Dados derivados para mapa, fila e detalhe ───────────────────────────
  const temFiltroAtivo =
    filtros.status !== "todas" ||
    Boolean(filtros.busca) ||
    Boolean(filtros.cidade) ||
    Boolean(filtros.equipe) ||
    Boolean(filtros.de) ||
    Boolean(filtros.ate);
  const temRecorteAtivo = temFiltroAtivo || Boolean(filtros.excecao);

  const naRua = cargasMapa.filter((c) => c.status === "em_rota").length;
  const naDoca = cargasMapa.filter((c) => c.status === "montando").length;
  const emAtencao = new Set(
    cargasMapa.filter((c) => c.excecoes.some((e) => e.urgente)).map((c) => c.id),
  ).size;
  const metaMapa: MetaDoMapa | null = respostaMapa?.meta ?? null;

  const textoContagens =
    carregando && !respostaMapa
      ? "Carregando…"
      : respostaMapa
        ? respostaMapa.meta.truncada
          ? `${respostaMapa.meta.total} cargas ativas · ${cargasMapa.length} no mapa`
          : `${naRua} na rua · ${naDoca} na doca${emAtencao > 0 ? ` · ${emAtencao} em atenção` : ""}`
        : erro
          ? "Leitura indisponível"
          : "";

  const dadosDoMapa = React.useMemo<DadosDoMapa>(() => {
    const paradas: ParadaNoMapa[] = [];
    const rotas: RotaNoMapa[] = [];
    const motoristas: MotoristaNoMapa[] = [];
    for (const carga of cargasMapa) {
      const selecionada = carga.id === cargaSelecionadaId;
      for (const parada of carga.paradas) {
        if (parada.latitude == null || parada.longitude == null) continue;
        paradas.push({
          id: `${carga.id}::${parada.chave}`,
          cargaId: carga.id,
          ordem: parada.sequencia,
          cliente: parada.cliente_nome,
          endereco: [parada.endereco, parada.cidade].filter(Boolean).join(" · "),
          lat: parada.latitude,
          lng: parada.longitude,
          estado: estadoDoPinoDaParada(parada),
        });
      }
      for (const rota of carga.rotas) {
        if (rota.geometria && rota.geometria.length >= 2) {
          rotas.push({ cargaId: carga.id, geometria: rota.geometria, selecionada });
        }
      }
      if (carga.status === "em_rota" && carga.ultima_posicao) {
        const sinal = sinalDaPosicao(carga.ultima_posicao, carga.status, agoraMs, limiteMin);
        const semSinal = sinal.tipo === "sem_sinal";
        motoristas.push({
          cargaId: carga.id,
          numeroDaCarga: carga.numero,
          lat: carga.ultima_posicao.latitude,
          lng: carga.ultima_posicao.longitude,
          em: carga.ultima_posicao.em,
          semSinal,
          titulo: `Motorista ${carga.motorista_nome ?? "não identificado"} · Carga ${carga.numero} · última posição às ${formatarHora(carga.ultima_posicao.em, tagIdioma)}${semSinal ? ` · ${sinal.texto}` : ""}`,
        });
      }
    }
    return {
      paradas,
      rotas,
      motoristas,
      selecionadaId: paradaSelecionadaId,
      cargaSelecionadaId,
    };
  }, [cargasMapa, cargaSelecionadaId, paradaSelecionadaId, agoraMs, limiteMin]);

  const sinalSelecionada = cargaSelecionada
    ? sinalDaPosicao(cargaSelecionada.ultima_posicao, cargaSelecionada.status, agoraMs, limiteMin)
    : null;
  const podeSeguir = Boolean(
    cargaSelecionada?.status === "em_rota" && cargaSelecionada.ultima_posicao,
  );

  const gruposDeExcecao = React.useMemo(() => {
    const grupos: Array<{ chave: string; rotulo: string; cargas: CargaDoMapa[] }> = [];
    for (const chave of CHAVES_DE_EXCECAO) {
      const cargas = cargasMapa.filter((c) => c.excecoes.some((e) => e.chave === chave));
      if (cargas.length === 0) continue;
      const rotulo = cargas[0]?.excecoes.find((e) => e.chave === chave)?.rotulo ?? chave;
      grupos.push({ chave, rotulo, cargas });
    }
    return grupos;
  }, [cargasMapa]);

  const cargasDaFilaExibidas = filtros.excecao
    ? cargasFila.filter((c) => c.excecoes.some((e) => e.chave === filtros.excecao))
    : cargasFila;
  const paradasDaFila = cargasDaFilaExibidas.flatMap((carga) =>
    carga.paradas.map((parada) => ({ carga, parada })),
  );
  const rotuloExcecaoAtiva =
    gruposDeExcecao.find((g) => g.chave === filtros.excecao)?.rotulo ?? filtros.excecao;

  const estadoTela: "carregando" | "erro" | "pronto" =
    carregando && (!respostaMapa || !respostaFila)
      ? "carregando"
      : erro && (!respostaMapa || !respostaFila)
        ? "erro"
        : "pronto";

  const inicioPagina = totalFila === 0 ? 0 : (pagina - 1) * LIMITE_FILA + 1;
  const fimPagina = Math.min(pagina * LIMITE_FILA, totalFila);
  const temPaginaAnterior = pagina > 1;
  const temProximaPagina = Boolean(respostaFila?.meta.tem_mais);

  const proximaParada = cargaSelecionada
    ? (cargaSelecionada.paradas.find((p) => p.status === "em_atendimento" || p.status === "em_rota") ??
      cargaSelecionada.paradas.find((p) => p.status === "na_carga") ??
      cargaSelecionada.paradas[0] ??
      null)
    : null;

  return (
    <section
      aria-label="Expedição Live Ops"
      data-f1-preview="true"
      data-cenario={opcoes.cenario}
      data-fonte={opcoes.fonte}
      data-papel={papel}
      data-f1-total={respostaMapa ? totalMapa : undefined}
      className="f1-preview-shell flex min-h-0 flex-col overflow-hidden bg-background"
    >
      <header className="flex min-h-14 shrink-0 items-center gap-2 border-b border-border bg-surface px-3 py-1.5 lg:px-4">
        <div className="flex min-w-0 items-center gap-2">
          <h1 className="truncate text-[17px] leading-tight font-semibold text-text lg:text-[19px]">
            Expedição
          </h1>
          <span className="inline-flex shrink-0 items-center rounded-full border border-border bg-muted px-2 py-0.5 text-[12px] leading-tight font-medium text-text">
            Prévia F1
          </span>
        </div>
        <div className="ml-auto flex min-w-0 items-center gap-2">
          <span
            data-testid="f1-contagens"
            className="hidden truncate text-[12px] text-text-muted tabular-nums sm:inline"
          >
            {textoContagens}
          </span>
          {detalheAberto ? null : (
          <div
            role="group"
            aria-label="Alternar entre mapa e lista"
            data-f1-alternar-vista
            className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-border bg-surface p-1 lg:hidden"
          >
            {(
              [
                ["mapa", "Mapa", MapPin],
                ["lista", "Lista", List],
              ] as const
            ).map(([valor, rotulo, Icone]) => {
              const ativo = abaMobile === valor;
              return (
                <Button variant="ghost" size="sm"
                  key={valor}
                  type="button"
                  aria-label={rotulo}
                  aria-pressed={ativo}
                  onClick={() => setAbaMobile(valor)}
                  className={cn(
                    "inline-flex min-h-11 min-w-11 items-center justify-center gap-1 rounded-md px-2 text-[12px] font-medium focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-bg focus-visible:outline-hidden",
                    ativo
                      ? "bg-accent-soft text-accent-ink ring-1 ring-accent-ink ring-inset"
                      : "text-text-muted hover:bg-surface-elevated hover:text-text",
                  )}
                >
                  <Icone size={14} aria-hidden />
                  <span className="hidden min-[360px]:inline">{rotulo}</span>
                </Button>
              );
            })}
          </div>
          )}
        </div>
      </header>

      {opcoes.fonte === "fixtures" ? (
        <div
          data-testid="f1-banner-fixtures"
          data-fonte-efetiva="fixtures"
          className="flex shrink-0 items-center gap-2 border-b border-warning-fg bg-warning-bg px-3 py-1 text-[12px] leading-4 font-medium text-text lg:px-4"
        >
          <Info size={15} weight="fill" aria-hidden className="shrink-0 text-warning-fg" />
          <span className="min-w-0">Dados de exemplo: esta tela não mostra cargas reais.</span>
        </div>
      ) : null}

      {estadoTela === "carregando" ? (
        <div
          className="flex min-h-0 flex-1 overflow-hidden"
          data-f1-estado="carregando"
          aria-busy="true"
        >
          <div className="hidden w-[288px] shrink-0 flex-col gap-2 border-r border-border bg-surface p-3 lg:flex">
            <p className="text-[13px] font-semibold text-text">Carregando as cargas…</p>
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-8 w-2/3" />
            <Skeleton className="h-20 w-full" />
            <Skeleton className="h-20 w-full" />
            <Skeleton className="h-20 w-full" />
          </div>
          <div className="relative flex min-h-0 flex-1 flex-col bg-[var(--map-bg)]">
            <div
              role="status"
              aria-live="polite"
              className="flex min-h-0 flex-1 items-center justify-center p-4"
            >
              <div className="flex items-center gap-2 rounded-2xl border border-border bg-surface px-4 py-3 text-sm text-text shadow-sm">
                <CircleNotch size={18} aria-hidden className="animate-spin motion-reduce:animate-none" />
                Carregando o mapa…
              </div>
            </div>
          </div>
        </div>
      ) : estadoTela === "erro" ? (
        <div
          className="flex min-h-0 flex-1 items-center justify-center bg-background p-4"
          data-f1-estado="erro"
        >
          <div
            role="alert"
            className="w-full max-w-md rounded-2xl border border-border bg-surface p-5 text-center shadow-sm"
          >
            <Warning size={24} aria-hidden className="mx-auto text-warning-fg" />
            <h2 className="mt-2 text-[18px] font-semibold text-text">
              Não foi possível carregar as cargas
            </h2>
            <p className="mt-1 text-sm text-text-muted">
              {erro ?? "A leitura falhou. Tente novamente em instantes."}
            </p>
            <Button
              type="button"
              className="mt-4"
              onClick={() => {
                setErro(null);
                setTentativa((n) => n + 1);
              }}
            >
              Tentar novamente
            </Button>
          </div>
        </div>
      ) : (
        <>
          <div className={cn("min-h-0 min-w-0 flex-col lg:flex lg:flex-1 lg:flex-row", detalheAberto ? "hidden" : "flex flex-1")}>
            <section
              aria-labelledby="f1-fila-titulo"
              data-f1-fila="true"
              className={cn(
                "min-h-0 w-full flex-col border-border bg-surface lg:flex lg:w-[288px] lg:flex-none lg:shrink-0 lg:border-r",
                abaMobile === "lista" ? "flex flex-1" : "hidden lg:flex",
                detalheAberto && "lg:hidden xl:flex",
              )}
            >
              <div className="shrink-0 border-b border-border p-3">
                <div className="flex items-center justify-between gap-2">
                  <h2
                    id="f1-fila-titulo"
                    className="text-[13px] font-semibold tracking-wide text-text-muted uppercase"
                  >
                    Cargas e paradas
                  </h2>
                  <span className="text-[12px] text-text-muted tabular-nums">
                    {totalFila} {totalFila === 1 ? "carga" : "cargas"}
                  </span>
                </div>

                <form role="search" onSubmit={submeterBusca} className="mt-2 flex items-center gap-1.5">
                  <div className="relative min-w-0 flex-1">
                    <label htmlFor="f1-busca" className="sr-only">
                      Buscar carga, placa, motorista ou cliente
                    </label>
                    <MagnifyingGlass
                      size={15}
                      aria-hidden
                      className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-text-muted"
                    />
                    <Input
                      id="f1-busca"
                      type="search"
                      value={buscaTexto}
                      onChange={(e) => setBuscaTexto(e.target.value)}
                      placeholder="Nº, placa, motorista, cliente"
                      className="h-11 pl-8 text-[13px] lg:h-9 lg:text-[12px]"
                    />
                  </div>
                  <Button
                    type="submit"
                    variant="secondary"
                    size="icon"
                    aria-label={carregando ? "Buscando…" : "Buscar"}
                    title={carregando ? "Buscando…" : "Buscar"}
                    disabled={carregando}
                  >
                    <MagnifyingGlass size={16} aria-hidden />
                    <span className="sr-only">{carregando ? "Buscando…" : "Buscar"}</span>
                  </Button>
                </form>

                <div className="mt-1 flex flex-wrap items-center justify-between gap-1">
                  <Button variant="ghost" size="sm"
                    ref={botaoFiltrosRef}
                    type="button"
                    aria-expanded={filtrosAbertos}
                    aria-controls={filtrosAbertos ? "f1-filtros" : undefined}
                    onClick={abrirFiltros}
                    className="inline-flex min-h-11 items-center gap-1.5 rounded-lg px-2 text-[12px] font-medium text-text hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-hidden lg:min-h-8"
                  >
                    <Funnel size={14} aria-hidden />
                    Filtros
                    {(() => {
                      const ativos = [
                        filtros.status !== "todas",
                        Boolean(filtros.cidade),
                        Boolean(filtros.equipe),
                        Boolean(filtros.de),
                        Boolean(filtros.ate),
                      ].filter(Boolean).length;
                      return ativos > 0 ? ` (${ativos})` : "";
                    })()}
                  </Button>
                  {temRecorteAtivo ? (
                    <Button variant="ghost" size="sm"
                      type="button"
                      onClick={limparFiltros}
                      className="inline-flex min-h-11 items-center rounded-lg px-2 text-[12px] font-medium text-accent-ink underline underline-offset-2 hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-hidden lg:min-h-8"
                    >
                      Limpar filtros
                    </Button>
                  ) : null}
                </div>

                {filtrosAbertos ? (
                  <form
                    id="f1-filtros"
                    onSubmit={aplicarFiltros}
                    onKeyDown={(ev) => {
                      if (ev.key === "Escape") {
                        ev.stopPropagation();
                        setFiltrosAbertos(false);
                        botaoFiltrosRef.current?.focus();
                      }
                    }}
                    className="mt-2 space-y-2 rounded-xl border border-border bg-muted/40 p-2.5"
                  >
                    <div>
                      <p className="text-[12px] font-medium text-text-muted">Estado da carga</p>
                      <div className="mt-1">
                        <SegmentedControl
                          ariaLabel="Filtrar por estado da carga"
                          value={rascunho.status}
                          onValueChange={(v) =>
                            setRascunho((r) => ({ ...r, status: v as StatusFiltro }))
                          }
                          size="sm"
                          options={[
                            { value: "todas", label: "Todas" },
                            { value: "em_rota", label: "Na rua" },
                            { value: "montando", label: "Na doca" },
                          ]}
                        />
                      </div>
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label htmlFor="f1-filtro-cidade" className="text-[12px] font-medium text-text-muted">
                          Cidade
                        </label>
                        <Input
                          id="f1-filtro-cidade"
                          value={rascunho.cidade}
                          onChange={(e) => setRascunho((r) => ({ ...r, cidade: e.target.value }))}
                          placeholder="Ex.: Canoinhas"
                          className="mt-0.5 h-11 px-2.5 text-[13px] lg:h-9 lg:text-[12px]"
                        />
                      </div>
                      <div>
                        <label htmlFor="f1-filtro-equipe" className="text-[12px] font-medium text-text-muted">
                          Equipe / veículo
                        </label>
                        <Input
                          id="f1-filtro-equipe"
                          value={rascunho.equipe}
                          onChange={(e) => setRascunho((r) => ({ ...r, equipe: e.target.value }))}
                          placeholder="Motorista ou placa"
                          className="mt-0.5 h-11 px-2.5 text-[13px] lg:h-9 lg:text-[12px]"
                        />
                      </div>
                      <div>
                        <label htmlFor="f1-filtro-de" className="text-[12px] font-medium text-text-muted">
                          De
                        </label>
                        <Input
                          id="f1-filtro-de"
                          type="date"
                          value={rascunho.de}
                          onChange={(e) => setRascunho((r) => ({ ...r, de: e.target.value }))}
                          className="mt-0.5 h-11 px-2.5 text-[13px] lg:h-9 lg:text-[12px]"
                        />
                      </div>
                      <div>
                        <label htmlFor="f1-filtro-ate" className="text-[12px] font-medium text-text-muted">
                          Até
                        </label>
                        <Input
                          id="f1-filtro-ate"
                          type="date"
                          value={rascunho.ate}
                          onChange={(e) => setRascunho((r) => ({ ...r, ate: e.target.value }))}
                          className="mt-0.5 h-11 px-2.5 text-[13px] lg:h-9 lg:text-[12px]"
                        />
                      </div>
                    </div>
                    {erroFiltro ? (
                      <p role="alert" className="text-[12px] leading-snug text-error-fg">
                        {erroFiltro}
                      </p>
                    ) : null}
                    <div className="flex items-center gap-2">
                      <Button type="submit" size="sm" className="flex-1" disabled={carregando}>
                        {carregando ? "Aplicando…" : "Aplicar filtros"}
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() => {
                          setFiltrosAbertos(false);
                          botaoFiltrosRef.current?.focus();
                        }}
                      >
                        Fechar
                      </Button>
                    </div>
                  </form>
                ) : null}

                <div
                  role="tablist"
                  aria-label="Visões da fila"
                  className="mt-2 grid grid-cols-3 gap-1 rounded-lg border border-border bg-muted p-1"
                >
                  {(
                    [
                      ["cargas", "Cargas"],
                      ["pedidos", "Pedidos"],
                      ["excecoes", "Exceções"],
                    ] as Array<[AbaFila, string]>
                  ).map(([valor, rotulo]) => {
                    const ativo = abaFila === valor;
                    return (
                      <Button variant="ghost" size="sm"
                        key={valor}
                        id={`f1-tab-${valor}`}
                        type="button"
                        role="tab"
                        aria-selected={ativo}
                        aria-controls="f1-painel-fila"
                        onClick={() => setAbaFila(valor)}
                        className={cn(
                          "inline-flex min-h-11 items-center justify-center rounded-md px-2 text-[12px] font-medium focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-hidden lg:min-h-8",
                          ativo
                            ? "bg-surface text-text shadow-xs ring-1 ring-border"
                            : "text-text-muted hover:bg-surface/60 hover:text-text",
                        )}
                      >
                        {rotulo}
                      </Button>
                    );
                  })}
                </div>
              </div>

              <div
                id="f1-painel-fila"
                role="tabpanel"
                aria-labelledby={`f1-tab-${abaFila}`}
                tabIndex={0}
                aria-label="Lista da fila"
                className="min-h-0 flex-1 overflow-y-auto p-2 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring focus-visible:outline-hidden"
              >
                {filtros.excecao ? (
                  <div className="mb-2 flex items-center justify-between gap-2 rounded-lg border border-border bg-muted/50 px-2 py-1.5 text-[12px] text-text">
                    <span className="min-w-0 truncate">Exceção: {rotuloExcecaoAtiva}</span>
                    <Button variant="ghost" size="sm"
                      type="button"
                      onClick={limparExcecao}
                      className="inline-flex min-h-9 items-center rounded-md px-2 font-medium text-accent-ink underline underline-offset-2 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-hidden"
                    >
                      Limpar filtro
                    </Button>
                  </div>
                ) : null}

                {abaFila === "cargas" ? (
                  totalFila === 0 ? (
                    !temFiltroAtivo ? (
                      <div
                        className="rounded-xl border border-dashed border-border px-3 py-8 text-center"
                        data-f1-vazio="legitimo"
                      >
                        <Package size={22} aria-hidden className="mx-auto text-text-muted" />
                        <p className="mt-2 text-[14px] font-semibold text-text">
                          Nenhuma carga na rua agora
                        </p>
                        <p className="mt-1 text-[12px] text-text-muted">
                          Quando uma carga entrar em rota ou na doca, ela aparece aqui.
                        </p>
                      </div>
                    ) : (
                      <div
                        className="rounded-xl border border-dashed border-border px-3 py-8 text-center"
                        data-f1-vazio="filtro"
                      >
                        <Funnel size={22} aria-hidden className="mx-auto text-text-muted" />
                        <p className="mt-2 text-[14px] font-semibold text-text">
                          Nenhuma carga encontrada com esses filtros
                        </p>
                        <p className="mt-1 text-[12px] text-text-muted">
                          Ajuste a busca ou o período para ver outras cargas.
                        </p>
                        <Button type="button" variant="secondary" size="sm" className="mt-3" onClick={limparFiltros}>
                          Limpar filtros
                        </Button>
                      </div>
                    )
                  ) : cargasDaFilaExibidas.length === 0 ? (
                    <div className="rounded-xl border border-dashed border-border px-3 py-8 text-center">
                      <p className="text-[14px] font-semibold text-text">
                        Nenhuma carga com esta exceção nesta página
                      </p>
                      <Button type="button" variant="secondary" size="sm" className="mt-3" onClick={limparExcecao}>
                        Limpar filtro
                      </Button>
                    </div>
                  ) : (
                    <ul className="space-y-1.5">
                      {cargasDaFilaExibidas.map((carga) => {
                        const selecionada = carga.id === cargaSelecionadaId;
                        const sinal = sinalDaPosicao(
                          carga.ultima_posicao,
                          carga.status,
                          agoraMs,
                          limiteMin,
                        );
                        const cidades = Array.from(new Set(carga.paradas.map((p) => p.cidade).filter(Boolean)));
                        return (
                          <li key={carga.id}>
                            <Button variant="ghost" size="sm"
                              type="button"
                              data-f1-carga-id={carga.id}
                              data-f1-carga-numero={carga.numero}
                              aria-current={selecionada ? "true" : undefined}
                              aria-expanded={detalheAberto && selecionada}
                              aria-controls={
                                detalheAberto && selecionada
                                  ? "f1-detalhe-desktop f1-detalhe-mobile"
                                  : undefined
                              }
                              onClick={(ev) => selecionarCarga(carga, ev.currentTarget)}
                              className={cn(
                                "flex h-auto min-h-11 w-full flex-col items-stretch justify-start gap-0.5 rounded-xl lg:h-auto border px-2.5 py-2 text-left font-normal whitespace-normal transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-surface focus-visible:outline-hidden",
                                selecionada
                                  ? "border-accent bg-accent-soft"
                                  : "border-border bg-surface hover:bg-muted/60",
                              )}
                            >
                              <span className="flex items-center justify-between gap-2">
                                <span className="truncate text-[13px] font-semibold text-text tabular-nums">
                                  Carga {String(carga.numero).padStart(3, "0")}
                                </span>
                                <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-border bg-surface px-2 py-0.5 text-[12px] leading-tight font-medium text-text">
                                  <IconeDaCarga status={carga.status} />
                                  {rotuloDoStatusDaCarga(carga.status)}
                                </span>
                              </span>
                              <span className="truncate text-[12px] text-text-muted">
                                {cidades.length > 0 ? cidades.join(" → ") : "Sem cidade na parada"}
                              </span>
                              <span className="truncate text-[12px] text-text-muted">
                                {carga.motorista_nome ?? "Sem motorista"} · {carga.veiculo_tipo ?? "Veículo"}{" "}
                                {carga.placa ?? ""}
                              </span>
                              <span className="flex flex-wrap items-center gap-x-2 text-[12px] text-text-muted tabular-nums">
                                <span>
                                  {carga.contagens.entregues}/{carga.contagens.paradas} entregues
                                </span>
                                <span aria-hidden>·</span>
                                <span>
                                  {carga.status === "em_rota"
                                    ? sinal.texto
                                    : "Na doca · sem rastreio"}
                                  {carga.ultima_posicao
                                    ? ` · ${formatarHora(carga.ultima_posicao.em, tagIdioma)}`
                                    : ""}
                                </span>
                              </span>
                              {carga.excecoes.length > 0 ? (
                                <span className="mt-0.5 flex flex-wrap gap-1">
                                  {carga.excecoes.map((ex) => (
                                    <span
                                      key={ex.chave}
                                      className="inline-flex items-center gap-1 rounded-full border border-border bg-muted px-1.5 py-0.5 text-[12px] leading-none text-text"
                                    >
                                      <Warning size={12} aria-hidden />
                                      {ex.rotulo}
                                    </span>
                                  ))}
                                </span>
                              ) : null}
                            </Button>
                          </li>
                        );
                      })}
                    </ul>
                  )
                ) : abaFila === "pedidos" ? (
                  paradasDaFila.length === 0 ? (
                    <div className="rounded-xl border border-dashed border-border px-3 py-8 text-center">
                      <p className="text-[14px] font-semibold text-text">
                        {temFiltroAtivo
                          ? "Nenhuma parada encontrada com esses filtros"
                          : "Nenhuma parada para mostrar"}
                      </p>
                      {temFiltroAtivo ? (
                        <Button type="button" variant="secondary" size="sm" className="mt-3" onClick={limparFiltros}>
                          Limpar filtros
                        </Button>
                      ) : null}
                    </div>
                  ) : (
                    <ul className="space-y-1.5">
                      {paradasDaFila.map(({ carga, parada }) => {
                        const estado = estadoDoPinoDaParada(parada);
                        const token = PINOS[estado];
                        const selecionada = `${carga.id}::${parada.chave}` === paradaSelecionadaId;
                        const semCoord = parada.latitude == null || parada.longitude == null;
                        const valor = parada.pedidos.reduce((soma, p) => soma + p.total_cents, 0);
                        return (
                          <li key={`${carga.id}::${parada.chave}`}>
                            <Button variant="ghost" size="sm"
                              type="button"
                              data-f1-parada-linha={`${carga.id}::${parada.chave}`}
                              aria-current={selecionada ? "true" : undefined}
                              aria-expanded={detalheAberto && selecionada}
                              aria-controls={
                                detalheAberto && selecionada
                                  ? "f1-detalhe-desktop f1-detalhe-mobile"
                                  : undefined
                              }
                              onClick={(ev) => selecionarParada(parada, carga, ev.currentTarget)}
                              className={cn(
                                "flex h-auto min-h-11 w-full items-start justify-start gap-2.5 rounded-xl lg:h-auto border px-2.5 py-2 text-left font-normal whitespace-normal transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-surface focus-visible:outline-hidden",
                                selecionada
                                  ? "border-accent bg-accent-soft"
                                  : "border-border bg-surface hover:bg-muted/60",
                              )}
                            >
                              <span
                                aria-hidden
                                className="mt-0.5 inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[12px] font-bold"
                                style={{ background: COR_DO_ESTADO[estado], color: "var(--map-pin-text)" }}
                              >
                                {semCoord ? "?" : (token.simbolo ?? parada.sequencia)}
                              </span>
                              <span className="min-w-0 flex-1">
                                <span className="flex items-start justify-between gap-2">
                                  <span className="min-w-0 truncate text-[13px] font-semibold text-text">
                                    {parada.cliente_nome}
                                  </span>
                                  <span className="shrink-0 text-[12px] text-text-muted tabular-nums">
                                    {semCoord ? "Fora do mapa" : formatarMoeda(valor, tagIdioma)}
                                  </span>
                                </span>
                                <span className="block truncate text-[12px] text-text-muted">
                                  Carga {String(carga.numero).padStart(3, "0")} · {parada.endereco ?? "Sem endereço"} ·{" "}
                                  {[parada.cidade, parada.uf].filter(Boolean).join("/")}
                                </span>
                                <span className="mt-0.5 block text-[12px] text-text-muted">
                                  <span className="font-medium text-text">{lupaDoEstado(parada.status)}</span>
                                  {" · "}
                                  {parada.pedidos.length} {parada.pedidos.length === 1 ? "pedido" : "pedidos"}
                                  {semCoord ? " · sem coordenada" : ""}
                                </span>
                              </span>
                              <ArrowRight size={15} aria-hidden className="mt-1 shrink-0 text-text-muted" />
                            </Button>
                          </li>
                        );
                      })}
                    </ul>
                  )
                ) : gruposDeExcecao.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-border px-3 py-8 text-center">
                    <p className="text-[14px] font-semibold text-text">
                      Nenhuma exceção no recorte carregado
                    </p>
                  </div>
                ) : (
                  <div className="space-y-2">
                    <p className="px-1 text-[12px] text-text-muted">
                      {metaMapa?.truncada
                        ? `Contagem no recorte carregado (${cargasMapa.length} de ${totalMapa} cargas).`
                        : "Contagem no recorte carregado."}
                    </p>
                    <ul className="space-y-1.5">
                      {gruposDeExcecao.map((grupo) => {
                        const ativo = filtros.excecao === grupo.chave;
                        return (
                          <li key={grupo.chave}>
                            <Button variant="ghost" size="sm"
                              type="button"
                              aria-pressed={ativo}
                              onClick={() =>
                                setFiltros((prev) => ({
                                  ...prev,
                                  excecao: prev.excecao === grupo.chave ? "" : grupo.chave,
                                }))
                              }
                              className={cn(
                                "flex h-auto min-h-11 w-full items-center justify-between gap-2 whitespace-normal rounded-xl lg:h-auto border px-2.5 py-2 text-left text-[13px] font-normal focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-surface focus-visible:outline-hidden",
                                ativo
                                  ? "border-accent bg-accent-soft text-text"
                                  : "border-border bg-surface text-text hover:bg-muted/60",
                              )}
                            >
                              <span className="inline-flex min-w-0 items-center gap-1.5 truncate font-medium">
                                <Warning size={14} aria-hidden /> {grupo.rotulo}
                              </span>
                              <span className="shrink-0 rounded-full border border-border bg-muted px-2 py-0.5 text-[12px] tabular-nums">
                                {grupo.cargas.length} {grupo.cargas.length === 1 ? "carga" : "cargas"}
                              </span>
                            </Button>
                            {ativo ? (
                              <ul className="mt-1.5 space-y-1 border-l-2 border-border pl-2">
                                {grupo.cargas.map((carga) => (
                                  <li key={carga.id}>
                                    <Button variant="ghost" size="sm"
                                      type="button"
                                      data-f1-excecao-carga={carga.id}
                                      aria-expanded={detalheAberto && cargaSelecionadaId === carga.id}
                                      aria-controls={
                                        detalheAberto && cargaSelecionadaId === carga.id
                                          ? "f1-detalhe-desktop f1-detalhe-mobile"
                                          : undefined
                                      }
                                      onClick={(ev) => selecionarCarga(carga, ev.currentTarget)}
                                      className="flex h-auto min-h-11 w-full items-center justify-between gap-2 whitespace-normal rounded-lg lg:h-auto px-2 py-1.5 text-left text-[13px] font-normal text-text hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-hidden"
                                    >
                                      <span className="truncate">
                                        Carga {String(carga.numero).padStart(3, "0")} ·{" "}
                                        {carga.motorista_nome ?? "Sem motorista"}
                                      </span>
                                      <ArrowRight size={14} aria-hidden className="shrink-0 text-text-muted" />
                                    </Button>
                                  </li>
                                ))}
                              </ul>
                            ) : null}
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                )}
              </div>

              {totalFila > 0 ? (
                <div className="flex shrink-0 items-center justify-between gap-2 border-t border-border px-3 py-2">
                  <span className="text-[12px] text-text-muted tabular-nums">
                    Mostrando {inicioPagina}–{fimPagina} de {totalFila}
                  </span>
                  <div className="flex items-center gap-1">
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      aria-label="Página anterior"
                      disabled={!temPaginaAnterior}
                      onClick={() => {
                        setPagina((p) => Math.max(1, p - 1));
                        setDetalheAberto(false);
                        setParadaSelecionadaId(null);
                      }}
                      className="min-w-11 px-2"
                    >
                      <CaretLeft size={16} aria-hidden />
                    </Button>
                    <span className="px-1 text-[12px] text-text-muted tabular-nums">
                      {pagina}
                    </span>
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      aria-label="Próxima página"
                      disabled={!temProximaPagina}
                      onClick={() => {
                        setPagina((p) => p + 1);
                        setDetalheAberto(false);
                        setParadaSelecionadaId(null);
                      }}
                      className="min-w-11 px-2"
                    >
                      <CaretRight size={16} aria-hidden />
                    </Button>
                  </div>
                </div>
              ) : null}
            </section>

            <div
              className={cn(
                "relative min-h-0 min-w-0 flex-1 flex-col",
                abaMobile === "lista" || detalheAberto ? "hidden lg:flex" : "flex",
              )}
            >
              <MapaLiveOps
                dados={dadosDoMapa}
                selecionadaId={paradaSelecionadaId}
                cargaSelecionadaId={cargaSelecionadaId}
                podeSeguir={podeSeguir}
                seguindo={seguindo}
                compactoMobile={detalheAberto}
                focoCargaNonce={focoCargaNonce}
                mapaForcado={opcoes.mapaForcado}
                chaveGoogle={chaveGoogleMapa}
                aoSelecionarParada={aoSelecionarParadaDoMapa}
                aoArrastarMapa={aoArrastarMapa}
                aoAlternarSeguir={aoAlternarSeguir}
              />
              {totalMapa === 0 ? (
                <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center p-4">
                  <p className="max-w-sm rounded-2xl border border-border bg-surface px-4 py-3 text-center text-[13px] text-text shadow-sm">
                    {temFiltroAtivo
                      ? "Sem cargas para mostrar no mapa com esses filtros."
                      : "Mapa sem cargas ativas para mostrar."}
                  </p>
                </div>
              ) : null}
            </div>

            {detalheAberto && cargaSelecionada ? (
              <aside
                aria-label="Detalhes da carga"
                data-f1-detalhe-desktop="true"
                className="hidden w-[328px] shrink-0 flex-col border-l border-border bg-surface lg:flex"
              >
                <DetalheCarga
                  carga={cargaSelecionada}
                  fonte={fonte}
                  agoraMs={agoraMs}
                  limiteMin={limiteMin}
                  paradaSelecionadaId={paradaSelecionadaId}
                  aoSelecionarParada={(parada, gatilho) =>
                    selecionarParada(parada, cargaSelecionada, gatilho)
                  }
                  aoFechar={fecharDetalhe}
                  idSuffix="desktop"
                  tagIdioma={tagIdioma}
                />
              </aside>
            ) : null}
          </div>

          <div
            className={cn(
              "lg:hidden",
              detalheAberto && cargaSelecionada ? "flex min-h-0 flex-1 flex-col" : "shrink-0",
            )}
          >
            {!detalheAberto ? <span id="f1-detalhe-mobile" hidden /> : null}
            {detalheAberto && cargaSelecionada ? (
              <div
                data-f1-detalhe-mobile="true"
                className="flex min-h-0 flex-1 flex-col overflow-hidden border-t border-border bg-surface shadow-lg"
              >
                <DetalheCarga
                  carga={cargaSelecionada}
                  fonte={fonte}
                  agoraMs={agoraMs}
                  limiteMin={limiteMin}
                  paradaSelecionadaId={paradaSelecionadaId}
                  aoSelecionarParada={(parada, gatilho) =>
                    selecionarParada(parada, cargaSelecionada, gatilho)
                  }
                  aoFechar={fecharDetalhe}
                  idSuffix="mobile"
                  tagIdioma={tagIdioma}
                />
              </div>
            ) : abaMobile === "mapa" ? (
              <section
                aria-label="Resumo da carga selecionada"
                data-f1-sheet="recolhido"
                className="border-t border-border bg-surface p-3 shadow-lg"
              >
                {cargaSelecionada ? (
                  <>
                    <div className="flex items-start gap-2.5">
                      <span
                        aria-hidden
                        className="mt-0.5 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[12px] font-bold"
                        style={{
                          background:
                            cargaSelecionada.status === "em_rota"
                              ? "var(--map-state-next)"
                              : "var(--map-state-queued)",
                          color: "var(--map-pin-text)",
                        }}
                      >
                        <IconeDaCarga status={cargaSelecionada.status} />
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="text-[12px] leading-tight text-text-muted tabular-nums">
                          Carga {String(cargaSelecionada.numero).padStart(3, "0")} ·{" "}
                          {rotuloDoStatusDaCarga(cargaSelecionada.status)} ·{" "}
                          {cargaSelecionada.contagens.entregues}/{cargaSelecionada.contagens.paradas}{" "}
                          entregues
                        </p>
                        <h2 className="truncate text-[15px] leading-tight font-semibold text-text">
                          {proximaParada ? `Próxima: ${proximaParada.cliente_nome}` : "Sem parada cadastrada"}
                        </h2>
                        <p className="truncate text-[12px] leading-snug text-text-muted">
                          {sinalSelecionada?.texto ?? "Na doca · sem rastreio"}
                          {cargaSelecionada.ultima_posicao
                            ? ` · ${formatarHora(cargaSelecionada.ultima_posicao.em, tagIdioma)}`
                            : ""}
                        </p>
                      </div>
                    </div>
                    <div className="mt-2 flex items-center gap-2">
                      <Button
                        type="button"
                        size="sm"
                        className="flex-1"
                        aria-expanded={false}
                        aria-controls="f1-detalhe-mobile"
                        onClick={(ev) => {
                          gatilhoDetalheRef.current = ev.currentTarget;
                          setDetalheAberto(true);
                        }}
                      >
                        Ver detalhes <ArrowRight size={15} aria-hidden />
                      </Button>
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        onClick={() => setAbaMobile("lista")}
                      >
                        <List size={15} aria-hidden /> Lista
                      </Button>
                    </div>
                  </>
                ) : totalMapa === 0 ? (
                  <>
                    <p className="text-[13px] font-semibold text-text">
                      {temFiltroAtivo
                        ? "Nenhuma carga encontrada com esses filtros"
                        : "Nenhuma carga na rua agora"}
                    </p>
                    <p className="mt-1 text-[12px] text-text-muted">
                      {temFiltroAtivo
                        ? "Ajuste a busca ou o período para ver outras cargas."
                        : "Quando uma carga entrar em rota ou na doca, ela aparece aqui."}
                    </p>
                    {temFiltroAtivo ? (
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        className="mt-2"
                        onClick={limparFiltros}
                      >
                        Limpar filtros
                      </Button>
                    ) : null}
                  </>
                ) : (
                  <>
                    <p className="text-[13px] font-medium text-text">
                      Selecione uma carga ou parada no mapa.
                    </p>
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      className="mt-2"
                      onClick={() => setAbaMobile("lista")}
                    >
                      <List size={15} aria-hidden /> Abrir lista
                    </Button>
                  </>
                )}
              </section>
            ) : null}
          </div>
        </>
      )}
    </section>
  );
}
