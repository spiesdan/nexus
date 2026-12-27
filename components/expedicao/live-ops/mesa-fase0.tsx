"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";

import { FaixaAmostra } from "@/components/expedicao/common/faixa-amostra";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { ErrorState } from "@/components/ui/error-state";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { StatusPill, type StatusTone } from "@/components/ui/status-pill";
import { criarClienteFase0 } from "@/lib/expedicao-bff/cliente";
import type { CargaDoMapa, EstadoDaCarga, EstadoEnsaio } from "@/lib/expedicao-bff/contratos-fase0";
import { mapearErroParaTela, type EstadoDeErroDaTela } from "@/lib/expedicao-bff/erros";
import { filtrarCargasFixture, rotularEventoTimeline } from "@/lib/expedicao-bff/fixtures-fase0";
import {
  CheckCircle,
  Clock,
  Info,
  MagnifyingGlass,
  MapPin,
  Truck,
  Warning,
  WarningOctagon,
  X,
} from "@/lib/ui/icons";
import { cn } from "@/lib/utils";

const STATUS_INFO: Record<
  EstadoDaCarga,
  { rotulo: string; tone: StatusTone; icone: ReactNode; pino: string; ponto: string }
> = {
  queued: {
    rotulo: "Na fila",
    tone: "neutral",
    icone: <Clock size={12} aria-hidden />,
    pino: "bg-map-state-queued",
    ponto: "bg-map-state-queued",
  },
  next: {
    rotulo: "Próxima",
    tone: "info",
    icone: <MapPin size={12} aria-hidden />,
    pino: "bg-map-state-next",
    ponto: "bg-map-state-next",
  },
  active: {
    rotulo: "Em rota",
    tone: "warning",
    icone: <Truck size={12} aria-hidden />,
    pino: "bg-map-state-active",
    ponto: "bg-map-state-active",
  },
  done: {
    rotulo: "Concluída",
    tone: "success",
    icone: <CheckCircle size={12} aria-hidden />,
    pino: "bg-map-state-done",
    ponto: "bg-map-state-done",
  },
  issue: {
    rotulo: "Com problema",
    tone: "error",
    icone: <Warning size={12} aria-hidden />,
    pino: "bg-map-state-issue",
    ponto: "bg-map-state-issue",
  },
};

function formatarQuando(iso: string): string {
  const data = iso.slice(8, 10);
  const mes = iso.slice(5, 7);
  const hora = iso.slice(11, 16);
  return `${data}/${mes} ${hora}`;
}

function textoDaPosicao(carga: CargaDoMapa): string {
  if (!carga.ultima_posicao) return "Sem posição recebida";
  const hora = carga.ultima_posicao_em ? formatarQuando(carga.ultima_posicao_em).slice(6) : "—";
  // A condição de "sem sinal" vem decidida pelo servidor/contrato (sem_sinal);
  // a tela só redige a idade recebida, sem limiar fixo local.
  if (carga.ultima_posicao.sem_sinal) {
    return `Sem sinal há ${carga.ultima_posicao.minutos_sem_sinal} min · última posição às ${hora}`;
  }
  return `Última posição às ${hora}`;
}

/** Coordenadas só da fixture; a projeção é ilustrativa e não chama mapa externo. */
function posicaoNoMapa(carga: CargaDoMapa): { left: string; top: string } {
  const lngMin = -48.6;
  const lngMax = -42.4;
  const latMin = -24.2;
  const latMax = -21.2;
  const left = ((carga.longitude - lngMin) / (lngMax - lngMin)) * 100;
  const top = ((latMax - carga.latitude) / (latMax - latMin)) * 100;
  return {
    left: `${Math.min(94, Math.max(6, left)).toFixed(2)}%`,
    top: `${Math.min(92, Math.max(6, top)).toFixed(2)}%`,
  };
}

function DetalheDaCarga({ carga, aoFechar }: { carga: CargaDoMapa; aoFechar: () => void }) {
  const info = STATUS_INFO[carga.status];
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0 space-y-1">
          <p className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
            Detalhes da carga
          </p>
          <h2 className="text-lg font-medium tracking-tight">Carga {carga.numero}</h2>
        </div>
        <Button type="button" variant="ghost" size="icon" aria-label="Fechar detalhes" onClick={aoFechar}>
          <X size={18} aria-hidden />
        </Button>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <StatusPill tone={info.tone} icon={info.icone} className="shrink-0 whitespace-nowrap">
          {info.rotulo}
        </StatusPill>
        <Badge variant="neutral">{carga.placa}</Badge>
        <Badge variant="outline">{carga.veiculo_tipo}</Badge>
      </div>

      <dl className="grid gap-2 text-sm">
        <div>
          <dt className="text-muted-foreground">Motorista</dt>
          <dd className="font-medium">{carga.motorista_nome}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Última posição</dt>
          <dd data-testid={`posicao-${carga.id}`} className="font-medium">
            {textoDaPosicao(carga)}
          </dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Região</dt>
          <dd>
            {carga.bairro} · {carga.cidade}/{carga.uf}
          </dd>
        </div>
      </dl>

      <section aria-labelledby="paradas-titulo" className="space-y-2">
        <h3 id="paradas-titulo" className="text-sm font-medium">
          Paradas ({carga.paradas.length})
        </h3>
        <ol className="space-y-1.5">
          {carga.paradas.map((p) => (
            <li key={p.id} className="flex items-center gap-2 rounded-lg border border-border px-3 py-2 text-sm">
              <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-surface-elevated text-xs font-semibold tabular-nums">
                {p.ordem}
              </span>
              <span className="min-w-0 flex-1 break-words">
                {p.cidade}/{p.uf}
              </span>
              <Badge
                className="shrink-0"
                variant={p.situacao === "problema" ? "error" : p.situacao === "concluida" ? "success" : "neutral"}
              >
                {p.situacao === "atual"
                  ? "Atual"
                  : p.situacao === "concluida"
                    ? "Concluída"
                    : p.situacao === "problema"
                      ? "Com problema"
                      : "Pendente"}
              </Badge>
            </li>
          ))}
        </ol>
      </section>

      <section aria-labelledby="timeline-titulo" className="space-y-2">
        <h3 id="timeline-titulo" className="text-sm font-medium">
          Linha do tempo
        </h3>
        <ol data-testid="timeline-carga" className="space-y-2 border-l border-border pl-4">
          {carga.timeline.map((evento) => (
            <li key={evento.id} className="relative text-sm">
              <span aria-hidden className="absolute top-1.5 -left-[21px] h-2.5 w-2.5 rounded-full bg-accent" />
              <p className="font-medium">{rotularEventoTimeline(evento.tipo)}</p>
              <p className="text-xs text-muted-foreground">
                <time dateTime={evento.em}>{formatarQuando(evento.em)}</time> · {evento.ator}
              </p>
            </li>
          ))}
        </ol>
      </section>
    </div>
  );
}

function MapaFase0({
  cargas,
  selecionadaId,
  aoSelecionar,
}: {
  cargas: CargaDoMapa[];
  selecionadaId: string | null;
  aoSelecionar: (id: string, gatilho?: HTMLButtonElement | null) => void;
}) {
  return (
    <section aria-labelledby="mapa-titulo" className="flex min-w-0 flex-col gap-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="mapa-titulo" className="text-base font-medium">
          Mapa da expedição
        </h2>
      </div>
      {/* S-11: faixa persistente do modo simplificado, não um selo de cabeçalho. */}
      <p
        role="note"
        data-testid="mapa-modo-simplificado"
        className="flex items-start gap-2 rounded-md border border-border bg-surface px-3 py-2 text-xs text-muted-foreground"
      >
        <Info size={14} aria-hidden className="mt-0.5 shrink-0" />
        <span>Mapa em modo simplificado · OpenStreetMap</span>
      </p>
      <div
        data-testid="mapa-fase0"
        className="relative min-h-[320px] flex-1 overflow-hidden rounded-xl border border-border bg-map-bg"
        style={{ height: 420 }}
      >
        {/* Base ilustrativa com os papéis --map-* do #1378; sem tiles/chave externa. */}
        <div aria-hidden className="pointer-events-none absolute inset-0">
          <div className="absolute top-[8%] left-[5%] h-[24%] w-[28%] rounded-lg bg-map-park" />
          <div className="absolute top-[10%] right-[8%] h-[30%] w-[22%] rounded-lg bg-map-water" />
          <div className="absolute bottom-[8%] left-[10%] h-[28%] w-[34%] rounded-lg bg-map-block" />
          <div className="absolute top-[40%] right-[12%] h-[20%] w-[24%] rounded-lg bg-map-park" />
          <div className="absolute top-[42%] right-0 left-0 h-3 bg-map-road" />
          <div className="absolute top-[18%] left-[42%] h-[78%] w-3 bg-map-road" />
          <div className="absolute inset-x-0 top-[66%] h-2 bg-map-road-major" />
          <div className="absolute inset-0 opacity-60 [background-image:linear-gradient(to_right,var(--map-block)_1px,transparent_1px),linear-gradient(to_bottom,var(--map-block)_1px,transparent_1px)] [background-size:48px_48px]" />
        </div>
        <svg aria-hidden className="pointer-events-none absolute inset-0 h-full w-full" viewBox="0 0 100 100" preserveAspectRatio="none">
          <polyline
            points="12,78 36,62 50,52 64,34 84,22"
            fill="none"
            strokeWidth="2.4"
            vectorEffect="non-scaling-stroke"
            style={{ stroke: "var(--map-route-halo)" }}
          />
          <polyline
            points="12,78 36,62 50,52 64,34 84,22"
            fill="none"
            strokeWidth="1.2"
            strokeDasharray="4 3"
            vectorEffect="non-scaling-stroke"
            style={{ stroke: "var(--map-route)" }}
          />
        </svg>

        {cargas
          .filter((c) => c.ultima_posicao !== null)
          .map((carga) => {
            const info = STATUS_INFO[carga.status];
            const pos = posicaoNoMapa(carga);
            const ativa = selecionadaId === carga.id;
            return (
              <Button
                key={carga.id}
                type="button"
                variant="secondary"
                size="icon"
                data-testid={`pino-${carga.id}`}
                aria-label={`Abrir detalhes da carga ${carga.numero} (${info.rotulo})`}
                aria-pressed={ativa}
                onClick={(e) => aoSelecionar(carga.id, e.currentTarget)}
                style={{ left: pos.left, top: pos.top, borderColor: "var(--map-pin-ring)" }}
                className={cn(
                  "absolute -translate-x-1/2 -translate-y-1/2 rounded-full border-2 p-0 shadow-md transition-transform [color:var(--map-pin-text)] hover:scale-105",
                  info.pino,
                  ativa && "scale-110 ring-2 ring-accent ring-offset-2 ring-offset-map-bg",
                )}
              >
                <Truck size={16} aria-hidden />
              </Button>
            );
          })}

        <div className="absolute right-2 bottom-2 left-2 flex flex-wrap items-end justify-between gap-1">
          <span className="rounded-md bg-map-attribution-bg px-1.5 py-0.5 text-[12px] leading-4 text-map-label">
            © OpenStreetMap contributors
          </span>
          {cargas.some((c) => c.ultima_posicao === null) ? (
            <span className="flex items-center gap-1 rounded-md bg-map-attribution-bg px-1.5 py-0.5 text-[12px] leading-4 text-map-label">
              <Info size={12} aria-hidden />
              Cargas sem posição não aparecem no mapa
            </span>
          ) : null}
        </div>
      </div>
      <ul aria-label="Legenda do mapa" className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
        {(Object.entries(STATUS_INFO) as Array<[EstadoDaCarga, (typeof STATUS_INFO)[EstadoDaCarga]]>).map(
          ([chave, info]) => (
            <li key={chave} className="inline-flex items-center gap-1.5">
              <span aria-hidden className={cn("h-2.5 w-2.5 rounded-full", info.ponto)} />
              {info.rotulo}
            </li>
          ),
        )}
      </ul>
    </section>
  );
}

export function MesaFase0({
  estadoInicial = "dados",
  cargaInicial = null,
}: {
  estadoInicial?: EstadoEnsaio;
  cargaInicial?: string | null;
}) {
  const [carregando, setCarregando] = useState(true);
  const [dados, setDados] = useState<CargaDoMapa[] | null>(null);
  const [erro, setErro] = useState<EstadoDeErroDaTela | null>(null);
  const [tentativa, setTentativa] = useState(0);
  const [busca, setBusca] = useState("");
  const [status, setStatus] = useState<EstadoDaCarga | "todos">("todos");
  const [cidade, setCidade] = useState("");
  const [selecionadaId, setSelecionadaId] = useState<string | null>(cargaInicial);
  const [isDesktop, setIsDesktop] = useState(false);
  const gatilhoRef = useRef<HTMLButtonElement | null>(null);
  const ultimaSelecao = useRef<string | null>(cargaInicial);

  useEffect(() => {
    const mq = window.matchMedia("(min-width: 1280px)");
    const sincronizar = () => setIsDesktop(mq.matches);
    sincronizar();
    mq.addEventListener("change", sincronizar);
    return () => mq.removeEventListener("change", sincronizar);
  }, []);

  useEffect(() => {
    if (estadoInicial === "carregando") return;
    const ctrl = new AbortController();
    let ativo = true;
    criarClienteFase0(estadoInicial)
      .listarMapa({}, ctrl.signal)
      .then((resposta) => {
        if (!ativo) return;
        setDados(resposta.cargas);
        setErro(null);
        setCarregando(false);
      })
      .catch((e: unknown) => {
        if (!ativo) return;
        setErro(mapearErroParaTela(e));
        setDados(null);
        setCarregando(false);
      });
    return () => {
      ativo = false;
      ctrl.abort();
    };
  }, [estadoInicial, tentativa]);

  useEffect(() => {
    if (ultimaSelecao.current !== null && selecionadaId === null) {
      gatilhoRef.current?.focus();
    }
    ultimaSelecao.current = selecionadaId;
  }, [selecionadaId]);

  useEffect(() => {
    if (!selecionadaId || !isDesktop) return;
    const aoTeclar = (e: KeyboardEvent) => {
      if (e.key === "Escape") setSelecionadaId(null);
    };
    window.addEventListener("keydown", aoTeclar);
    return () => window.removeEventListener("keydown", aoTeclar);
  }, [selecionadaId, isDesktop]);

  const cidades = useMemo(
    () => [...new Set((dados ?? []).map((c) => c.cidade))].sort((a, b) => a.localeCompare(b, "pt-BR")),
    [dados],
  );
  const filtradas = useMemo(
    () => (dados ? filtrarCargasFixture(dados, { busca, status, cidade }) : []),
    [dados, busca, status, cidade],
  );
  const selecionada = selecionadaId ? dados?.find((c) => c.id === selecionadaId) ?? null : null;
  const temFiltro = busca.trim() !== "" || status !== "todos" || cidade !== "";
  const limparFiltros = () => {
    setBusca("");
    setStatus("todos");
    setCidade("");
  };
  const tentarNovamente = () => {
    setCarregando(true);
    setErro(null);
    setTentativa((n) => n + 1);
  };
  const fechar = () => setSelecionadaId(null);

  // O botão/pino que abriu o detalhe guarda o foco para devolvê-lo no fechamento.
  // Usa o próprio gatilho do evento (currentTarget) e, sem ele, o activeElement.
  const capturarGatilho = (gatilho?: HTMLButtonElement | null) => {
    if (gatilho) {
      gatilhoRef.current = gatilho;
      return;
    }
    if (typeof document !== "undefined" && document.activeElement instanceof HTMLButtonElement) {
      gatilhoRef.current = document.activeElement;
    }
  };
  const abrir = (id: string, gatilho?: HTMLButtonElement | null) => {
    capturarGatilho(gatilho);
    setSelecionadaId(id);
  };

  return (
    <div data-testid="mesa-fase0" className="mx-auto flex min-h-0 w-full min-w-0 max-w-[1600px] flex-col gap-4 p-1 sm:p-2">
      <FaixaAmostra />

      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <h1 className="flex items-center gap-2 text-2xl font-medium tracking-tight text-text">
            <Truck size={24} aria-hidden />
            Expedição
          </h1>
          <p className="text-sm text-muted-foreground">
            Mesa de despacho · prévia interna com dados de exemplo
          </p>
        </div>
        <Badge variant="warning">Prévia P3-Fase 0</Badge>
      </header>

      {carregando ? (
        <div data-testid="estado-carregando" aria-busy="true" className="space-y-4">
          <p role="status" className="text-sm text-muted-foreground">
            Carregando…
          </p>
          <div className="grid min-w-0 gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]">
            <div className="space-y-3 rounded-xl border border-border bg-surface p-4">
              <Skeleton className="h-10 w-full" />
              <Skeleton className="h-20 w-full" />
              <Skeleton className="h-20 w-full" />
              <Skeleton className="h-20 w-full" />
            </div>
            <div className="space-y-2 rounded-xl border border-border bg-surface p-4">
              <Skeleton className="h-6 w-40" />
              <Skeleton className="h-[360px] w-full bg-map-block" />
            </div>
          </div>
        </div>
      ) : erro ? (
        <ErrorState
          title={erro.titulo}
          description={erro.descricao || undefined}
          onRetry={erro.permiteTentarNovamente ? tentarNovamente : undefined}
          retryLabel="Tentar novamente"
          icon={<WarningOctagon size={24} aria-hidden />}
          className="min-h-[320px]"
        />
      ) : dados ? (
        dados.length === 0 ? (
          <div data-testid="estado-vazio">
            <EmptyState
              kind="sem-dados"
              icon={<Truck size={24} aria-hidden />}
              title="Nenhuma carga para acompanhar"
              description="As cargas criadas para esta organização aparecem aqui."
            />
          </div>
        ) : (
          <div
            className={cn(
              "grid min-w-0 gap-4",
              selecionadaId && isDesktop
                ? "xl:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)_minmax(320px,340px)]"
                : "xl:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]",
            )}
          >
            <section aria-labelledby="lista-titulo" className="flex min-w-0 flex-col gap-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 id="lista-titulo" className="text-base font-medium">
                  Cargas
                </h2>
                <span aria-live="polite" className="text-xs text-muted-foreground">
                  {filtradas.length} de {dados.length} cargas
                </span>
              </div>

              <div className="grid gap-2 rounded-xl border border-border bg-surface p-3 sm:grid-cols-2 xl:grid-cols-1">
                <div className="space-y-1 sm:col-span-2 xl:col-span-1">
                  <label
                    htmlFor="busca-cargas"
                    className="block text-xs font-medium text-muted-foreground"
                  >
                    Buscar carga
                  </label>
                  <div className="relative">
                    <MagnifyingGlass
                      size={16}
                      aria-hidden
                      className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-muted-foreground"
                    />
                    <Input
                      id="busca-cargas"
                      value={busca}
                      onChange={(e) => setBusca(e.target.value)}
                      placeholder="Número, placa ou cidade"
                      className="pl-9"
                    />
                  </div>
                </div>
                <div className="space-y-1">
                  <label
                    htmlFor="status-cargas"
                    className="block text-xs font-medium text-muted-foreground"
                  >
                    Filtrar por status
                  </label>
                  <NativeSelect
                    id="status-cargas"
                    value={status}
                    onChange={(e) => setStatus(e.target.value as EstadoDaCarga | "todos")}
                  >
                    <option value="todos">Todos os status</option>
                    <option value="queued">Na fila</option>
                    <option value="next">Próxima</option>
                    <option value="active">Em rota</option>
                    <option value="done">Concluída</option>
                    <option value="issue">Com problema</option>
                  </NativeSelect>
                </div>
                <div className="space-y-1">
                  <label
                    htmlFor="cidade-cargas"
                    className="block text-xs font-medium text-muted-foreground"
                  >
                    Cidade
                  </label>
                  <NativeSelect id="cidade-cargas" value={cidade} onChange={(e) => setCidade(e.target.value)}>
                    <option value="">Todas as cidades</option>
                    {cidades.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </NativeSelect>
                </div>
              </div>

              {filtradas.length === 0 ? (
                <div data-testid="estado-filtro-vazio">
                  <EmptyState
                    kind="sem-resultado"
                    icon={<MagnifyingGlass size={24} aria-hidden />}
                    title="Nenhum resultado para este filtro."
                    description="Ajuste a busca ou limpe os filtros para ver todas as cargas."
                    action={
                      <Button type="button" variant="secondary" onClick={limparFiltros}>
                        Limpar filtros
                      </Button>
                    }
                  />
                </div>
              ) : (
                <ul data-testid="lista-cargas" className="space-y-2">
                  {filtradas.map((carga) => {
                    const info = STATUS_INFO[carga.status];
                    const aberta = selecionadaId === carga.id;
                    return (
                      <li key={carga.id}>
                        <article
                          className={cn(
                            "rounded-xl border bg-surface p-3 transition-colors",
                            aberta ? "border-accent" : "border-border",
                          )}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <h3 className="text-sm font-semibold text-text">Carga {carga.numero}</h3>
                              <p className="text-xs text-muted-foreground">
                                {carga.bairro} · {carga.cidade}/{carga.uf}
                              </p>
                            </div>
                            <StatusPill
                              tone={info.tone}
                              icon={info.icone}
                              className="shrink-0 whitespace-nowrap"
                            >
                              {info.rotulo}
                            </StatusPill>
                          </div>
                          <dl className="mt-2 grid gap-x-3 gap-y-1 text-xs sm:grid-cols-2">
                            <div className="min-w-0">
                              <dt className="text-muted-foreground">Veículo</dt>
                              <dd className="break-words font-medium">
                                {carga.placa} · {carga.veiculo_tipo}
                              </dd>
                            </div>
                            <div className="min-w-0">
                              <dt className="text-muted-foreground">Motorista</dt>
                              <dd className="break-words font-medium">{carga.motorista_nome}</dd>
                            </div>
                            <div className="col-span-2">
                              <dt className="text-muted-foreground">Posição</dt>
                              <dd className="font-medium">{textoDaPosicao(carga)}</dd>
                            </div>
                          </dl>
                          <div className="mt-3 flex justify-end">
                            <Button
                              type="button"
                              variant="secondary"
                              size="sm"
                              aria-expanded={aberta}
                              aria-controls="detalhe-carga"
                              onClick={(e) => abrir(carga.id, e.currentTarget)}
                            >
                              Ver detalhes
                            </Button>
                          </div>
                        </article>
                      </li>
                    );
                  })}
                </ul>
              )}
              {temFiltro && filtradas.length > 0 ? (
                <div>
                  <Button type="button" variant="ghost" size="sm" onClick={limparFiltros}>
                    Limpar filtros
                  </Button>
                </div>
              ) : null}
            </section>

            <MapaFase0 cargas={filtradas} selecionadaId={selecionadaId} aoSelecionar={abrir} />

            {selecionada && isDesktop ? (
              <aside
                id="detalhe-carga"
                aria-label={`Detalhes da carga ${selecionada.numero}`}
                data-testid="drawer-carga"
                className="hidden min-w-0 rounded-xl border border-border bg-surface p-4 xl:block"
              >
                <DetalheDaCarga carga={selecionada} aoFechar={fechar} />
              </aside>
            ) : null}
            {isDesktop && selecionadaId && !selecionada ? (
              <aside
                id="detalhe-carga"
                aria-label="Carga não encontrada"
                data-testid="detalhe-404"
                className="hidden min-w-0 rounded-xl border border-border bg-surface p-4 xl:block"
              >
                <ErrorState
                  title="Carga não encontrada"
                  description="Esta carga não existe ou não está disponível para esta organização."
                  icon={<Warning size={24} aria-hidden />}
                />
                <div className="mt-2 flex justify-end">
                  <Button type="button" variant="secondary" size="sm" onClick={fechar}>
                    Voltar para a lista
                  </Button>
                </div>
              </aside>
            ) : null}
          </div>
        )
      ) : null}

      {dados && !carregando && selecionadaId && !isDesktop ? (
        <Sheet open onOpenChange={(aberto) => (!aberto ? fechar() : undefined)}>
          <SheetContent
            id="detalhe-carga"
            side="right"
            data-testid="sheet-carga"
            className="inset-y-auto top-14 bottom-0 h-auto w-[min(calc(100vw-2.5rem),420px)] overflow-y-auto border-border p-0 [&>button]:z-40 [&>button]:bg-surface [&>button]:opacity-100"
          >
            <SheetHeader className="sr-only">
              <SheetTitle>Detalhes da carga</SheetTitle>
              <SheetDescription>Detalhe e linha do tempo da carga de exemplo.</SheetDescription>
            </SheetHeader>
            {/* Linha própria do X absoluto do SheetContent (top-2 + h-11). A faixa S-13
                começa abaixo dela; ao rolar, o X sai de cena antes da faixa fixar no topo.
                Em zoom de texto 200% nenhuma palavra fica sob o botão. */}
            <div
              aria-hidden="true"
              data-testid="sheet-folga-fechar"
              className="h-14 border-b border-border bg-surface"
            />
            <FaixaAmostra />
            <p className="border-b border-border bg-map-attribution-bg px-4 py-1 text-[12px] leading-4 text-map-label">
              © OpenStreetMap contributors
            </p>
            <div className="p-4 pt-4">
              {selecionada ? (
                <DetalheDaCarga carga={selecionada} aoFechar={fechar} />
              ) : (
                <div data-testid="detalhe-404">
                  <ErrorState
                    title="Carga não encontrada"
                    description="Esta carga não existe ou não está disponível para esta organização."
                    icon={<Warning size={24} aria-hidden />}
                  />
                  <div className="mt-2 flex justify-end">
                    <Button type="button" variant="secondary" size="sm" onClick={fechar}>
                      Voltar para a lista
                    </Button>
                  </div>
                </div>
              )}
            </div>
          </SheetContent>
        </Sheet>
      ) : null}
    </div>
  );
}
