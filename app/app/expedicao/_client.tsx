"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";

import { showApiError } from "@/components/feedback/ApiErrorToast";
import { NexusEmptyState } from "@/components/nexus-ui/feedback/NexusEmptyState";
import { NexusErrorState } from "@/components/nexus-ui/feedback/NexusErrorState";
import { nexusToast } from "@/components/nexus-ui/feedback/nexus-toast";
import { useConfirmar } from "@/components/nexus-ui/forms/ConfirmacaoProvider";
import { NexusPageHeader } from "@/components/nexus-ui/layout/NexusPageHeader";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { useT } from "@/hooks/i18n/useT";
import { apiClient } from "@/lib/api/client";
import { carregarOutbox } from "@/lib/entregas/outbox";
import { chaveDeBusca } from "@/lib/expedicao/buscar-embarcavel";
import {
  diasDeMontagemParada,
  type ChaveExcecao,
  type ExcecaoDoDespacho,
} from "@/lib/expedicao/excecoes-do-despacho";
import type { SituacaoDaExpedicao } from "@/lib/expedicao/situacao-da-expedicao";
import { comoMoeda } from "@/lib/format/moeda";
import {
  numeroDaCarga,
  ROTULO_DA_CARGA,
  type Carga,
  type StatusDaCarga,
} from "@/lib/schemas/expedicao";
import { chaveDoDia } from "@/lib/tempo/dia";
import {
  ArrowRight,
  ArrowsClockwise,
  CaretDown,
  CheckCircle,
  FileText,
  MagnifyingGlass,
  MapPin,
  Package,
  Truck,
  Warning,
} from "@/lib/ui/icons";
import { cn } from "@/lib/utils";

interface Textos {
  titulo: string;
  subtitulo: string;
  nova: string;
  cargas: string;
  vazias: string;
  embarcaveis: string;
  verRomaneio: string;
  frota: string;
  novoConsole: string;
}

/** Quantas paradas a carga tem, quantas já tiveram desfecho e para onde ela vai. */
export interface ProgressoDaCarga {
  total: number;
  entregues: number;
  devolvidos: number;
  /**
   * Cidades da rota, na ordem das paradas e sem repetir. É a primeira coisa
   * que a operação pergunta ("essa é a carga de Canoinhas ou a de Mafra?") e
   * era a única que a linha não respondia.
   */
  cidades: string[];
  /** Paradas cujo endereço não resolve cidade — dito, não escondido. */
  semCidade: number;
  /**
   * Paradas cujo destino (0308) ainda não tem latitude/longitude. É o que o
   * "Resolver" da linha manda geocodificar em lote (P0-2).
   */
  semCoordenada?: number;
  /**
   * Veículos e motoristas da distribuição confirmada (migration 0307), já com
   * a placa/o nome resolvidos no servidor. Vazio = carga anterior à
   * distribuição por veículo (o veículo dela é o `placa` da própria carga).
   */
  veiculos: string[];
  motoristas: string[];
}

type FiltroDeCargas = "todas" | "em_rota" | "montando" | "concluidas" | "canceladas";

const PONTO_DA_CARGA: Record<StatusDaCarga, string> = {
  montando: "bg-warning",
  em_rota: "bg-info",
  concluida: "bg-success",
  cancelada: "bg-error",
};

/** Carga em rota primeiro, montagem depois: é a ordem em que a operação olha. */
const ORDEM_DO_STATUS: Record<StatusDaCarga, number> = {
  em_rota: 0,
  montando: 1,
  concluida: 2,
  cancelada: 3,
};

/** `2026-10-26` → `26/10/2026`. */
function diaCompleto(chave: string): string {
  if (!chave || chave.length < 10) return "—";
  return `${chave.slice(8, 10)}/${chave.slice(5, 7)}/${chave.slice(0, 4)}`;
}

/**
 * TEM SINAL? — o mesmo padrão canônico de `pedidos/_client.tsx` (F-28).
 *
 * `useSyncExternalStore` evita divergência de hidratação: o servidor renderiza
 * online e o cliente corrige quando `navigator.onLine` é falso. Os eventos
 * `online`/`offline` do navegador são a fonte; ao voltar, a tela revalida.
 */
function assinarRede(aoMudar: () => void): () => void {
  window.addEventListener("online", aoMudar);
  window.addEventListener("offline", aoMudar);
  return () => {
    window.removeEventListener("online", aoMudar);
    window.removeEventListener("offline", aoMudar);
  };
}

function lerRede(): boolean {
  return typeof navigator === "undefined" ? true : navigator.onLine !== false;
}

/**
 * A BARRA DE PARADAS — o desfecho de cada uma em um traço.
 *
 * Entregue e devolvido são desfechos diferentes e a barra não pode pintar os
 * dois de verde: devolução é exceção, e é justamente ela que precisa saltar.
 * O que ainda não teve desfecho fica no fundo neutro.
 */
function BarraDeParadas({ progresso }: { progresso: ProgressoDaCarga }) {
  const { total, entregues, devolvidos } = progresso;
  const pctEntregue = total > 0 ? (entregues / total) * 100 : 0;
  const pctDevolvido = total > 0 ? (devolvidos / total) * 100 : 0;
  return (
    <span aria-hidden className="flex h-1.5 w-12 shrink-0 overflow-hidden rounded-full bg-muted">
      <span className="h-full bg-success" style={{ width: `${pctEntregue}%` }} />
      <span className="h-full bg-error" style={{ width: `${pctDevolvido}%` }} />
    </span>
  );
}

/**
 * A EXPEDIÇÃO — uma mesa de despacho, não um painel de indicadores.
 *
 * A tela responde a duas perguntas na ordem em que a operação as faz:
 *
 *   1. o que está na rua e o que está na doca (a faixa de situação, que também
 *      filtra — não é enfeite de dashboard);
 *   2. qual carga precisa de mim agora (a fila, agrupada por estado, com a
 *      exceção marcada na própria linha).
 *
 * Montar a próxima carga é uma TELA (`/app/expedicao/nova`), não uma coluna ao
 * lado da fila: decidir o que sai e escolher os pedidos são tarefas diferentes,
 * e empilhar as duas na mesma dobra deixava as duas apertadas.
 */
/**
 * Piso de 44 px para QUALQUER alvo dentro da expedição. O instrumento do D
 * conta abaixo de 40 px; a régua de conforto é 44 e o WCAG AA é 24. Aplicar no
 * contêiner evita repetir a classe em cada botão/link e mantém a densidade: o
 * alvo cresce, o texto não.
 */
const ALVOS_DE_TOQUE =
  "[&_a]:min-h-11 [&_button]:min-h-11 [&_a]:min-w-11 [&_button]:min-w-11 [&_input]:min-h-11";

export function ExpedicaoClient({
  inicial,
  situacao,
  excecoes = [],
  excecao,
  progresso = {},
  podeCriar,
  motorista = false,
  novoConsoleHref = null,
  avisosNaFila = 0,
  erroInicial = false,
  causaSegura,
  textos,
}: {
  inicial: Carga[];
  /**
   * A faixa de situação já particionada no servidor. A lista de pedidos em si
   * vive na subtela `/app/expedicao/nova` — aqui só o que a faixa mostra. Um
   * pedido aparece em UMA célula: contar de novo no cliente recriaria o erro.
   */
  situacao: SituacaoDaExpedicao;
  /** Exceções medidas no servidor — cada contagem já leva à lista filtrada. */
  excecoes?: ExcecaoDoDespacho[];
  excecao?: ChaveExcecao;
  /**
   * `shipment_id` → paradas/entregues. Vem do servidor porque a lista de cargas
   * não carrega os itens: sem isto a linha da carga diz "em rota" e não diz se
   * falta uma entrega ou vinte.
   */
  progresso?: Record<string, ProgressoDaCarga>;
  podeCriar: boolean;
  /** Entregador: o cartão da carga abre a cabine (mapa), não a ficha. */
  motorista?: boolean;
  /**
   * PR-F: href do botão "Novo console", resolvido no SERVIDOR com a mesma
   * regra do item de menu (flag + allowlist + URL da zona). `null` = o botão
   * não é renderizado; o cliente nunca conhece flag, allowlist ou org.
   */
  novoConsoleHref?: string | null;
  /**
   * Avisos de "saiu para entrega" esperando o número de expedição voltar
   * (migration 0299). Zero é o normal; acima de zero, a tela avisa — o
   * despachante não pode achar que o cliente foi avisado quando não foi.
   */
  avisosNaFila?: number;
  /**
   * A leitura do servidor falhou (D1-05): `inicial` vazio nesse caso é ausência
   * de dado, não ausência de cargas. A tela mostra erro com retry, nunca o
   * estado vazio ("Nenhuma carga ainda").
   */
  erroInicial?: boolean;
  /** Código técnico seguro (sem PII) para dar suporte ao erro, quando houver. */
  causaSegura?: string;
  textos: Textos;
}) {
  const t = useT();
  const router = useRouter();
  const confirmar = useConfirmar();
  const online = React.useSyncExternalStore(assinarRede, lerRede, () => true);
  const redeAnterior = React.useRef(online);
  // Ao voltar a rede, revalida sozinho: o banner some e o último dado velho do
  // cache/service worker é substituído pelo do servidor.
  React.useEffect(() => {
    if (online && !redeAnterior.current) router.refresh();
    redeAnterior.current = online;
  }, [online, router]);

  // ── Fila de cargas ────────────────────────────────────────────────────────
  const [filtroCargas, setFiltroCargas] = React.useState<FiltroDeCargas>("todas");
  const [buscaCarga, setBuscaCarga] = React.useState("");
  // Filtros por veículo e motorista: a atribuição da distribuição, não o campo
  // legado da carga. Sem eles, achar "o que sai com o ABC1D23 hoje" era rolar a
  // fila inteira lendo placa por placa.
  const [filtroVeiculo, setFiltroVeiculo] = React.useState("");
  const [filtroMotorista, setFiltroMotorista] = React.useState("");
  const [historicoAberto, setHistoricoAberto] = React.useState(false);
  const [onlineLista, setOnlineLista] = React.useState(true);
  const [pendentesLista, setPendentesLista] = React.useState(0);
  const [gruposAbertos, setGruposAbertos] = React.useState<Record<string, boolean>>({});
  const [concluindoId, setConcluindoId] = React.useState<string | null>(null);
  React.useEffect(() => {
    const atualizar = () => {
      setOnlineLista(typeof navigator !== "undefined" ? navigator.onLine : true);
      setPendentesLista(carregarOutbox().length);
    };
    atualizar();
    window.addEventListener("online", atualizar);
    window.addEventListener("offline", atualizar);
    return () => {
      window.removeEventListener("online", atualizar);
      window.removeEventListener("offline", atualizar);
    };
  }, []);

  // ── Situação ──────────────────────────────────────────────────────────────
  const porStatus = React.useMemo(
    () => ({
      emRota: inicial.filter((c) => c.status === "em_rota"),
      montando: inicial.filter((c) => c.status === "montando"),
      concluidas: inicial.filter((c) => c.status === "concluida"),
      canceladas: inicial.filter((c) => c.status === "cancelada"),
    }),
    [inicial],
  );

  // As contagens da faixa vêm da PARTIÇÃO feita no servidor. Recontar aqui
  // (por status de carga + itens soltos) era exatamente o que fazia um pedido
  // aparecer em duas células — auditorias 71/72.
  const contagem = React.useMemo(
    () => ({
      todas: inicial.length,
      em_rota: situacao.cargas.naRua,
      montando: situacao.cargas.montando,
      concluidas: situacao.cargas.concluidas,
      canceladas: porStatus.canceladas.length,
    }),
    [inicial.length, situacao.cargas, porStatus.canceladas],
  );

  // ── Fila ──────────────────────────────────────────────────────────────────
  const cargasFiltradas = React.useMemo(() => {
    const termo = chaveDeBusca(buscaCarga);
    const idsDaExcecao = excecao
      ? new Set(excecoes.find((e) => e.chave === excecao)?.cargaIds ?? [])
      : null;
    return [...inicial]
      .filter((c) => (idsDaExcecao ? idsDaExcecao.has(c.id) : true))
      .filter((c) => {
        if (filtroCargas === "todas") return true;
        if (filtroCargas === "em_rota") return c.status === "em_rota";
        if (filtroCargas === "montando") return c.status === "montando";
        if (filtroCargas === "concluidas") return c.status === "concluida";
        return c.status === "cancelada";
      })
      .filter((c) => {
        const pr = progresso[c.id];
        if (filtroVeiculo && !(pr?.veiculos ?? []).includes(filtroVeiculo)) return false;
        if (filtroMotorista && !(pr?.motoristas ?? []).includes(filtroMotorista)) return false;
        if (!termo) return true;
        // Cidade entra na busca: "canoinhas" tem de achar a carga que vai
        // para lá, não só o pedido na fila de embarque. Placa e motorista da
        // distribuição entram junto com os campos legados da carga.
        const cidades = (pr?.cidades ?? []).join(" ");
        return chaveDeBusca(
          `${numeroDaCarga(c.numero)} ${c.placa ?? ""} ${c.veiculo_tipo ?? ""} ${c.motorista_nome ?? ""} ${(pr?.veiculos ?? []).join(" ")} ${(pr?.motoristas ?? []).join(" ")} ${cidades}`,
        ).includes(termo);
      })
      .sort((a, b) => {
        const porStatus =
          ORDEM_DO_STATUS[a.status as StatusDaCarga] - ORDEM_DO_STATUS[b.status as StatusDaCarga];
        return porStatus !== 0 ? porStatus : (b.created_at ?? "").localeCompare(a.created_at ?? "");
      });
  }, [inicial, filtroCargas, buscaCarga, filtroVeiculo, filtroMotorista, progresso, excecao, excecoes]);

  // P0-2 — quais cargas têm parada sem endereço/pino. A linha afetada ganha
  // uma ação ("Resolver") que abre a rota já geocodificando em lote; a família
  // sozinha só dava o número e mandava a pessoa procurar a carga.
  const idsSemLocalizacao = React.useMemo(
    () => new Set(excecoes.find((e) => e.chave === "sem_localizacao")?.cargaIds ?? []),
    [excecoes],
  );

  // Opções dos filtros: só o que aparece em alguma carga da fila, ordenado.
  const opcoesDeVeiculo = React.useMemo(
    () =>
      [...new Set(Object.values(progresso).flatMap((p) => p.veiculos ?? []))].sort((a, b) =>
        a.localeCompare(b),
      ),
    [progresso],
  );
  const opcoesDeMotorista = React.useMemo(
    () =>
      [...new Set(Object.values(progresso).flatMap((p) => p.motoristas ?? []))].sort((a, b) =>
        a.localeCompare(b),
      ),
    [progresso],
  );

  const emRotaFiltradas = cargasFiltradas.filter((c) => c.status === "em_rota");
  const montandoFiltradas = cargasFiltradas.filter((c) => c.status === "montando");
  const historicoFiltrado = cargasFiltradas.filter(
    (c) => c.status === "concluida" || c.status === "cancelada",
  );

  const buscandoCarga = chaveDeBusca(buscaCarga) !== "";
  const filtroDeCargaAtivo = filtroCargas !== "todas";
  const filtroDeAtribuicaoAtivo = filtroVeiculo !== "" || filtroMotorista !== "";
  const historicoVisivel =
    historicoAberto ||
    filtroDeCargaAtivo ||
    buscandoCarga ||
    (emRotaFiltradas.length === 0 && montandoFiltradas.length === 0);

  function alternarFiltro(chave: FiltroDeCargas) {
    setFiltroCargas((atual) => (atual === chave ? "todas" : chave));
    setGruposAbertos({});
  }

  async function concluirCarga(c: Carga) {
    const ok = await confirmar({
      title: `${numeroDaCarga(c.numero)}: todas as paradas já têm desfecho. Concluir a carga agora?`,
      confirmLabel: t("Concluir"),
      cancelLabel: t("Cancelar"),
    });
    if (!ok) return;
    setConcluindoId(c.id);
    try {
      await apiClient.post(`/api/v1/shipments/${c.id}/rota/finalizar`, {});
      nexusToast.success(t("Carga concluída."));
      router.refresh();
    } catch (e) {
      showApiError(e);
    } finally {
      setConcluindoId(null);
    }
  }

  const filtrosDeCarga: { chave: FiltroDeCargas; rotulo: string; contagem: number }[] = [
    { chave: "todas", rotulo: t("Todas"), contagem: contagem.todas },
    { chave: "em_rota", rotulo: t("Na rua"), contagem: contagem.em_rota },
    { chave: "montando", rotulo: t("Montando"), contagem: contagem.montando },
    { chave: "concluidas", rotulo: t("Concluídas"), contagem: contagem.concluidas },
  ];
  const descricaoDoErro = causaSegura
    ? `${t("Falha ao consultar os dados da tela.")} (${causaSegura})`
    : t("Falha ao consultar os dados da tela. Tente novamente.");

  /* ENTREGADOR (0292): a lista dele é a rua. Sem faixa de indicadores, sem
     filtros, sem doca — cada número que não é a carga dele é ruído no celular
     em movimento. O cartão abre a cabine (mapa), não a ficha da carga. */
  if (motorista) {
    // D1-05: falha de consulta é erro, nunca "Nada na rua agora.".
    if (erroInicial) {
      return (
        <div
          className="min-h-full space-y-4 p-4"
          style={{ background: "var(--driver-bg)", color: "var(--driver-text)" }}
          data-testid="minhas-entregas-erro"
        >
          <p
            className="text-[12px] font-semibold tracking-[0.16em] uppercase"
            style={{ color: "var(--driver-muted)" }}
          >
            {t("Expedição")}
          </p>
          <NexusErrorState
            title={t("Não foi possível carregar as entregas")}
            description={descricaoDoErro}
            onRetry={() => router.refresh()}
            retryLabel={t("Tentar novamente")}
          />
        </div>
      );
    }
    // ── O ENTREGADOR ESCOLHE A CARGA (T0 do redesenho) ────────────────────
    const disponiveis = [
      ...[...porStatus.emRota].sort((a, b) => b.numero - a.numero),
      ...[...porStatus.montando].sort((a, b) => b.numero - a.numero),
    ];
    const emRota = disponiveis.filter((c) => c.status === "em_rota").length;
    const montando = disponiveis.filter((c) => c.status === "montando").length;

    return (
      <div
        className="min-h-full pb-8"
        style={{ background: "var(--driver-bg)", color: "var(--driver-text)" }}
        data-testid="minhas-entregas"
      >
        <header
          className="px-4 pt-7 pb-4 pr-20"
          style={{ paddingTop: "max(1.5rem, env(safe-area-inset-top))" }}
        >
          <p
            className="text-[12px] font-semibold tracking-[0.16em] uppercase"
            style={{ color: "var(--driver-muted)" }}
          >
            {t("Expedição")}
          </p>
          <h1 className="mt-1 text-[30px] leading-none font-bold tracking-tight">
            {t("Minhas entregas")}
          </h1>
          <p className="mt-2 text-[15px] leading-snug" style={{ color: "var(--driver-muted)" }}>
            {disponiveis.length === 0
              ? t("Nenhuma carga liberada agora.")
              : disponiveis.length === 1
                ? `${t("Cargas liberadas")} · 1`
                : `${t("Cargas liberadas")} · ${disponiveis.length}`}
            {disponiveis.length > 0
              ? ` · ${emRota} ${emRota === 1 ? t("na rua") : t("na rua")} · ${montando} ${
                  montando === 1 ? t("pronta para sair") : t("prontas para sair")
                }`
              : ""}
          </p>
          {!onlineLista || pendentesLista > 0 ? (
            <p
              role="status"
              aria-live="polite"
              className="mt-3 inline-flex min-h-11 items-center gap-1.5 rounded-full px-3 text-[13px] font-semibold"
              style={{ background: "var(--driver-warn-bg)", color: "var(--driver-warn-fg)" }}
            >
              <Warning size={16} aria-hidden />
              {pendentesLista > 0
                ? `${t("Sem sinal")} · ${pendentesLista} ${
                    pendentesLista === 1 ? t("entrega para enviar") : t("entregas para enviar")
                  }`
                : t("Sem sinal")}
            </p>
          ) : null}
        </header>

        {disponiveis.length === 0 ? (
          <div
            className="mx-4 rounded-[24px] border border-dashed px-5 py-10 text-center"
            style={{ borderColor: "var(--driver-border-strong)", background: "var(--driver-surface)" }}
          >
            <Truck
              className="mx-auto h-10 w-10"
              style={{ color: "var(--driver-muted)" }}
              aria-hidden
            />
            <p className="mt-3 text-[18px] font-bold">{t("Nada na rua agora.")}</p>
            <p className="mt-1 text-[15px]" style={{ color: "var(--driver-muted)" }}>
              {t("Quando o escritório liberar uma carga, ela aparece aqui.")}
            </p>
            <button
              type="button"
              className="mt-4 inline-flex h-12 min-h-12 items-center justify-center gap-2 rounded-[14px] border px-4 text-[15px] font-semibold"
              style={{
                borderColor: "var(--driver-border-strong)",
                color: "var(--driver-text)",
                background: "var(--driver-surface)",
              }}
              onClick={() => router.refresh()}
            >
              <ArrowsClockwise size={18} aria-hidden /> {t("Atualizar")}
            </button>
          </div>
        ) : (
          <div className="space-y-3 px-4">
            {disponiveis.map((c) => {
              const pr = progresso[c.id] ?? {
                total: 0,
                entregues: 0,
                devolvidos: 0,
                cidades: [],
                semCidade: 0,
                veiculos: [],
                motoristas: [],
              };
              const feitas = pr.entregues + pr.devolvidos;
              const pct = pr.total > 0 ? Math.round((feitas / pr.total) * 100) : 0;
              const naRua = c.status === "em_rota";
              const faltam = Math.max(0, pr.total - feitas);
              return (
                <article
                  key={c.id}
                  className="rounded-[20px] border p-4"
                  style={{
                    background: "var(--driver-surface)",
                    borderColor: naRua ? "var(--driver-ok-text)" : "var(--driver-border)",
                  }}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p
                        className="text-[12px] font-semibold tracking-[0.14em] uppercase"
                        style={{ color: "var(--driver-muted)" }}
                      >
                        {t("Carga")}
                      </p>
                      <p className="text-[34px] leading-none font-bold tracking-tight tabular-nums">
                        {String(c.numero).padStart(3, "0")}
                      </p>
                    </div>
                    <span
                      className="mt-0.5 inline-flex min-h-7 shrink-0 items-center rounded-full px-2.5 text-[13px] font-semibold"
                      style={
                        naRua
                          ? { background: "var(--driver-ok-bg)", color: "var(--driver-ok-text)" }
                          : { background: "var(--driver-accent-soft)", color: "var(--driver-accent-ink)" }
                      }
                    >
                      {naRua ? t("Na rua") : t("Pronta para sair")}
                    </span>
                  </div>

                  <p className="mt-2 text-[15px] font-medium break-words">
                    {[c.placa, c.veiculo_tipo, c.motorista_nome].filter(Boolean).join(" · ") ||
                      t("Sem veículo ou motorista definido")}
                  </p>
                  {pr.cidades.length > 0 ? (
                    <p
                      className="mt-0.5 flex items-start gap-1 text-[14px] leading-snug"
                      style={{ color: "var(--driver-muted)" }}
                    >
                      <MapPin size={15} aria-hidden className="mt-0.5 shrink-0" />
                      <span className="min-w-0 break-words">
                        {pr.cidades.join(" · ")} · {pr.total}{" "}
                        {pr.total === 1 ? t("parada") : t("paradas")}
                      </span>
                    </p>
                  ) : (
                    <p className="mt-0.5 text-[14px]" style={{ color: "var(--driver-muted)" }}>
                      {pr.total} {pr.total === 1 ? t("parada") : t("paradas")}
                    </p>
                  )}

                  <div className="mt-3 flex items-center gap-2.5">
                    <div
                      className="h-1.5 flex-1 overflow-hidden rounded-full"
                      style={{ background: "var(--driver-border)" }}
                    >
                      <div
                        className="h-full rounded-full transition-[width]"
                        style={{
                          width: `${pct}%`,
                          background: naRua ? "var(--driver-primary)" : "var(--driver-accent)",
                        }}
                      />
                    </div>
                    <span
                      className="shrink-0 text-[13px] font-semibold tabular-nums"
                      style={{ color: "var(--driver-muted)" }}
                    >
                      {feitas}/{pr.total}
                    </span>
                  </div>

                  <p className="mt-2 text-[14px]" style={{ color: "var(--driver-muted)" }}>
                    {faltam === 0
                      ? t("Todas as paradas com desfecho")
                      : faltam === 1
                        ? t("1 parada pela frente")
                        : `${faltam} ${t("paradas pela frente")}`}
                  </p>

                  <Link
                    href={`/app/expedicao/${c.id}/motorista`}
                    data-testid={`carga-linha-${c.numero}`}
                    className={cn(
                      "mt-3 flex w-full items-center justify-center gap-2 rounded-[16px] text-[16px] font-semibold",
                      naRua ? "h-[52px]" : "h-12",
                    )}
                    style={
                      naRua
                        ? { background: "var(--driver-accent)", color: "var(--driver-accent-fg)" }
                        : {
                            border: "1.5px solid var(--driver-accent-ink)",
                            color: "var(--driver-accent-ink)",
                            background: "var(--driver-surface)",
                          }
                    }
                  >
                    {naRua ? t("Continuar rota") : t("Ver carga e iniciar rota")}
                    <ArrowRight size={18} aria-hidden />
                  </Link>
                </article>
              );
            })}
          </div>
        )}
      </div>
    );
  }

  return (
    <div className={cn("min-h-full space-y-5 p-4 sm:p-6", ALVOS_DE_TOQUE)}>
      <NexusPageHeader
        title={textos.titulo}
        subtitle={textos.subtitulo}
        actions={
          motorista ? undefined : (
            <div className="flex flex-wrap items-center gap-2">
              {/* Frota mora no registro, mas a porta do dia a dia é AQUI: é
                  montando a rota que se descobre que falta veículo com
                  capacidade declarada. */}
              <Button asChild variant="outline">
                <Link href="/app/frota">
                  <Truck size={16} aria-hidden />
                  {textos.frota}
                </Link>
              </Button>
              {novoConsoleHref ? (
                // Mesma aba, como o item de menu; a URL vem do servidor,
                // nunca hardcoded. Sem a condição completa o botão não é
                // renderizado.
                <Button asChild variant="outline">
                  <a href={novoConsoleHref} data-testid="expedicao-novo-console">
                    <ArrowRight size={16} aria-hidden />
                    {textos.novoConsole}
                  </a>
                </Button>
              ) : null}
              {podeCriar ? (
                <Button asChild>
                  <Link href="/app/expedicao/nova">
                    <Package size={16} aria-hidden />
                    {textos.nova}
                  </Link>
                </Button>
              ) : null}
            </div>
          )
        }
      />

      {!online && (
        <div
          role="alert"
          data-testid="expedicao-offline"
          className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border border-warning/40 bg-warning-bg px-3.5 py-2.5"
        >
          <Warning size={16} className="shrink-0 text-warning-fg" aria-hidden />
          <p className="min-w-0 flex-1 text-sm text-warning-fg">
            {t(
              "Sem conexão. A lista pode estar desatualizada; as cargas voltam quando a rede voltar.",
            )}
          </p>
          <Button size="sm" variant="outline" onClick={() => router.refresh()}>
            {t("Tentar novamente")}
          </Button>
        </div>
      )}

      {erroInicial ? (
        <NexusErrorState
          title={t("Não foi possível carregar a expedição")}
          description={descricaoDoErro}
          onRetry={() => router.refresh()}
          retryLabel={t("Tentar novamente")}
        />
      ) : (
        <>
      {/* ── Avisos esperando o número de expedição (migration 0299) ─────────
          O aviso "saiu para entrega" NUNCA sai pelo comercial. Se o número de
          expedição está fora do ar, o fato fica na fila e o cron entrega
          quando ele voltar — mas quem despacha precisa SABER que o cliente
          ainda não foi avisado, senão a tela mente por omissão. */}
      {avisosNaFila > 0 && (
        <div
          role="status"
          data-testid="avisos-de-expedicao-na-fila"
          className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-warning/40 bg-warning-bg px-3.5 py-2.5 text-sm text-warning-fg"
        >
          <span>
            {avisosNaFila === 1
              ? t("1 aviso de saída esperando o número de expedição voltar.")
              : `${avisosNaFila} ${t("avisos de saída esperando o número de expedição voltar.")}`}
          </span>
          <Link
            href="/app/connections"
            className="font-medium text-accent-ink underline-offset-4 hover:underline"
          >
            {t("Ver conexões")}
          </Link>
        </div>
      )}

      {/* ── EXCEÇÕES: o que exige ação AGORA (medido no servidor). ───────── */}
      <section aria-label={t("Exceções do despacho")} className="space-y-2">
        <h2 className="text-sm font-medium text-text">{t("Exige ação agora")}</h2>
        {excecoes.every((e) => e.quantidade === 0) ? (
          <div role="status" className="rounded-xl border border-success/40 bg-success-bg px-3.5 py-2.5 text-sm text-success-fg">
            <CheckCircle size={16} aria-hidden className="mr-1.5 inline" />
            {t("Nada exige ação agora — boa notícia.")}
          </div>
        ) : (
          <ul className="grid gap-2 sm:grid-cols-2 2xl:grid-cols-4">
            {excecoes
              .filter((e) => e.quantidade > 0)
              .map((e) => {
                const ativa = excecao === e.chave;
                return (
                  <li key={e.chave}>
                    <Link
                      href={ativa ? "/app/expedicao" : `/app/expedicao?excecao=${e.chave}`}
                      aria-current={ativa ? "page" : undefined}
                      className={cn(
                        "flex min-h-11 items-center justify-between gap-2 rounded-xl border px-3 py-2.5 text-sm transition-colors",
                        ativa
                          ? "border-accent bg-accent-soft"
                          : e.urgente
                            ? "border-warning/40 bg-warning-bg text-warning-fg hover:bg-warning-bg/80"
                            : "border-border bg-surface text-text hover:bg-muted/50",
                      )}
                    >
                      <span className="min-w-0 font-medium">{t(e.rotulo)}</span>
                      <span className="shrink-0 font-semibold tabular-nums">{e.quantidade}</span>
                    </Link>
                  </li>
                );
              })}
          </ul>
        )}
        {excecao && (
          <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground" role="status">
            <span>
              {t("Lista filtrada por exceção:")} {t(excecoes.find((e) => e.chave === excecao)?.rotulo ?? "")}
            </span>
            <Link href="/app/expedicao" className="font-medium text-accent-ink underline underline-offset-4">
              {t("Limpar filtro")}
            </Link>
          </div>
        )}
      </section>

      {/* ── A situação da operação ──────────────────────────────────────────
          Uma PARTIÇÃO: cada pedido está em uma célula só. As três células de
          carga também filtram a fila; "aguardando embarque" é só leitura —
          criar carga é o botão do cabeçalho (uma ação, um lugar). */}
      <div
        className="grid grid-cols-2 overflow-hidden rounded-2xl border border-border bg-surface shadow-xs 2xl:grid-cols-4"
        aria-label={t("Situação da expedição")}
      >
        <button
          type="button"
          onClick={() => alternarFiltro("em_rota")}
          aria-pressed={filtroCargas === "em_rota"}
          className={cn(
            "group relative flex flex-col items-start gap-0.5 border-r border-b border-border px-3.5 py-3 text-left transition-colors sm:border-b-0",
            filtroCargas === "em_rota" ? "bg-info-bg" : "hover:bg-muted/50",
          )}
        >
          <span className="text-[12px] font-semibold tracking-[0.12em] text-muted-foreground uppercase">
            {t("Na rua")}
          </span>
          <span className="flex min-w-0 items-baseline gap-2">
            <span className="shrink-0 text-2xl font-semibold text-text tabular-nums">
              {contagem.em_rota}
            </span>
            <span className="truncate text-[12px] text-muted-foreground">
              {situacao.pedidos.naRua}{" "}
              {situacao.pedidos.naRua === 1 ? t("pedido na rua") : t("pedidos na rua")}
            </span>
          </span>
          <span
            aria-hidden
            className={cn(
              "absolute inset-x-0 bottom-0 h-0.5 bg-info transition-opacity",
              filtroCargas === "em_rota" ? "opacity-100" : "opacity-0 group-hover:opacity-40",
            )}
          />
        </button>

        <button
          type="button"
          onClick={() => alternarFiltro("montando")}
          aria-pressed={filtroCargas === "montando"}
          className={cn(
            "group relative flex flex-col items-start gap-0.5 border-b border-border px-3.5 py-3 text-left transition-colors sm:border-r sm:border-b-0",
            filtroCargas === "montando" ? "bg-warning-bg" : "hover:bg-muted/50",
          )}
        >
          <span className="text-[12px] font-semibold tracking-[0.12em] text-muted-foreground uppercase">
            {t("Montando")}
          </span>
          <span className="flex min-w-0 items-baseline gap-2">
            <span className="shrink-0 text-2xl font-semibold text-text tabular-nums">
              {contagem.montando}
            </span>
            <span className="truncate text-[12px] text-muted-foreground">
              {situacao.pedidos.montando}{" "}
              {situacao.pedidos.montando === 1 ? t("pedido na doca") : t("pedidos na doca")}
            </span>
          </span>
          <span
            aria-hidden
            className={cn(
              "absolute inset-x-0 bottom-0 h-0.5 bg-warning transition-opacity",
              filtroCargas === "montando" ? "opacity-100" : "opacity-0 group-hover:opacity-40",
            )}
          />
        </button>

        {/* Célula de leitura, não link: "Nova carga" no cabeçalho já leva a
            /nova. Dois caminhos para o mesmo destino com nomes diferentes
            faziam o operador adivinhar qual era a ação real (auditoria 72). */}
        <div className="relative flex flex-col items-start gap-0.5 border-r border-border px-3.5 py-3 text-left">
          <span className="text-[12px] font-semibold tracking-[0.12em] text-muted-foreground uppercase">
            {textos.embarcaveis}
          </span>
          <span className="flex min-w-0 items-baseline gap-2">
            <span className="shrink-0 text-2xl font-semibold text-text tabular-nums">
              {situacao.pedidos.aguardando}
            </span>
            <span className="truncate text-[12px] text-muted-foreground">
              {comoMoeda(situacao.valorAguardandoCents, "BRL")}
            </span>
          </span>
          <span aria-hidden className="absolute inset-x-0 bottom-0 h-0.5 bg-accent opacity-40" />
        </div>

        <button
          type="button"
          onClick={() => alternarFiltro("concluidas")}
          aria-pressed={filtroCargas === "concluidas"}
          className={cn(
            "group relative flex flex-col items-start gap-0.5 px-3.5 py-3 text-left transition-colors",
            filtroCargas === "concluidas" ? "bg-success-bg" : "hover:bg-muted/50",
          )}
        >
          <span className="text-[12px] font-semibold tracking-[0.12em] text-muted-foreground uppercase">
            {t("Concluídas")}
          </span>
          <span className="flex min-w-0 items-baseline gap-2">
            <span className="shrink-0 text-2xl font-semibold text-text tabular-nums">
              {contagem.concluidas}
            </span>
            <span className="truncate text-[12px] text-muted-foreground">
              {situacao.pedidos.concluidas}{" "}
              {situacao.pedidos.concluidas === 1 ? t("pedido concluído") : t("pedidos concluídos")}
            </span>
          </span>
          <span
            aria-hidden
            className={cn(
              "absolute inset-x-0 bottom-0 h-0.5 bg-success transition-opacity",
              filtroCargas === "concluidas" ? "opacity-100" : "opacity-0 group-hover:opacity-40",
            )}
          />
        </button>
      </div>

      {/* ── A fila ──────────────────────────────────────────────────────── */}
      <section className="min-w-0 space-y-3" aria-labelledby="titulo-cargas">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div className="min-w-0">
            <h2 id="titulo-cargas" className="text-base font-medium text-text">
              {textos.cargas}
            </h2>
            <p className="text-xs text-muted-foreground">
              {contagem.todas === 0
                ? t("A primeira carga nasce ao lado.")
                : `${contagem.todas} ${
                    contagem.todas === 1 ? t("carga no total") : t("cargas no total")
                  } · ${t("o que precisa de você vem primeiro")}`}
            </p>
          </div>

          <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
            {(opcoesDeVeiculo.length > 0 || opcoesDeMotorista.length > 0) && (
              <>
                <select
                  aria-label={t("Filtrar por veículo")}
                  value={filtroVeiculo}
                  onChange={(e) => setFiltroVeiculo(e.target.value)}
                  className="h-9 min-w-0 rounded-lg border border-border bg-surface px-2 text-xs text-text"
                >
                  <option value="">{t("Todos os veículos")}</option>
                  {opcoesDeVeiculo.map((placa) => (
                    <option key={placa} value={placa}>
                      {placa}
                    </option>
                  ))}
                </select>
                <select
                  aria-label={t("Filtrar por motorista")}
                  value={filtroMotorista}
                  onChange={(e) => setFiltroMotorista(e.target.value)}
                  className="h-9 min-w-0 rounded-lg border border-border bg-surface px-2 text-xs text-text"
                >
                  <option value="">{t("Todos os motoristas")}</option>
                  {opcoesDeMotorista.map((nome) => (
                    <option key={nome} value={nome}>
                      {nome}
                    </option>
                  ))}
                </select>
              </>
            )}
            <div className="relative w-full sm:w-60">
              <MagnifyingGlass
                size={15}
                className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-text-subtle"
              />
              <Input
                value={buscaCarga}
                onChange={(e) => setBuscaCarga(e.target.value)}
                placeholder={t("Número, placa ou motorista")}
                aria-label={t("Buscar carga")}
                className="h-9 w-full bg-surface pl-9"
              />
            </div>
          </div>
        </div>

        {(filtroDeCargaAtivo || buscandoCarga || filtroDeAtribuicaoAtivo) && (
          <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            {filtroDeCargaAtivo && (
              <Badge variant="neutral">
                {filtrosDeCarga.find((f) => f.chave === filtroCargas)?.rotulo}
              </Badge>
            )}
            {filtroVeiculo && <Badge variant="neutral">{filtroVeiculo}</Badge>}
            {filtroMotorista && <Badge variant="neutral">{filtroMotorista}</Badge>}
            {buscandoCarga && <Badge variant="neutral">“{buscaCarga}”</Badge>}
            <button
              type="button"
              onClick={() => {
                setFiltroCargas("todas");
                setBuscaCarga("");
                setFiltroVeiculo("");
                setFiltroMotorista("");
              }}
              className="underline underline-offset-4 hover:text-text"
            >
              {t("Limpar filtros")}
            </button>
          </div>
        )}

        {inicial.length === 0 ? (
          online ? (
            <NexusEmptyState
              icon={Truck}
              headline={textos.vazias}
              subcopy={t("Escolha os pedidos em Nova carga e informe o veículo.")}
            />
          ) : (
            <Card
              data-testid="expedicao-offline-sem-dados"
              role="status"
              className="p-4 text-sm text-muted-foreground"
            >
              {t("Sem conexão. Não foi possível confirmar se há cargas agora.")}
            </Card>
          )
        ) : cargasFiltradas.length === 0 ? (
          <Card className="flex flex-wrap items-center justify-between gap-3 p-4 text-sm">
            <p className="text-muted-foreground">
              {buscandoCarga
                ? t("Nenhuma carga encontrada com esse termo.")
                : t("Nenhuma carga neste filtro.")}
            </p>
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                setFiltroCargas("todas");
                setBuscaCarga("");
                setFiltroVeiculo("");
                setFiltroMotorista("");
              }}
            >
              {t("Limpar filtros")}
            </Button>
          </Card>
        ) : (
          <div className="space-y-4">
            <GrupoDaFila
              titulo={t("Na rua")}
              ponto="bg-info"
              cargas={emRotaFiltradas}
              progresso={progresso}
              idsSemLocalizacao={idsSemLocalizacao}
              aberto={gruposAbertos.em_rota ?? false}
              aoAbrir={() => setGruposAbertos((g) => ({ ...g, em_rota: !g.em_rota }))}
              concluindoId={concluindoId}
              aoConcluir={concluirCarga}
              motorista={motorista}
              textos={textos}
            />
            <GrupoDaFila
              titulo={t("Na doca")}
              ponto="bg-warning"
              cargas={montandoFiltradas}
              progresso={progresso}
              idsSemLocalizacao={idsSemLocalizacao}
              aberto={gruposAbertos.montando ?? false}
              aoAbrir={() => setGruposAbertos((g) => ({ ...g, montando: !g.montando }))}
              concluindoId={concluindoId}
              aoConcluir={concluirCarga}
              motorista={motorista}
              textos={textos}
            />

            {!filtroDeCargaAtivo &&
              !buscandoCarga &&
              emRotaFiltradas.length === 0 &&
              montandoFiltradas.length === 0 && (
                <div className="flex flex-wrap items-center gap-3 rounded-xl border border-dashed border-border bg-surface px-4 py-3">
                  <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-success-bg text-success-fg">
                    <CheckCircle size={17} aria-hidden />
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium text-text">{t("Nada na rua nem na doca.")}</p>
                    <p className="text-xs text-muted-foreground">
                      {t("A próxima carga nasce em Nova carga.")}
                    </p>
                  </div>
                  {podeCriar && (
                    <Button asChild size="sm" variant="outline">
                      <Link href="/app/expedicao/nova">{textos.nova}</Link>
                    </Button>
                  )}
                </div>
              )}

            {historicoFiltrado.length > 0 && (
              <section aria-labelledby="titulo-historico">
                <button
                  type="button"
                  onClick={() => setHistoricoAberto((v) => !v)}
                  aria-expanded={historicoVisivel}
                  className="flex w-full items-center gap-2 rounded-lg py-1 text-left text-xs font-medium text-muted-foreground hover:text-text"
                >
                  <CaretDown
                    size={14}
                    aria-hidden
                    className={cn("transition-transform", !historicoVisivel && "-rotate-90")}
                  />
                  {t("Histórico")} ({historicoFiltrado.length})
                  <span className="font-normal text-text-subtle">
                    {t("concluídas e canceladas")}
                  </span>
                </button>
                {historicoVisivel && (
                  <ul className="mt-1 overflow-hidden rounded-xl border border-border bg-surface">
                    {historicoFiltrado.map((c) => (
                      <LinhaDaCarga
                        key={c.id}
                        carga={c}
                        progresso={
                          progresso[c.id] ?? {
                            total: 0,
                            entregues: 0,
                            devolvidos: 0,
                            cidades: [],
                            semCidade: 0,
                            veiculos: [],
                            motoristas: [],
                          }
                        }
                        concluindo={concluindoId === c.id}
                        aoConcluir={concluirCarga}
                        motorista={motorista}
                        textos={textos}
                      />
                    ))}
                  </ul>
                )}
              </section>
            )}

            {emRotaFiltradas.length === 0 &&
              montandoFiltradas.length === 0 &&
              historicoFiltrado.length === 0 && (
                <Card className="p-4 text-sm text-muted-foreground">
                  {t("Nenhuma carga encontrada com esse termo.")}
                </Card>
              )}
          </div>
        )}
      </section>
        </>
      )}
    </div>
  );
}

/** Um grupo da fila. Lista vazia some — o cabeçalho não é um espaço reservado. */
function GrupoDaFila({
  titulo,
  ponto,
  cargas,
  progresso,
  idsSemLocalizacao,
  aberto,
  aoAbrir,
  concluindoId,
  aoConcluir,
  motorista,
  textos,
}: {
  titulo: string;
  ponto: string;
  cargas: Carga[];
  progresso: Record<string, ProgressoDaCarga>;
  idsSemLocalizacao: Set<string>;
  aberto: boolean;
  aoAbrir: () => void;
  concluindoId: string | null;
  aoConcluir: (c: Carga) => void;
  motorista: boolean;
  textos: Textos;
}) {
  const t = useT();
  if (cargas.length === 0) return null;
  const visiveis = aberto ? cargas : cargas.slice(0, 5);

  return (
    <section className="space-y-1.5" aria-label={titulo}>
      <div className="flex items-center gap-2 px-1">
        <span aria-hidden className={cn("h-1.5 w-1.5 rounded-full", ponto)} />
        <h3 className="text-[12px] font-semibold tracking-[0.1em] text-muted-foreground uppercase">
          {titulo}
        </h3>
        <span className="rounded-full bg-muted px-1.5 py-0.5 text-[12px] font-medium text-muted-foreground tabular-nums">
          {cargas.length}
        </span>
      </div>
      <ul className="overflow-hidden rounded-xl border border-border bg-surface">
        {visiveis.map((c) => (
          <LinhaDaCarga
            key={c.id}
            carga={c}
            progresso={
              progresso[c.id] ?? {
                total: 0,
                entregues: 0,
                devolvidos: 0,
                cidades: [],
                semCidade: 0,
                veiculos: [],
                motoristas: [],
              }
            }
            concluindo={concluindoId === c.id}
            aoConcluir={aoConcluir}
            motorista={motorista}
            resolverLocalizacao={idsSemLocalizacao.has(c.id)}
            textos={textos}
          />
        ))}
      </ul>
      {cargas.length > 5 && (
        <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={aoAbrir}>
          {aberto ? t("Mostrar menos") : `${t("Ver todas")} (${cargas.length})`}
        </Button>
      )}
    </section>
  );
}

/**
 * UMA CARGA NA FILA — o "ticket" de despacho.
 *
 * A linha inteira é o link (alvo grande no celular), mas o que exige ação
 * (concluir uma carga cujas paradas já têm desfecho) é um botão de verdade,
 * acima do link. Exceção na linha, não escondida na ficha.
 */
function LinhaDaCarga({
  carga,
  progresso,
  concluindo,
  aoConcluir,
  motorista,
  resolverLocalizacao = false,
  textos,
}: {
  carga: Carga;
  progresso: ProgressoDaCarga;
  concluindo: boolean;
  aoConcluir: (c: Carga) => void;
  motorista: boolean;
  /** A carga está na família "sem localização": oferece a ação, não só o número. */
  resolverLocalizacao?: boolean;
  textos: Textos;
}) {
  const t = useT();
  const finalizadas = progresso.entregues + progresso.devolvidos;
  const paradasEmAberto = Math.max(0, progresso.total - finalizadas);
  const prontaParaConcluir =
    carga.status === "em_rota" && progresso.total > 0 && paradasEmAberto === 0;
  const semPedidos = progresso.total === 0;
  const diasParada = diasDeMontagemParada(carga);
  // Depois da distribuição, a carga pode sair em MAIS DE UM veículo: mostrar
  // só `shipments.placa` (o veículo legado) esconderia a segunda perna da rota.
  const veiculoETripulacao =
    progresso.veiculos.length > 0
      ? [...progresso.veiculos, ...progresso.motoristas].join(" · ")
      : [carga.placa, carga.veiculo_tipo, carga.motorista_nome].filter(Boolean).join(" · ");
  const criada = chaveDoDia(new Date(carga.created_at));

  return (
    <li
      className="group relative flex items-center gap-3 border-b border-border px-3 py-3 transition-colors last:border-b-0 hover:bg-muted/30"
      data-testid={`carga-linha-${carga.numero}`}
    >
      <Link
        href={`/app/expedicao/${carga.id}${motorista ? "/motorista" : ""}`}
        className="absolute inset-0 z-0"
        aria-label={`${t("Abrir")} ${numeroDaCarga(carga.numero)}`}
      />

      <div className="w-11 shrink-0">
        <p className="text-[12px] font-semibold tracking-[0.14em] text-text-subtle uppercase">
          {t("Carga")}
        </p>
        <p className="text-xl leading-none font-semibold tracking-tight text-text tabular-nums">
          {String(carga.numero).padStart(3, "0")}
        </p>
      </div>

      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
          <p className="min-w-0 truncate text-sm font-medium text-text">
            {veiculoETripulacao || t("Sem veículo ou motorista definido")}
          </p>
        </div>

        {progresso.cidades.length > 0 && (
          <p
            className="mt-0.5 flex min-w-0 items-center gap-1 text-xs text-muted-foreground"
            title={progresso.cidades.join(" · ")}
          >
            <MapPin size={11} aria-hidden className="shrink-0" />
            <span className="truncate">{progresso.cidades.join(" · ")}</span>
            {progresso.semCidade > 0 && (
              <span className="shrink-0 text-text-subtle">
                · {progresso.semCidade} {t("sem cidade")}
              </span>
            )}
          </p>
        )}

        {((progresso.semCoordenada ?? 0) > 0 || diasParada !== null) && (
          <p className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[12px] font-medium text-warning-fg">
            {(progresso.semCoordenada ?? 0) > 0 && (
              <span className="tabular-nums">
                {progresso.semCoordenada} {t("sem coordenada")}
              </span>
            )}
            {diasParada !== null && (
              <span className="tabular-nums">
                {diasParada === 1
                  ? t("Montagem parada há 1 dia")
                  : t(`Montagem parada há ${diasParada} dias`)}
              </span>
            )}
          </p>
        )}

        {resolverLocalizacao && (
          <Link
            href={`/app/expedicao/${carga.id}/rota?geocodificar=1`}
            className="relative z-10 mt-0.5 inline-flex min-h-11 items-center gap-1 rounded-md px-1 text-xs font-medium text-accent-ink underline-offset-4 hover:underline"
          >
            <MapPin size={12} aria-hidden />
            {t("Resolver")}
          </Link>
        )}

        <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[12px] text-muted-foreground">
          <span className="flex items-center gap-1.5 font-medium text-text">
            <span
              aria-hidden
              className={cn("h-1.5 w-1.5 rounded-full", PONTO_DA_CARGA[carga.status])}
            />
            {ROTULO_DA_CARGA[carga.status] ?? carga.status}
          </span>
          {progresso.total > 0 ? (
            <>
              <span className="text-border-strong" aria-hidden>
                ·
              </span>
              <BarraDeParadas progresso={progresso} />
              <span className="tabular-nums">
                <span className="font-medium text-text">{finalizadas}</span>/{progresso.total}{" "}
                {t("paradas")}
              </span>
              {progresso.devolvidos > 0 && (
                <span className="inline-flex items-center gap-1 font-medium text-error-fg">
                  <Warning size={11} aria-hidden />
                  {progresso.devolvidos}{" "}
                  {progresso.devolvidos === 1 ? t("devolução") : t("devoluções")}
                </span>
              )}
            </>
          ) : (
            <span className="text-warning-fg">{t("Sem pedidos")}</span>
          )}
          <span className="hidden text-text-subtle sm:inline">·</span>
          <span className="hidden text-text-subtle tabular-nums sm:inline">
            {diaCompleto(criada)}
          </span>
        </div>
      </div>

      <div className="flex shrink-0 items-center gap-1.5">
        {prontaParaConcluir && (
          <Button
            size="sm"
            variant="outline"
            className="relative z-10 h-8 gap-1.5 border-success/40 text-success-fg hover:border-success hover:text-success-fg"
            disabled={concluindo}
            onClick={() => aoConcluir(carga)}
          >
            <CheckCircle size={14} aria-hidden />
            {concluindo ? t("Concluindo…") : t("Concluir")}
          </Button>
        )}
        <Link
          href={`/api/v1/shipments/${carga.id}/romaneio`}
          target="_blank"
          rel="noopener noreferrer"
          className="relative z-10 hidden rounded-md p-1.5 text-text-subtle transition-colors hover:bg-muted hover:text-text sm:inline-flex"
          aria-label={`${textos.verRomaneio} — ${numeroDaCarga(carga.numero)}`}
          title={textos.verRomaneio}
        >
          <FileText size={16} aria-hidden />
        </Link>
        <ArrowRight
          aria-hidden
          className="h-4 w-4 text-text-subtle transition-transform group-hover:translate-x-0.5 group-hover:text-text"
        />
      </div>

      {prontaParaConcluir && (
        <span
          aria-hidden
          className="pointer-events-none absolute inset-y-0 left-0 w-0.5 bg-success"
        />
      )}
      {semPedidos && carga.status === "montando" && (
        <span
          aria-hidden
          className="pointer-events-none absolute inset-y-0 left-0 w-0.5 bg-warning"
        />
      )}
    </li>
  );
}
