"use client";

import * as React from "react";
import Link from "next/link";

import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import {
  estadoDoPinoDaParada,
  rotuloDoStatusDaCarga,
  rotuloDoStatusDaParada,
  sinalDaPosicao,
  type CargaDoMapa,
  type EventoTimeline,
  type ParadaDoMapa,
  type RespostaTimeline,
} from "@/lib/expedicao/live-ops/contrato";
import { rotuloDoEventoDaTimeline } from "@/lib/expedicao/live-ops/fixtures";
import type { FonteLiveOps } from "@/lib/expedicao/live-ops/fonte";
import {
  formatarDataHora,
  formatarDistancia,
  formatarDuracao,
  formatarHora,
  formatarMoeda,
  rotuloDaFonteTimeline,
  rotuloDoMotivoDaLacuna,
  textoDoDetalheDoEvento,
} from "@/lib/expedicao/live-ops/formato";
import {
  CheckCircle,
  Clock,
  Crosshair,
  Info,
  MapPin,
  Package,
  Truck,
  Warning,
  X,
} from "@/lib/ui/icons";
import { cn } from "@/lib/utils";

const COR_DO_PONTO: Record<string, string> = {
  pendente: "var(--map-state-queued)",
  proxima: "var(--map-state-next)",
  atendimento: "var(--map-state-active)",
  entregue: "var(--map-state-done)",
  problema: "var(--map-state-issue)",
};

function IconeDoEvento({ evento }: { evento: EventoTimeline }) {
  const tipo = evento.tipo;
  if (tipo.includes("comprovante") || tipo.includes("proof") || tipo === "pedido_entregue" || tipo.includes("entregue")) {
    return <CheckCircle size={15} aria-hidden />;
  }
  if (tipo.includes("rota") || tipo.includes("iniciada")) return <Truck size={15} aria-hidden />;
  if (tipo.includes("geocod")) return <Crosshair size={15} aria-hidden />;
  if (tipo.includes("entrada")) return <MapPin size={15} aria-hidden />;
  if (tipo.includes("devolv") || tipo.includes("ocorr")) return <Warning size={15} aria-hidden />;
  if (tipo.includes("separad") || tipo.includes("status")) return <Package size={15} aria-hidden />;
  return <Clock size={15} aria-hidden />;
}

interface DetalheCargaProps {
  carga: CargaDoMapa;
  fonte: FonteLiveOps;
  agoraMs: number;
  limiteMin: number;
  paradaSelecionadaId: string | null;
  aoSelecionarParada: (parada: ParadaDoMapa, gatilho?: HTMLElement) => void;
  aoFechar: () => void;
  idSuffix: string;
  prenderFoco?: boolean;
  aoFocarTitulo?: (el: HTMLHeadingElement | null) => void;
}

function ListaDeEventos({ evento }: { evento: EventoTimeline }) {
  const linhas = textoDoDetalheDoEvento(evento);
  return (
    <li className="flex items-start gap-2.5">
      <span className="mt-0.5 inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-muted text-text-muted">
        <IconeDoEvento evento={evento} />
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-[13px] leading-snug font-medium text-text">
          {rotuloDoEventoDaTimeline(evento.tipo)}
        </p>
        {linhas.length > 0 ? (
          <ul className="mt-0.5 space-y-0.5 text-[12px] leading-snug text-text-muted">
            {linhas.map((linha) => (
              <li key={linha}>{linha}</li>
            ))}
          </ul>
        ) : null}
        <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[12px] text-text-muted tabular-nums">
          <span>{formatarDataHora(evento.em)}</span>
          {evento.ator.nome ? <span>· {evento.ator.nome}</span> : null}
          <span className="inline-flex items-center rounded-full border border-border bg-surface px-1.5 py-0.5 text-[12px] leading-none">
            {rotuloDaFonteTimeline(evento.fonte)}
          </span>
        </p>
      </div>
    </li>
  );
}

export function DetalheCarga({
  carga,
  fonte,
  agoraMs,
  limiteMin,
  paradaSelecionadaId,
  aoSelecionarParada,
  aoFechar,
  idSuffix,
  prenderFoco = false,
  aoFocarTitulo,
}: DetalheCargaProps) {
  const [timeline, setTimeline] = React.useState<RespostaTimeline | null>(null);
  const [carregandoTimeline, setCarregandoTimeline] = React.useState(true);
  const [erroTimeline, setErroTimeline] = React.useState<string | null>(null);
  const [tentativa, setTentativa] = React.useState(0);
  const tituloId = `f1-detalhe-titulo-${idSuffix}`;
  const conteudoRef = React.useRef<HTMLDivElement>(null);

  React.useEffect(() => {
    let cancelado = false;
    setCarregandoTimeline(true);
    setErroTimeline(null);
    fonte
      .consultarTimeline(carga.id)
      .then((r) => {
        if (cancelado) return;
        setTimeline(r);
        setCarregandoTimeline(false);
      })
      .catch((e) => {
        if (cancelado) return;
        setErroTimeline(e instanceof Error ? e.message : "Falha ao carregar a linha do tempo.");
        setCarregandoTimeline(false);
      });
    return () => {
      cancelado = true;
    };
  }, [fonte, carga.id, tentativa]);

  // Foco preso apenas quando o sheet mobile se apresenta como diálogo modal.
  React.useEffect(() => {
    if (!prenderFoco) return;
    const aoTeclar = (ev: KeyboardEvent) => {
      if (ev.key !== "Tab") return;
      const raiz = conteudoRef.current?.closest<HTMLElement>("[data-f1-detalhe]");
      if (!raiz) return;
      const focaveis = [
        ...raiz.querySelectorAll<HTMLElement>(
          'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ),
      ].filter((el) => el.offsetParent !== null);
      if (focaveis.length === 0) return;
      const primeiro = focaveis[0]!;
      const ultimo = focaveis[focaveis.length - 1]!;
      if (ev.shiftKey && document.activeElement === primeiro) {
        ev.preventDefault();
        ultimo.focus();
      } else if (!ev.shiftKey && document.activeElement === ultimo) {
        ev.preventDefault();
        primeiro.focus();
      }
    };
    document.addEventListener("keydown", aoTeclar);
    return () => document.removeEventListener("keydown", aoTeclar);
  }, [prenderFoco]);

  const sinal = sinalDaPosicao(carga.ultima_posicao, carga.status, agoraMs, limiteMin);
  const paradasComCoordenada = carga.paradas.filter((p) => p.latitude != null && p.longitude != null);
  const foraDoMapa = carga.paradas.filter((p) => p.latitude == null || p.longitude == null);
  const rota = carga.rotas[0] ?? null;

  return (
    <div data-f1-detalhe={idSuffix} className="flex h-full min-h-0 flex-col bg-surface">
      <div className="flex shrink-0 items-start justify-between gap-2 border-b border-border px-4 py-3">
        <div className="min-w-0">
          <p className="text-[12px] leading-tight font-medium tracking-wide text-text-muted uppercase">
            Carga {String(carga.numero).padStart(3, "0")} · {rotuloDoStatusDaCarga(carga.status)}
          </p>
          <h2
            id={tituloId}
            ref={aoFocarTitulo}
            tabIndex={-1}
            className="mt-0.5 text-[16px] leading-tight font-semibold text-text outline-hidden"
          >
            {carga.motorista_nome ?? "Sem motorista"} · {carga.veiculo_tipo ?? "Veículo"}{" "}
            {carga.placa ?? ""}
          </h2>
        </div>
        <button
          type="button"
          aria-label="Fechar detalhes"
          title="Fechar detalhes"
          onClick={aoFechar}
          className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-border text-text hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-surface focus-visible:outline-hidden lg:h-9 lg:w-9"
        >
          <X size={17} aria-hidden />
        </button>
      </div>

      <div
        ref={conteudoRef}
        tabIndex={0}
        aria-label={`Conteúdo dos detalhes da carga ${carga.numero}`}
        className="min-h-0 flex-1 overflow-y-auto p-4 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring focus-visible:outline-hidden"
      >
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-border bg-muted px-2.5 py-1 text-[12px] font-medium text-text">
            <span
              aria-hidden
              className="inline-block h-2 w-2 rounded-full"
              style={{ background: carga.status === "em_rota" ? "var(--map-state-next)" : "var(--map-state-queued)" }}
            />
            {rotuloDoStatusDaCarga(carga.status)}
          </span>
          <span className="rounded-full bg-muted px-2.5 py-1 text-[12px] text-text-muted tabular-nums">
            {carga.contagens.entregues}/{carga.contagens.paradas} entregues
          </span>
          {carga.rota_versao_confirmada != null ? (
            <span className="rounded-full bg-muted px-2.5 py-1 text-[12px] text-text-muted tabular-nums">
              Confirmada pelo motorista: v{carga.rota_versao_confirmada}
            </span>
          ) : (
            <span className="rounded-full bg-muted px-2.5 py-1 text-[12px] text-text-muted">
              Sem confirmação do motorista
            </span>
          )}
        </div>

        <div className="mt-3 space-y-1.5 text-[13px]">
          <div className="flex items-start gap-1.5 text-text">
            <MapPin size={15} aria-hidden className="mt-0.5 shrink-0 text-text-muted" />
            <div>
              <span className="sr-only">Endereços</span>
              <div>
                {Array.from(new Set(carga.paradas.map((p) => [p.cidade, p.uf].filter(Boolean).join("/")).filter(Boolean))).join(" → ") || "Sem endereço cadastrado"}
              </div>
            </div>
          </div>
          <div className="flex items-start gap-1.5 text-text-muted">
            <Truck size={15} aria-hidden className="mt-0.5 shrink-0" />
            <div>
              <span className="sr-only">Rota e veículo</span>
              <div>
                Rota versão {carga.rota_versao} ·{" "}
                {rota
                  ? `${formatarDistancia(rota.distancia_m)} · ${formatarDuracao(rota.duracao_s)} · ${rota.origem === "distribuicao_ativa" ? "distribuição ativa" : "rota salva da carga"}`
                  : "sem rota salva"}
                <span className="block text-[12px]">
                  {carga.rota_versao_publicada == null
                    ? "Publicação não registrada (F1)"
                    : `Versão publicada ${carga.rota_versao_publicada}${carga.rota_publicada_em ? ` em ${formatarDataHora(carga.rota_publicada_em)}` : ""}`}
                </span>
              </div>
            </div>
          </div>
          <div className="flex items-start gap-1.5 text-text-muted">
            <Clock size={15} aria-hidden className="mt-0.5 shrink-0" />
            <div>
              <span className="sr-only">Último sinal</span>
              <div>
                {sinal.texto ?? "Sem rastreio enquanto a carga está na doca."}
                {carga.ultima_posicao ? (
                  <span className="block text-[12px]">
                    Última posição às {formatarHora(carga.ultima_posicao.em)}
                    {carga.ultima_posicao.precisao_m != null
                      ? ` · precisão ${Math.round(carga.ultima_posicao.precisao_m)} m`
                      : ""}
                  </span>
                ) : null}
              </div>
            </div>
          </div>
        </div>

        <section className="mt-4" aria-labelledby={`f1-paradas-${idSuffix}`}>
          <h3 id={`f1-paradas-${idSuffix}`} className="text-[12px] font-semibold tracking-wide text-text-muted uppercase">
            Paradas ({carga.paradas.length})
          </h3>
          <ul className="mt-1.5 space-y-1.5">
            {carga.paradas.map((parada) => {
              const estado = estadoDoPinoDaParada(parada);
              const selecionada = `${carga.id}::${parada.chave}` === paradaSelecionadaId;
              const semCoord = parada.latitude == null || parada.longitude == null;
              return (
                <li key={parada.chave}>
                  <div
                    className={cn(
                      "rounded-xl border transition-colors",
                      selecionada
                        ? "border-accent bg-accent-soft"
                        : "border-border bg-surface hover:bg-muted/60",
                    )}
                  >
                    <button
                      type="button"
                      aria-current={selecionada ? "true" : undefined}
                      onClick={(ev) => aoSelecionarParada(parada, ev.currentTarget)}
                      className="flex min-h-11 w-full items-start gap-2 rounded-xl px-2.5 py-2 text-left focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-surface focus-visible:outline-hidden"
                    >
                      <span
                        aria-hidden
                        className="mt-0.5 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[12px] font-bold"
                        style={{ background: COR_DO_PONTO[estado], color: "var(--map-pin-text)" }}
                      >
                        {parada.sequencia}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[13px] font-semibold text-text">
                          {parada.cliente_nome}
                        </span>
                        <span className="block text-[12px] leading-snug text-text-muted">
                          {[parada.endereco, [parada.cidade, parada.uf].filter(Boolean).join("/")].filter(Boolean).join(" · ") || "Sem endereço"}
                        </span>
                        <span className="mt-0.5 block text-[12px] text-text-muted">
                          <span className="font-medium text-text">{rotuloDoStatusDaParada(parada.status)}</span>
                          {semCoord ? " · Fora do mapa (sem coordenada)" : ""}
                          {parada.pedidos.length > 0
                            ? ` · ${parada.pedidos.length} ${parada.pedidos.length === 1 ? "pedido" : "pedidos"}`
                            : ""}
                        </span>
                        {parada.pedidos.length > 0 ? (
                          <span className="mt-1 block space-y-0.5">
                            {parada.pedidos.map((pedido) => (
                              <span key={pedido.order_id} className="flex items-center justify-between gap-2 text-[12px] text-text-muted">
                                <span className="truncate">
                                  Pedido {pedido.numero} · {rotuloDoStatusDaParada(pedido.status)}
                                </span>
                                <span className="shrink-0 tabular-nums">{formatarMoeda(pedido.total_cents)}</span>
                              </span>
                            ))}
                          </span>
                        ) : null}
                        {semCoord ? (
                          <span className="mt-1 block rounded-lg border border-warning/40 bg-warning-bg px-2 py-1 text-[12px] leading-snug text-warning-fg">
                            {parada.geo_motivo ?? "Parada sem coordenada confiável."}
                            {parada.campos_faltando.length > 0
                              ? ` Campos faltando: ${parada.campos_faltando.join(", ")}.`
                              : ""}
                          </span>
                        ) : null}
                      </span>
                    </button>
                    {semCoord && parada.pedidos[0] ? (
                      <Link
                        href={`/app/pedidos/${parada.pedidos[0].order_id}`}
                        className="mx-2.5 mb-2 inline-flex min-h-11 items-center text-[12px] font-medium text-accent-ink underline underline-offset-2 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-hidden lg:min-h-8"
                      >
                        Abrir pedido para corrigir o endereço
                      </Link>
                    ) : null}
                  </div>
                </li>
              );
            })}
          </ul>
          {foraDoMapa.length > 0 ? (
            <p className="mt-2 flex items-start gap-1.5 rounded-xl border border-warning/40 bg-warning-bg px-2.5 py-2 text-[12px] leading-snug text-warning-fg">
              <Warning size={14} aria-hidden className="mt-0.5 shrink-0" />
              {foraDoMapa.length === 1
                ? "1 parada sem coordenada: fica na lista e não vira pino no mapa."
                : `${foraDoMapa.length} paradas sem coordenada: ficam na lista e não viram pino no mapa.`}
            </p>
          ) : null}
          {paradasComCoordenada.length === 0 && foraDoMapa.length > 0 ? (
            <p className="mt-1 text-[12px] text-text-muted">Nenhuma parada desta carga tem coordenada para o mapa.</p>
          ) : null}
        </section>

        <section className="mt-4" aria-labelledby={`f1-timeline-${idSuffix}`}>
          <h3 id={`f1-timeline-${idSuffix}`} className="text-[12px] font-semibold tracking-wide text-text-muted uppercase">
            Linha do tempo
          </h3>
          {carregandoTimeline ? (
            <div role="status" aria-live="polite" className="mt-2 space-y-2">
              <p className="text-[12px] text-text-muted">Carregando a linha do tempo…</p>
              <Skeleton className="h-10 w-full" />
              <Skeleton className="h-10 w-5/6" />
            </div>
          ) : erroTimeline ? (
            <div role="alert" className="mt-2 rounded-xl border border-border bg-muted/40 p-3 text-[13px]">
              <p className="font-medium text-text">Não foi possível carregar a linha do tempo.</p>
              <p className="mt-0.5 text-[12px] text-text-muted">{erroTimeline}</p>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                className="mt-2"
                onClick={() => setTentativa((n) => n + 1)}
              >
                Tentar novamente
              </Button>
            </div>
          ) : timeline ? (
            <>
              {timeline.lacunas.map((lacuna, i) => (
                <div
                  key={`${lacuna.de ?? "inicio"}-${lacuna.ate ?? "agora"}-${i}`}
                  className="mt-2 rounded-xl border border-dashed border-border bg-muted/30 px-3 py-2 text-[12px] leading-snug text-text-muted"
                >
                  <p className="font-medium text-text">Sem eventos registrados neste período</p>
                  <p className="mt-0.5 tabular-nums">
                    {lacuna.de ? formatarDataHora(lacuna.de) : "Início"} até{" "}
                    {lacuna.ate ? formatarDataHora(lacuna.ate) : "agora"}
                  </p>
                  <p>{rotuloDoMotivoDaLacuna(lacuna.motivo)}</p>
                </div>
              ))}
              {timeline.eventos.length === 0 ? (
                <p className="mt-2 text-[13px] text-text-muted">
                  {timeline.lacunas.length > 0
                    ? "Nenhum evento registrado além da lacuna acima."
                    : "Sem eventos registrados para esta carga."}
                </p>
              ) : (
                <ol className="mt-2 space-y-2.5">
                  {timeline.eventos.map((evento) => (
                    <ListaDeEventos key={`${evento.fonte}:${evento.id}`} evento={evento} />
                  ))}
                </ol>
              )}
              {timeline.cobertura.truncada ? (
                <p className="mt-2 text-[12px] text-text-muted">
                  Histórico truncado pelo limite de eventos; há eventos mais antigos fora deste recorte.
                </p>
              ) : null}
              {timeline.cobertura.limitacoes.length > 0 ? (
                <details className="mt-3 rounded-xl border border-border bg-muted/30 px-3 py-2 text-[12px] text-text-muted">
                  <summary className="cursor-pointer font-medium text-text">
                    Limitações desta leitura
                  </summary>
                  <ul className="mt-1 list-disc space-y-1 pl-4">
                    {timeline.cobertura.limitacoes.map((l) => (
                      <li key={l}>{l}</li>
                    ))}
                  </ul>
                </details>
              ) : null}
            </>
          ) : null}
        </section>

        <p className="mt-4 flex items-start gap-1.5 rounded-xl bg-muted/50 px-3 py-2 text-[12px] leading-snug text-text-muted">
          <Info size={14} aria-hidden className="mt-0.5 shrink-0" />
          Prévia F1 somente leitura: nenhuma ação cria, edita, publica ou inicia rota.
        </p>
      </div>
    </div>
  );
}
