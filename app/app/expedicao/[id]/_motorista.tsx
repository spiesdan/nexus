"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { createPortal } from "react-dom";

import { showApiError } from "@/components/feedback/ApiErrorToast";
import { useT } from "@/hooks/i18n/useT";
import { useTagDeIdioma } from "@/hooks/i18n/useLocaleDeData";
import { apiClient } from "@/lib/api/client";
import { ApiError } from "@/lib/api/types";
import {
  descarregarOutbox,
  enfileirarDesfecho,
  lerRotaLocalComHorario,
  pendentesDaCarga,
  registrarUltimaSincronizacao,
  salvarRotaLocal,
  type DesfechoPendente,
} from "@/lib/entregas/outbox";
import { podeRegistrarDesfecho } from "@/lib/entregas/desfecho-com-endereco";
import { linksDeNavegacao } from "@/lib/entregas/navegacao-externa";
import { numeroDoPedido } from "@/lib/format/moeda";
import { pinoEhDaPorta, situacaoDoNumero } from "@/lib/rotas/entradas";
import { formatarDistancia, formatarDuracao, haversineM, ordemCompleta } from "@/lib/rotas/roteamento";
import {
  MOTIVOS_DEVOLUCAO,
  numeroDaCarga,
  ROTULO_MOTIVO_DEVOLUCAO,
  type Carga,
  type MotivoDevolucao,
} from "@/lib/schemas/expedicao";
import {
  ArrowsClockwise,
  ArrowsOutSimple,
  CaretDown,
  CaretLeft,
  CaretRight,
  Check,
  CheckCircle,
  Clock,
  Crosshair,
  DotsThree,
  List,
  MapPin,
  NavigationArrow,
  Phone,
  Question,
  ShieldCheck,
  SignOut,
  Truck,
  Warning,
  X,
} from "@/lib/ui/icons";
import { cn } from "@/lib/utils";

import { MapaRota, type PontoParadaMapa } from "./_mapa-rota";
import {
  ALVO_48,
  BOTAO_PRIMARIO,
  BOTAO_SECUNDARIO,
  BottomSheet,
  SnackbarMotorista,
  Spinner,
} from "./_motorista-ui";
import type { ParadaRotaApi, PropostaRota, RotaCarregada } from "./_roteirizador";

type TipoErroCarga = "offline" | "sessao" | "acesso" | "nao_encontrada" | "servidor" | "rede";

const STATUS_PENDENTES = new Set(["na_carga", "em_rota", "em_atendimento"]);

function estaPendente(status: string): boolean {
  return STATUS_PENDENTES.has(status);
}

function horaDe(iso: string | null | undefined, tagIdioma: string): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return d.toLocaleTimeString(tagIdioma, { hour: "2-digit", minute: "2-digit" });
}

function horaAgora(tagIdioma: string): string {
  return new Date().toLocaleTimeString(tagIdioma, { hour: "2-digit", minute: "2-digit" });
}

function posicaoAtual(timeoutMs = 3000): Promise<GeolocationPosition> {
  return new Promise((ok, falha) => {
    if (typeof navigator === "undefined" || !("geolocation" in navigator)) {
      falha(new Error("sem gps"));
      return;
    }
    navigator.geolocation.getCurrentPosition(ok, falha, {
      enableHighAccuracy: true,
      timeout: timeoutMs,
      maximumAge: 15000,
    });
  });
}

function cidadeDoEndereco(endereco: string | null | undefined): string | null {
  if (!endereco) return null;
  const partes = endereco.split(",").map((s) => s.trim()).filter(Boolean);
  // Cidade/UF é o último trecho que tem o sufixo "/UF" — nunca o CEP solto
  // no fim da linha ("..., Prudentópolis/PR, 84400000").
  const comUf = [...partes].reverse().find((p) => /\/[A-Za-z]{2}$/.test(p) && !/^\d/.test(p));
  if (comUf) return comUf;
  const ultima = partes[partes.length - 1];
  if (!ultima || /^\d[\d-]*$/.test(ultima)) return partes[partes.length - 2] ?? null;
  return ultima;
}

function cidadesDaCarga(paradas: ParadaRotaApi[]): string {
  const vistas: string[] = [];
  for (const p of paradas) {
    const c = cidadeDoEndereco(p.endereco);
    if (c && !vistas.includes(c)) vistas.push(c);
  }
  if (vistas.length === 0) return "";
  if (vistas.length === 1) return vistas[0]!;
  return `${vistas[0]} → ${vistas[vistas.length - 1]}`;
}

function statusHumano(
  status: string,
  t: (s: string) => string,
  motivo?: MotivoDevolucao | null,
): string {
  switch (status) {
    case "na_carga":
      return t("Na carga");
    case "em_rota":
      return t("Na rota");
    case "em_atendimento":
      return t("No local");
    case "entregue":
      return t("Entregue");
    case "devolvido":
      return motivo ? `${t("Não entregue")} · ${t(ROTULO_MOTIVO_DEVOLUCAO[motivo])}` : t("Não entregue");
    default:
      return status;
  }
}

function aplicarStatusLocal(
  base: RotaCarregada,
  mudancas: Array<{ orderId: string; status: string }>,
): RotaCarregada {
  const mapa = new Map(mudancas.map((m) => [m.orderId, m.status]));
  return {
    ...base,
    paradas: base.paradas.map((p) => ({
      ...p,
      pedidos: p.pedidos.map((x) =>
        mapa.has(x.order_id) ? { ...x, status: mapa.get(x.order_id)! } : x,
      ),
    })),
  };
}

/**
 * MODO MOTORISTA — a cabine do entregador (REDESIGN-MOTORISTA, F1-F6).
 *
 * T0 (Minhas entregas) vive em `app/app/expedicao/_client.tsx`; aqui ficam
 * T1 (cabine/mapa + próxima parada), T2 (montando), T3 (foco da parada),
 * T4 (não entregue), T5 (roteiro), T6 (carregando/erro/vazio/concluída) e
 * os sheets de sync, rastreio, troca de carga, reordenação e ajuda.
 *
 * Contratos preservados: iniciar/finalizar rota, cheguei (em_atendimento),
 * PATCH por pedido (entregue/devolvido com motivo), É aqui (confirmar
 * entrada), corrigir endereço (PATCH commercial-orders), OSRM //api/v1/rotas
 * e fallback de app externo, rastreio via watchPosition, fila offline no
 * outbox, rota nova (rota_confirmar), 401/403/404.
 */
export function ModoMotorista({
  cargaId,
  podeOperar,
  imersivo = false,
  aoMudar,
}: {
  cargaId: string;
  podeOperar: boolean;
  imersivo?: boolean;
  aoMudar: () => void;
}) {
  const t = useT();
  const tagDoIdioma = useTagDeIdioma();
  const router = useRouter();
  const aoMudarRef = React.useRef(aoMudar);
  React.useEffect(() => {
    aoMudarRef.current = aoMudar;
  });

  const [rota, setRota] = React.useState<RotaCarregada | null>(null);
  const rotaRef = React.useRef<RotaCarregada | null>(null);
  React.useEffect(() => {
    rotaRef.current = rota;
  }, [rota]);

  const [carregando, setCarregando] = React.useState(true);
  const cargaResolvidaRef = React.useRef(false);
  const [erroCarga, setErroCarga] = React.useState<TipoErroCarga | null>(null);
  const [avisoAtualizacao, setAvisoAtualizacao] = React.useState<string | null>(null);
  const [horaUltimaVista, setHoraUltimaVista] = React.useState<string | null>(null);
  const [online, setOnline] = React.useState(true);
  const [versaoVista, setVersaoVista] = React.useState<number | null>(null);
  const [rastreando, setRastreando] = React.useState(false);
  const refPublicando = React.useRef(false);
  const refVigia = React.useRef<number | null>(null);
  const refUltimaPosicao = React.useRef<{ lat: number; lng: number; ts: number } | null>(null);
  const [minhaPosicao, setMinhaPosicao] = React.useState<{ lat: number; lng: number } | null>(null);

  const [fila, setFila] = React.useState<DesfechoPendente[]>(() => pendentesDaCarga(cargaId));
  const [sincronizando, setSincronizando] = React.useState(false);
  const [erroSync, setErroSync] = React.useState<string | null>(null);
  const sincronizandoRef = React.useRef(false);

  const [seguir, setSeguir] = React.useState(false);
  const [navegacao, setNavegacao] = React.useState<{
    geometria: number[][];
    distancia_m: number;
    duracao_s: number;
  } | null>(null);
  const [calculandoRota, setCalculandoRota] = React.useState(false);
  const [rotaFalhou, setRotaFalhou] = React.useState(false);
  const [recentrarNonce, setRecentrarNonce] = React.useState(0);
  /**
   * Estado de expansão do mapa: local da carga, padrão normal ao abrir,
   * recarregar ou trocar de carga. Guardar o `cargaId` junto evita que o
   * expandido de uma carga vaze para a próxima sem efeito de reset.
   */
  const [mapaUi, setMapaUi] = React.useState<{ cargaId: string; expandido: boolean; anuncio: string }>({
    cargaId,
    expandido: false,
    anuncio: "",
  });
  const mapaExpandido = mapaUi.cargaId === cargaId ? mapaUi.expandido : false;
  const anuncioMapa = mapaUi.cargaId === cargaId ? mapaUi.anuncio : "";
  const [focoDeRua, setFocoDeRua] = React.useState<{ nonce: number; lat: number; lng: number } | null>(null);

  const [menuAberto, setMenuAberto] = React.useState(false);
  const [roteiroAberto, setRoteiroAberto] = React.useState(false);
  const [filtroRoteiro, setFiltroRoteiro] = React.useState<"todas" | "faltam" | "feitas">("todas");
  const [rastreioSheetAberto, setRastreioSheetAberto] = React.useState(false);
  const [confirmandoPausa, setConfirmandoPausa] = React.useState(false);
  const [syncSheetAberto, setSyncSheetAberto] = React.useState(false);
  const [trocarAberto, setTrocarAberto] = React.useState(false);
  const [cargasLiberadas, setCargasLiberadas] = React.useState<Carga[] | null>(null);
  const [reordenarAberto, setReordenarAberto] = React.useState(false);
  const [organizando, setOrganizando] = React.useState<"tsp" | "distancia" | null>(null);
  const [proposta, setProposta] = React.useState<PropostaRota | null>(null);
  const [propostaModo, setPropostaModo] = React.useState<"tsp" | "distancia">("distancia");
  const [ajudaAberta, setAjudaAberta] = React.useState(false);
  const [verMudancasAberto, setVerMudancasAberto] = React.useState(false);
  const [confirmarIniciar, setConfirmarIniciar] = React.useState(false);
  const [iniciando, setIniciando] = React.useState(false);
  const [confirmarFinalizar, setConfirmarFinalizar] = React.useState(false);
  const [finalizando, setFinalizando] = React.useState(false);

  const [paradaFoco, setParadaFoco] = React.useState<string | null>(null);
  const [selecionados, setSelecionados] = React.useState<Set<string>>(new Set());
  const [registrando, setRegistrando] = React.useState(false);
  const registrandoRef = React.useRef(false);
  const [erroRegistro, setErroRegistro] = React.useState<string | null>(null);
  const [motivoAberto, setMotivoAberto] = React.useState(false);
  const [motivo, setMotivo] = React.useState<MotivoDevolucao>("cliente_ausente");
  const [erroDevolucao, setErroDevolucao] = React.useState<string | null>(null);
  const [motivosLocais, setMotivosLocais] = React.useState<Record<string, MotivoDevolucao>>({});
  const [confirmandoEntrada, setConfirmandoEntrada] = React.useState(false);
  const [chegando, setChegando] = React.useState(false);

  const [corrigindoEndereco, setCorrigindoEndereco] = React.useState<ParadaRotaApi | null>(null);
  const [enderecoCorrigido, setEnderecoCorrigido] = React.useState("");
  const [salvandoEndereco, setSalvandoEndereco] = React.useState(false);
  const [erroEndereco, setErroEndereco] = React.useState<string | null>(null);

  const [alturaCartao, setAlturaCartao] = React.useState(380);
  const refCartao = React.useRef<HTMLDivElement>(null);
  const [alturaTopo, setAlturaTopo] = React.useState(0);
  const refTopo = React.useRef<HTMLDivElement>(null);
  const [snackbar, setSnackbar] = React.useState<{
    texto: string;
    tom: "ok" | "erro";
    id: number;
  } | null>(null);
  const snackTimer = React.useRef<number | null>(null);

  const mostrarSnackbar = React.useCallback((texto: string, tom: "ok" | "erro" = "ok") => {
    if (snackTimer.current != null) window.clearTimeout(snackTimer.current);
    setSnackbar({ texto, tom, id: Date.now() });
    snackTimer.current = window.setTimeout(() => setSnackbar(null), 4000);
  }, []);

  React.useEffect(() => {
    return () => {
      if (snackTimer.current != null) window.clearTimeout(snackTimer.current);
    };
  }, []);

  const gravarRotaLocal = React.useCallback(
    (nova: RotaCarregada) => {
      setRota(nova);
      rotaRef.current = nova;
      salvarRotaLocal(cargaId, nova);
    },
    [cargaId],
  );

  const carregarRota = React.useCallback(async () => {
    try {
      const corpo = await apiClient.get<{ data: RotaCarregada }>(
        `/api/v1/shipments/${cargaId}/rota`,
        { timeoutMs: 8000 },
      );
      setRota(corpo.data);
      rotaRef.current = corpo.data;
      salvarRotaLocal(cargaId, corpo.data);
      setVersaoVista((v) => v ?? corpo.data.carga.rota_versao);
      setHoraUltimaVista(horaAgora(tagDoIdioma));
      setErroCarga(null);
      setAvisoAtualizacao(null);
    } catch (e) {
      const api = e instanceof ApiError ? e : null;
      if (api && (api.status === 401 || api.status === 403 || api.status === 404)) {
        if (!rotaRef.current) {
          setErroCarga(api.status === 401 ? "sessao" : api.status === 403 ? "acesso" : "nao_encontrada");
        } else {
          setAvisoAtualizacao(
            `${t("Não consegui atualizar agora — usando a última rota vista")}${horaUltimaVista ? ` ${t("às")} ${horaUltimaVista}` : ""}`,
          );
        }
        return;
      }
      if (rotaRef.current) {
        setAvisoAtualizacao(
          `${t("Não consegui atualizar agora — usando a última rota vista")}${horaUltimaVista ? ` ${t("às")} ${horaUltimaVista}` : ""}`,
        );
      } else {
        const semRede = typeof navigator !== "undefined" && navigator.onLine === false;
        setErroCarga(semRede ? "offline" : api && api.status >= 500 ? "servidor" : "rede");
      }
    } finally {
      cargaResolvidaRef.current = true;
      setCarregando(false);
    }
  }, [cargaId, horaUltimaVista, t, tagDoIdioma]);

  // Carga inicial: cache local (se houver) aparece imediatamente; GET atualiza.
  React.useEffect(() => {
    setRota(null);
    rotaRef.current = null;
    cargaResolvidaRef.current = false;
    setErroCarga(null);
    setAvisoAtualizacao(null);
    setVersaoVista(null);
    setParadaFoco(null);
    setNavegacao(null);
    setSeguir(false);
    setMinhaPosicao(null);
    setMenuAberto(false);
    setRoteiroAberto(false);
    setFila(pendentesDaCarga(cargaId));
    const local = lerRotaLocalComHorario<RotaCarregada>(cargaId);
    if (local) {
      setRota(local.rota);
      rotaRef.current = local.rota;
      setVersaoVista(local.rota.carga.rota_versao);
      setHoraUltimaVista(horaDe(local.em, tagDoIdioma));
      setCarregando(false);
    } else {
      setCarregando(true);
    }
    void carregarRota();
    const limite = window.setTimeout(() => {
      if (cargaResolvidaRef.current) return;
      if (!rotaRef.current) {
        setErroCarga(typeof navigator !== "undefined" && navigator.onLine === false ? "offline" : "servidor");
        setCarregando(false);
      } else {
        setAvisoAtualizacao(
          `${t("Não consegui atualizar agora — usando a última rota vista")}${horaUltimaVista ? ` ${t("às")} ${horaUltimaVista}` : ""}`,
        );
      }
    }, 8000);
    return () => window.clearTimeout(limite);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cargaId]);

  // Rota nova só com a tela aberta (D10): reconsulta periódica + ao voltar
  // o foco. Não busca com sheet aberto para não trocar a lista sob o dedo.
  React.useEffect(() => {
    const atualizar = () => {
      if (typeof document === "undefined" || document.visibilityState !== "visible") return;
      if (typeof navigator !== "undefined" && navigator.onLine === false) return;
      if (document.querySelector('[role="dialog"]')) return;
      void carregarRota();
    };
    const timer = window.setInterval(atualizar, 10000);
    window.addEventListener("focus", atualizar);
    document.addEventListener("visibilitychange", atualizar);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", atualizar);
      document.removeEventListener("visibilitychange", atualizar);
    };
  }, [carregarRota]);

  /** Retenta o GET sem trocar a tela de erro pelo skeleton (AC-17): mantém
   *  `erroCarga` até o sucesso e mostra "Tentando…" no próprio botão. */
  function tentarDeNovo() {
    if (carregando) return;
    setCarregando(true);
    void carregarRota();
  }

  const sincronizar = React.useCallback(async () => {
    const pendentes = pendentesDaCarga(cargaId);
    if (pendentes.length === 0 || sincronizandoRef.current) return;
    if (typeof navigator !== "undefined" && navigator.onLine === false) return;
    sincronizandoRef.current = true;
    setSincronizando(true);
    setErroSync(null);
    try {
      const r = await descarregarOutbox(async (item) => {
        await apiClient.patch(
          `/api/v1/shipments/${item.cargaId}/orders/${item.orderId}`,
          {
            status: item.status,
            ...(item.motivo ? { motivo: item.motivo } : {}),
            ...(item.latitude != null ? { latitude: item.latitude } : {}),
            ...(item.longitude != null ? { longitude: item.longitude } : {}),
            ocorrido_em: item.ocorrido_em,
          },
          { idempotencyKey: `${item.orderId}:${item.ocorrido_em}` },
        );
      });
      const restantes = pendentesDaCarga(cargaId);
      setFila(restantes);
      if (r.enviados > 0) {
        registrarUltimaSincronizacao(new Date().toISOString());
        mostrarSnackbar(t("Tudo enviado"));
        await carregarRota();
        aoMudarRef.current();
      }
      if (restantes.length > 0 && r.falhas.length > 0) {
        setErroSync(
          restantes.length === 1
            ? t("Ainda sem sinal — 1 continua salva")
            : `${restantes.length} ${t("ainda sem sinal — continuam salvas")}`,
        );
      }
    } finally {
      sincronizandoRef.current = false;
      setSincronizando(false);
    }
  }, [cargaId, carregarRota, mostrarSnackbar, t]);

  // Online/offline: volta o sinal e a fila descarrega sozinha.
  React.useEffect(() => {
    const aoVoltar = () => {
      setOnline(true);
      void sincronizar();
    };
    const aoCair = () => setOnline(false);
    setOnline(typeof navigator !== "undefined" ? navigator.onLine : true);
    window.addEventListener("online", aoVoltar);
    window.addEventListener("offline", aoCair);
    return () => {
      window.removeEventListener("online", aoVoltar);
      window.removeEventListener("offline", aoCair);
    };
  }, [sincronizar]);

  // Um watch de GPS: ponto azul sempre; publica posição só com rastreio ativo.
  React.useEffect(() => {
    if (typeof navigator === "undefined" || !("geolocation" in navigator)) return;
    let ultimoEnvio = 0;
    let ultimaPublicada: { lat: number; lng: number } | null = null;
    refVigia.current = navigator.geolocation.watchPosition(
      (pos) => {
        const lat = pos.coords.latitude;
        const lng = pos.coords.longitude;
        refUltimaPosicao.current = { lat, lng, ts: Date.now() };
        setMinhaPosicao({ lat, lng });
        if (!refPublicando.current) return;
        const agora = Date.now();
        const moveu =
          !ultimaPublicada ||
          Math.abs(ultimaPublicada.lat - lat) + Math.abs(ultimaPublicada.lng - lng) > 0.0005;
        if (agora - ultimoEnvio < 15000 && !moveu) return;
        ultimoEnvio = agora;
        ultimaPublicada = { lat, lng };
        void apiClient
          .post(`/api/v1/shipments/${cargaId}/rota/posicao`, {
            latitude: lat,
            longitude: lng,
            precisao_m: pos.coords.accuracy ?? null,
          })
          .catch(() => undefined);
      },
      () => undefined,
      { enableHighAccuracy: true, maximumAge: 10000, timeout: 20000 },
    );
    return () => {
      if (refVigia.current != null) navigator.geolocation.clearWatch(refVigia.current);
      refVigia.current = null;
    };
  }, [cargaId]);

  // Rastreio ligado por padrão na cabine em rota (decisão do dono, D8) —
  // visível no topo e pausável. NUNCA liga `seguir` (AC-05).
  React.useEffect(() => {
    if (!imersivo) return;
    if (rota?.carga.status !== "em_rota") {
      refPublicando.current = false;
      setRastreando(false);
      return;
    }
    refPublicando.current = true;
    setRastreando(true);
  }, [imersivo, rota?.carga.status]);

  // Carrega cargas liberadas quando "Trocar carga" abre.
  React.useEffect(() => {
    if (!trocarAberto) return;
    let vivo = true;
    void (async () => {
      try {
        const corpo = await apiClient.get<{ data: Carga[] }>("/api/v1/shipments", { timeoutMs: 6000 });
        if (!vivo) return;
        setCargasLiberadas(
          corpo.data
            .filter((c) => c.status === "em_rota" || c.status === "montando")
            .sort((a, b) => b.numero - a.numero),
        );
      } catch (e) {
        if (!vivo) return;
        setCargasLiberadas([]);
        showApiError(e);
      }
    })();
    return () => {
      vivo = false;
    };
  }, [trocarAberto]);

  // Mede o cartão para reservar o padding do mapa e posicionar snackbar/atribuição.
  React.useEffect(() => {
    const el = refCartao.current;
    if (!el) return;
    const medir = () => {
      const h = el.getBoundingClientRect().height;
      if (h > 0) setAlturaCartao(Math.round(h));
    };
    medir();
    const ro =
      typeof ResizeObserver === "undefined" ? null : new ResizeObserver(() => medir());
    ro?.observe(el);
    return () => ro?.disconnect();
  }, [rota?.paradas.length, rota?.carga.status, fila.length, online, mapaExpandido, versaoNovaSafe(rota, versaoVista)]);

  // Mede o topo real (com banner de rota nova) para o enquadramento não
  // reservar espaço fixo errado no expandido/normal.
  React.useEffect(() => {
    const el = refTopo.current;
    if (!el) return;
    const medir = () => {
      const h = el.getBoundingClientRect().height;
      if (h > 0) setAlturaTopo(Math.round(h));
    };
    medir();
    const ro =
      typeof ResizeObserver === "undefined" ? null : new ResizeObserver(() => medir());
    ro?.observe(el);
    return () => ro?.disconnect();
  }, [rota?.carga.status, mapaExpandido, versaoNovaSafe(rota, versaoVista)]);

  // ─── Carregando / Erro / Sem paradas / Concluída (T6 e T10) ───────────────
  if (!rota) {
    if (erroCarga) {
      return (
        <TelaErroCarga
          tipo={erroCarga}
          cargaId={cargaId}
          tentando={carregando}
          aoTentar={tentarDeNovo}
          t={t}
        />
      );
    }
    return <TelaCarregando t={t} />;
  }

  if (rota.carga.status !== "concluida" && rota.paradas.length === 0) {
    return <TelaSemParadas t={t} />;
  }

  const rotaAtual: RotaCarregada = rota;
  const mapaFila = new Map(fila.map((d) => [d.orderId, d]));
  const statusDe = (pedido: { order_id: string; status: string }) =>
    mapaFila.get(pedido.order_id)?.status ?? pedido.status;
  const pedidosPendentesDe = (p: ParadaRotaApi) => p.pedidos.filter((x) => estaPendente(statusDe(x)));
  const paradaResolvida = (p: ParadaRotaApi) => p.pedidos.length > 0 && pedidosPendentesDe(p).length === 0;
  const pendentes = rotaAtual.paradas.filter((p) => pedidosPendentesDe(p).length > 0);
  const proxima = pendentes[0] ?? null;
  const paradasComDesfecho = rotaAtual.paradas.filter(paradaResolvida).length;
  const totalParadas = rotaAtual.paradas.length;
  const totalPedidos = rotaAtual.paradas.reduce((s, p) => s + p.pedidos.length, 0);
  const pctFeito = totalParadas > 0 ? Math.round((paradasComDesfecho / totalParadas) * 100) : 0;
  const pedidosEntregues = rotaAtual.paradas.reduce(
    (s, p) => s + p.pedidos.filter((x) => statusDe(x) === "entregue").length,
    0,
  );
  const pedidosDevolvidos = rotaAtual.paradas.reduce(
    (s, p) => s + p.pedidos.filter((x) => statusDe(x) === "devolvido").length,
    0,
  );
  const pedidosParciais = proxima
    ? proxima.pedidos.filter((x) => statusDe(x) === "entregue").length
    : 0;
  const montando = rotaAtual.carga.status === "montando";
  const emRota = rotaAtual.carga.status === "em_rota";
  const cargaConcluida = rotaAtual.carga.status === "concluida";
  const todasComDesfecho = totalParadas > 0 && proxima === null;
  const versaoNova = versaoVista != null && rotaAtual.carga.rota_versao > versaoVista;

  const pontosDoMapa: PontoParadaMapa[] = rotaAtual.paradas.map((p, i) => {
    const sts = p.pedidos.map((x) => statusDe(x));
    const estado: PontoParadaMapa["estado"] = sts.every((x) => x === "entregue")
      ? "entregue"
      : sts.some((x) => x === "devolvido")
        ? "problema"
        : p.chave === proxima?.chave
          ? "proxima"
          : "pendente";
    const situacaoNumero = situacaoDoNumero(p.numero, p.logradouro ?? p.endereco);
    return {
      chave: p.chave,
      cliente: p.cliente,
      contact_id: p.contact_id,
      endereco: p.endereco,
      fone: p.fone,
      lat: p.latitude,
      lng: p.longitude,
      ordem: i + 1,
      estado,
      entrada: p.entrada
        ? { referencia: p.entrada.referencia, confirmacoes: p.entrada.confirmacoes }
        : null,
      situacaoNumero,
      semNumero:
        !pinoEhDaPorta(p) &&
        situacaoNumero === "sem_numero",
      geo_fonte: p.geo_fonte,
      geo_precisao_m: p.geo_precisao_m ?? null,
      pedidos: p.pedidos.map((x) => ({
        order_id: x.order_id,
        numero: x.numero,
        total_cents: x.total_cents,
        status: statusDe(x),
      })),
    };
  });
  const origemDoMapa =
    rotaAtual.carga.origem_lat != null && rotaAtual.carga.origem_lng != null
      ? {
          lat: rotaAtual.carga.origem_lat,
          lng: rotaAtual.carga.origem_lng,
          endereco: rotaAtual.carga.origem_endereco,
        }
      : null;

  const paddingMapa = {
    top: alturaTopo > 0 ? alturaTopo + 12 : (mapaExpandido ? 112 : 150) + (versaoNova ? 112 : 0),
    bottom: alturaCartao + 24,
    left: 28,
    right: 28,
  };

  // ─── Ações de contrato ────────────────────────────────────────────────────
  function abrirCorrecaoEndereco(parada: ParadaRotaApi) {
    setEnderecoCorrigido(parada.endereco ?? "");
    setErroEndereco(null);
    setCorrigindoEndereco(parada);
  }

  function abrirParada(chave: string) {
    const p = rotaAtual.paradas.find((x) => x.chave === chave);
    if (!p) return;
    if (chave === proxima?.chave && podeOperar && !montando && !podeRegistrarDesfecho(p)) {
      abrirCorrecaoEndereco(p);
      return;
    }
    setErroRegistro(null);
    setErroDevolucao(null);
    setParadaFoco(chave);
    setSelecionados(new Set(pedidosPendentesDe(p).map((x) => x.order_id)));
  }

  async function salvarEnderecoCorrigido() {
    const texto = enderecoCorrigido.trim();
    const alvo = corrigindoEndereco?.pedidos.find((x) => estaPendente(statusDe(x)));
    if (!corrigindoEndereco || !alvo || !texto) return;
    setSalvandoEndereco(true);
    setErroEndereco(null);
    try {
      await apiClient.patch(`/api/v1/commercial-orders/${alvo.order_id}`, {
        endereco_entrega: texto,
      });
      const nova: RotaCarregada = {
        ...rotaAtual,
        paradas: rotaAtual.paradas.map((p) =>
          p.chave === corrigindoEndereco.chave ? { ...p, endereco: texto } : p,
        ),
      };
      gravarRotaLocal(nova);
      setCorrigindoEndereco(null);
      mostrarSnackbar(t("Endereço salvo. Agora você pode registrar a entrega."));
      void carregarRota();
      aoMudarRef.current();
    } catch (e) {
      if (e instanceof ApiError) {
        setErroEndereco(e.message || t("Não foi possível salvar o endereço."));
      } else {
        setErroEndereco(t("Não foi possível salvar o endereço. Tente novamente."));
      }
    } finally {
      setSalvandoEndereco(false);
    }
  }

  async function confirmarEntrada(parada: ParadaRotaApi) {
    if (!parada.destination_id || confirmandoEntrada) return;
    setConfirmandoEntrada(true);
    let geo: { latitude?: number; longitude?: number } = {};
    try {
      const pos = await posicaoAtual(1500);
      geo = { latitude: pos.coords.latitude, longitude: pos.coords.longitude };
    } catch {
      // Sem GPS a confirmação vale igual: o ponto marcado continua o mesmo.
    }
    try {
      await apiClient.post(
        `/api/v1/shipments/${cargaId}/destinos/${parada.destination_id}/entrada/confirmar`,
        geo,
      );
      const nova: RotaCarregada = {
        ...rotaAtual,
        paradas: rotaAtual.paradas.map((p) =>
          p.chave === parada.chave && p.entrada
            ? {
                ...p,
                entrada: {
                  ...p.entrada,
                  confirmada_em: new Date().toISOString(),
                  confirmacoes: (p.entrada.confirmacoes ?? 0) + 1,
                },
              }
            : p,
        ),
      };
      gravarRotaLocal(nova);
      mostrarSnackbar(t("Entrada confirmada."));
      void carregarRota();
      aoMudarRef.current();
    } catch (e) {
      if (e instanceof ApiError) mostrarSnackbar(e.message || t("Não foi possível confirmar a entrada."), "erro");
      else mostrarSnackbar(t("Sem sinal — tente confirmar a entrada quando o sinal voltar."), "erro");
    } finally {
      setConfirmandoEntrada(false);
    }
  }

  async function posicaoParaDesfecho(): Promise<{ latitude: number; longitude: number } | null> {
    const ultima = refUltimaPosicao.current;
    if (ultima && Date.now() - ultima.ts <= 60000) {
      return { latitude: ultima.lat, longitude: ultima.lng };
    }
    if (typeof navigator === "undefined" || !("geolocation" in navigator)) return null;
    return await new Promise((resolve) => {
      let resolvido = false;
      const terminar = (valor: { latitude: number; longitude: number } | null) => {
        if (resolvido) return;
        resolvido = true;
        window.clearTimeout(timer);
        resolve(valor);
      };
      const timer = window.setTimeout(() => terminar(null), 1500);
      try {
        navigator.geolocation.getCurrentPosition(
          (pos) => terminar({ latitude: pos.coords.latitude, longitude: pos.coords.longitude }),
          () => terminar(null),
          { enableHighAccuracy: true, timeout: 1500, maximumAge: 15000 },
        );
      } catch {
        terminar(null);
      }
    });
  }

  function enfileirar(
    pedido: { order_id: string },
    status: "entregue" | "devolvido" | "em_atendimento",
    geo: { latitude: number; longitude: number } | null,
    ocorrido_em: string,
    motivoDevolucao?: MotivoDevolucao,
  ) {
    enfileirarDesfecho({
      cargaId,
      orderId: pedido.order_id,
      status,
      ...(status === "devolvido" && motivoDevolucao ? { motivo: motivoDevolucao } : {}),
      ...(geo ?? {}),
      ocorrido_em,
    });
  }

  function proximaPendenteEm(novaRota: RotaCarregada): ParadaRotaApi | null {
    return (
      novaRota.paradas.find((p) =>
        p.pedidos.some((x) => estaPendente(statusDe({ order_id: x.order_id, status: x.status }))),
      ) ?? null
    );
  }

  /**
   * Registra a entrega dos pedidos marcados na T3: PATCH sequencial por
   * pedido (D2) com Idempotency-Key; GPS não bloqueia (timeout 1,5 s); falha
   * de rede enfileira o restante; 4xx mantém a T3 com o motivo inline.
   */
  async function registrarEntrega(parada: ParadaRotaApi, ordemSelecionada: string[]) {
    if (registrandoRef.current) return;
    if (!podeRegistrarDesfecho(parada)) {
      setErroRegistro(t("Endereço incompleto: corrija para liberar a entrega."));
      return;
    }
    const ordens = parada.pedidos.filter((x) => ordemSelecionada.includes(x.order_id) && estaPendente(statusDe(x)));
    if (ordens.length === 0) return;
    registrandoRef.current = true;
    setRegistrando(true);
    setErroRegistro(null);
    try {
      const geo = await posicaoParaDesfecho();
      const ocorrido_em = new Date().toISOString();
      const mudancas: Array<{ orderId: string; status: string }> = [];
      let falha4xx: string | null = null;
      let enfileiradas = 0;

      for (let i = 0; i < ordens.length; i++) {
        const pedido = ordens[i]!;
        const semRede = typeof navigator !== "undefined" && navigator.onLine === false;
        if (semRede) {
          for (const restante of ordens.slice(i)) {
            enfileirar(restante, "entregue", geo, ocorrido_em);
            mudancas.push({ orderId: restante.order_id, status: "entregue" });
            enfileiradas++;
          }
          break;
        }
        try {
          await apiClient.patch(
            `/api/v1/shipments/${cargaId}/orders/${pedido.order_id}`,
            {
              status: "entregue",
              ...(geo ?? {}),
              ocorrido_em,
            },
            { idempotencyKey: `${pedido.order_id}:${ocorrido_em}` },
          );
          mudancas.push({ orderId: pedido.order_id, status: "entregue" });
        } catch (e) {
          if (e instanceof ApiError) {
            falha4xx = `${numeroDoPedido(pedido.numero)}: ${e.message || t("o servidor recusou o registro")}`;
            break;
          }
          for (const restante of ordens.slice(i)) {
            enfileirar(restante, "entregue", geo, ocorrido_em);
            mudancas.push({ orderId: restante.order_id, status: "entregue" });
            enfileiradas++;
          }
          break;
        }
      }

      if (mudancas.length > 0) {
        const nova = aplicarStatusLocal(rotaAtual, mudancas);
        gravarRotaLocal(nova);
        aoMudarRef.current();
        if (enfileiradas > 0) {
          const novaFila = pendentesDaCarga(cargaId);
          setFila(novaFila);
          mostrarSnackbar(
            enfileiradas === 1
              ? t("Sem sinal — entrega salva no aparelho")
              : `${enfileiradas} ${t("entregas salvas no aparelho")}`,
          );
          setParadaFoco(null);
          setMotivoAberto(false);
        } else if (!falha4xx) {
          const proximaDepois = proximaPendenteEm(nova);
          mostrarSnackbar(
            proximaDepois
              ? `${t("Entrega registrada")} · ${t("próxima")}: ${proximaDepois.cliente}`
              : t("Entrega registrada"),
          );
          setParadaFoco(null);
          setMotivoAberto(false);
        }
      }

      if (falha4xx) {
        setErroRegistro(falha4xx);
        const restantes = ordens
          .filter((o) => !mudancas.some((m) => m.orderId === o.order_id))
          .map((o) => o.order_id);
        setSelecionados(new Set(restantes));
      } else {
        setErroRegistro(null);
      }
    } finally {
      registrandoRef.current = false;
      setRegistrando(false);
    }
  }

  async function marcarCheguei(parada: ParadaRotaApi) {
    if (chegando) return;
    const ordens = pedidosPendentesDe(parada).filter((x) => statusDe(x) !== "em_atendimento");
    if (ordens.length === 0) return;
    setChegando(true);
    try {
      const geo = await posicaoParaDesfecho();
      const ocorrido_em = new Date().toISOString();
      const mudancas: Array<{ orderId: string; status: string }> = [];
      for (let i = 0; i < ordens.length; i++) {
        const pedido = ordens[i]!;
        if (typeof navigator !== "undefined" && navigator.onLine === false) {
          for (const restante of ordens.slice(i)) {
            enfileirar(restante, "em_atendimento", geo, ocorrido_em);
            mudancas.push({ orderId: restante.order_id, status: "em_atendimento" });
          }
          break;
        }
        try {
          await apiClient.patch(
            `/api/v1/shipments/${cargaId}/orders/${pedido.order_id}`,
            { status: "em_atendimento", ...(geo ?? {}), ocorrido_em },
            { idempotencyKey: `${pedido.order_id}:${ocorrido_em}` },
          );
          mudancas.push({ orderId: pedido.order_id, status: "em_atendimento" });
        } catch (e) {
          if (e instanceof ApiError) {
            mostrarSnackbar(e.message || t("Não foi possível registrar que você chegou."), "erro");
            break;
          }
          for (const restante of ordens.slice(i)) {
            enfileirar(restante, "em_atendimento", geo, ocorrido_em);
            mudancas.push({ orderId: restante.order_id, status: "em_atendimento" });
          }
          break;
        }
      }
      if (mudancas.length > 0) {
        gravarRotaLocal(aplicarStatusLocal(rotaAtual, mudancas));
        setFila(pendentesDaCarga(cargaId));
        aoMudarRef.current();
      }
    } finally {
      setChegando(false);
    }
  }

  async function registrarNaoEntregue(parada: ParadaRotaApi) {
    if (registrandoRef.current) return;
    const ordens = pedidosPendentesDe(parada);
    if (ordens.length === 0) return;
    registrandoRef.current = true;
    setRegistrando(true);
    setErroDevolucao(null);
    try {
      const geo = await posicaoParaDesfecho();
      const ocorrido_em = new Date().toISOString();
      const mudancas: Array<{ orderId: string; status: string }> = [];
      const novosMotivos: Record<string, MotivoDevolucao> = {};
      let falha4xx: string | null = null;
      let enfileiradas = 0;
      for (let i = 0; i < ordens.length; i++) {
        const pedido = ordens[i]!;
        if (typeof navigator !== "undefined" && navigator.onLine === false) {
          for (const restante of ordens.slice(i)) {
            enfileirar(restante, "devolvido", geo, ocorrido_em, motivo);
            mudancas.push({ orderId: restante.order_id, status: "devolvido" });
            novosMotivos[restante.order_id] = motivo;
            enfileiradas++;
          }
          break;
        }
        try {
          await apiClient.patch(
            `/api/v1/shipments/${cargaId}/orders/${pedido.order_id}`,
            {
              status: "devolvido",
              motivo,
              ...(geo ?? {}),
              ocorrido_em,
            },
            { idempotencyKey: `${pedido.order_id}:${ocorrido_em}` },
          );
          mudancas.push({ orderId: pedido.order_id, status: "devolvido" });
          novosMotivos[pedido.order_id] = motivo;
        } catch (e) {
          if (e instanceof ApiError) {
            falha4xx = `${numeroDoPedido(pedido.numero)}: ${e.message || t("o servidor recusou o registro")}`;
            break;
          }
          for (const restante of ordens.slice(i)) {
            enfileirar(restante, "devolvido", geo, ocorrido_em, motivo);
            mudancas.push({ orderId: restante.order_id, status: "devolvido" });
            novosMotivos[restante.order_id] = motivo;
            enfileiradas++;
          }
          break;
        }
      }
      if (mudancas.length > 0) {
        const nova = aplicarStatusLocal(rotaAtual, mudancas);
        gravarRotaLocal(nova);
        setMotivosLocais((atual) => ({ ...atual, ...novosMotivos }));
        aoMudarRef.current();
        if (enfileiradas > 0) {
          setFila(pendentesDaCarga(cargaId));
          mostrarSnackbar(
            enfileiradas === 1
              ? t("Sem sinal — não entrega salva no aparelho")
              : `${enfileiradas} ${t("não entregas salvas no aparelho")}`,
          );
        }
        if (!falha4xx) {
          const proximaDepois = proximaPendenteEm(nova);
          mostrarSnackbar(
            proximaDepois
              ? `${t("Não entrega registrada")} · ${t("próxima")}: ${proximaDepois.cliente}`
              : t("Não entrega registrada"),
          );
          setMotivoAberto(false);
          setParadaFoco(null);
        }
      }
      if (falha4xx) setErroDevolucao(falha4xx);
    } finally {
      registrandoRef.current = false;
      setRegistrando(false);
    }
  }

  async function transicao(acao: "iniciar" | "finalizar") {
    if (acao === "iniciar") {
      if (iniciando) return;
      setIniciando(true);
    } else {
      if (finalizando) return;
      setFinalizando(true);
    }
    try {
      await apiClient.post(`/api/v1/shipments/${cargaId}/rota/${acao}`, {});
      if (acao === "finalizar") {
        refPublicando.current = false;
        setRastreando(false);
      }
      mostrarSnackbar(acao === "iniciar" ? t("Rota iniciada.") : t("Rota finalizada."));
      setConfirmarIniciar(false);
      setConfirmarFinalizar(false);
      await carregarRota();
      aoMudarRef.current();
    } catch (e) {
      if (e instanceof ApiError) mostrarSnackbar(e.message || t("Não foi possível concluir a ação."), "erro");
      else mostrarSnackbar(t("Sem sinal — tente de novo quando o sinal voltar."), "erro");
    } finally {
      if (acao === "iniciar") setIniciando(false);
      else setFinalizando(false);
    }
  }

  async function aplicarVersao() {
    try {
      await apiClient.post(`/api/v1/shipments/${cargaId}/rota/confirmar`, {
        versao: rotaAtual.carga.rota_versao,
      });
      setVersaoVista(rotaAtual.carga.rota_versao);
      setVerMudancasAberto(false);
      mostrarSnackbar(t("Rota atualizada"));
      void carregarRota();
    } catch (e) {
      if (e instanceof ApiError) mostrarSnackbar(e.message || t("Não foi possível atualizar a rota."), "erro");
      else mostrarSnackbar(t("Sem sinal — tente atualizar a rota quando o sinal voltar."), "erro");
    }
  }

  async function navegar(para: ParadaRotaApi | null = proxima) {
    if (!para || para.latitude == null || para.longitude == null) {
      mostrarSnackbar(t("Esta parada não tem coordenada no mapa."), "erro");
      return;
    }
    let de = minhaPosicao;
    if (!de) {
      try {
        const pos = await posicaoAtual(3000);
        de = { lat: pos.coords.latitude, lng: pos.coords.longitude };
        setMinhaPosicao(de);
      } catch {
        mostrarSnackbar(t("Ligue o GPS para calcular a rota."), "erro");
        return;
      }
    }
    setCalculandoRota(true);
    setRotaFalhou(false);
    try {
      const corpo = await apiClient.get<{
        data: { geometria: number[][]; distancia_m: number; duracao_s: number };
      }>(`/api/v1/rotas?de=${de.lat},${de.lng}&para=${para.latitude},${para.longitude}`);
      setNavegacao(corpo.data);
      setSeguir(true);
    } catch {
      setRotaFalhou(true);
    } finally {
      setCalculandoRota(false);
    }
  }

  async function centralizarEmMim() {
    setSeguir(true);
    if (minhaPosicao) return;
    try {
      const pos = await posicaoAtual(3000);
      setMinhaPosicao({ lat: pos.coords.latitude, lng: pos.coords.longitude });
    } catch {
      mostrarSnackbar(t("GPS negado ou indisponível."), "erro");
    }
  }

  function verRotaInteira() {
    setSeguir(false);
    setRecentrarNumero();
  }
  function setRecentrarNumero() {
    setRecentrarNonce((n) => n + 1);
  }

  /**
   * "Ver ruas": só câmera. Com GPS, centraliza no motorista em zoom ≥16 e liga
   * `seguir`; sem GPS, foca a próxima parada em zoom ≥16 sem seguir. Nunca
   * chama o OSRM, não abre navegação e não altera a rota.
   */
  function verRuas() {
    if (minhaPosicao) {
      const { lat, lng } = minhaPosicao;
      setSeguir(true);
      setFocoDeRua((atual) => ({ nonce: (atual?.nonce ?? 0) + 1, lat, lng }));
      return;
    }
    const lat = proxima?.latitude;
    const lng = proxima?.longitude;
    if (lat != null && lng != null) {
      setSeguir(false);
      setFocoDeRua((atual) => ({ nonce: (atual?.nonce ?? 0) + 1, lat, lng }));
      return;
    }
    mostrarSnackbar(t("Ligue o GPS para ver as ruas."), "erro");
  }

  function alternarMapa() {
    setMapaUi((atual) => {
      const expandidoAtual = atual.cargaId === cargaId ? atual.expandido : false;
      const expandido = !expandidoAtual;
      return {
        cargaId,
        expandido,
        anuncio: expandido ? t("Mapa ampliado.") : t("Painel da parada restaurado."),
      };
    });
  }

  async function pedirProposta(modo: "tsp" | "distancia") {
    if (organizando) return;
    setOrganizando(modo);
    setPropostaModo(modo);
    try {
      let origem: { latitude: number; longitude: number } | null = null;
      try {
        const pos = await posicaoAtual(3000);
        origem = { latitude: pos.coords.latitude, longitude: pos.coords.longitude };
      } catch {
        origem = null;
      }
      const corpo = await apiClient.post<{ data: PropostaRota }>(
        `/api/v1/shipments/${cargaId}/rota/otimizar`,
        {
          modo,
          origem,
          retornar_origem: rotaAtual.carga.retornar_origem,
          tempo_parada_min: rotaAtual.carga.tempo_parada_min,
        },
      );
      setProposta(corpo.data);
    } catch (e) {
      if (e instanceof ApiError) mostrarSnackbar(e.message || t("Não foi possível calcular a nova ordem."), "erro");
      else mostrarSnackbar(t("Sem sinal — tente reorganizar quando o sinal voltar."), "erro");
    } finally {
      setOrganizando(null);
    }
  }

  async function aplicarProposta() {
    if (!proposta) return;
    setOrganizando(propostaModo);
    try {
      const p = proposta;
      const salva = await apiClient.patch<{ data: RotaCarregada }>(
        `/api/v1/shipments/${cargaId}/rota/ordem`,
        {
          ordem: ordemCompleta(p.ordem, p.nao_roteirizaveis),
          distancia_m: p.distancia_m,
          duracao_s: p.duracao_dirigindo_s,
          geometria: p.geometria,
          provedor: p.provedor,
          ruas: p.ruas,
          modo: p.modo,
          retornar_origem: p.retornar_origem,
          tempo_parada_min: p.tempo_parada_min,
          ...(p.origem
            ? {
                origem_endereco: p.origem.endereco,
                origem_lat: p.origem.lat,
                origem_lng: p.origem.lng,
              }
            : {}),
        },
      );
      setProposta(null);
      setReordenarAberto(false);
      gravarRotaLocal(salva.data);
      setVersaoVista(salva.data.carga.rota_versao);
      mostrarSnackbar(t("Nova ordem aplicada."));
      aoMudarRef.current();
    } catch (e) {
      if (e instanceof ApiError) mostrarSnackbar(e.message || t("Não foi possível aplicar a nova ordem."), "erro");
      else mostrarSnackbar(t("Sem sinal — tente de novo quando o sinal voltar."), "erro");
    } finally {
      setOrganizando(null);
    }
  }

  function pausarRastreio() {
    refPublicando.current = false;
    setRastreando(false);
    setConfirmandoPausa(false);
    setRastreioSheetAberto(false);
    mostrarSnackbar(t("Rastreio pausado"));
  }

  function retomarRastreio() {
    refPublicando.current = true;
    setRastreando(true);
    mostrarSnackbar(t("Rastreio ligado"));
  }

  // ─── T10 · carga concluída ────────────────────────────────────────────────
  if (cargaConcluida) {
    return (
      <TelaConcluida
        numero={rotaAtual.carga.numero}
        totalParadas={totalParadas}
        pedidosEntregues={pedidosEntregues}
        pedidosDevolvidos={pedidosDevolvidos}
        paradas={rotaAtual.paradas}
        motivosLocais={motivosLocais}
        aoAbrirRoteiro={() => setRoteiroAberto(true)}
        t={t}
      />
    );
  }

  const paradaFocoAtual = paradaFoco
    ? rotaAtual.paradas.find((p) => p.chave === paradaFoco) ?? null
    : null;
  const ordemDaProxima = proxima ? rotaAtual.paradas.findIndex((p) => p.chave === proxima.chave) + 1 : 0;
  const ordemDoFoco = paradaFocoAtual
    ? rotaAtual.paradas.findIndex((p) => p.chave === paradaFocoAtual.chave) + 1
    : 0;
  const linksDaProxima = proxima ? linksDeNavegacao(proxima) : null;
  const pendentesDaProxima = proxima ? pedidosPendentesDe(proxima) : [];
  const todosNoLocal =
    pendentesDaProxima.length > 0 &&
    pendentesDaProxima.every((x) => statusDe(x) === "em_atendimento");
  const distanciaProximaM =
    minhaPosicao && proxima?.latitude != null && proxima?.longitude != null
      ? haversineM(minhaPosicao, { lat: proxima.latitude, lng: proxima.longitude })
      : null;

  const mapa = (altura: string, cheio: boolean) => (
    <MapaRota
      altura={altura}
      imersivo={cheio}
      paradas={pontosDoMapa}
      geometria={rotaAtual.carga.rota_geojson?.geometria ?? []}
      origem={origemDoMapa}
      motorista={minhaPosicao}
      rastro={[]}
      navegacao={navegacao?.geometria ?? []}
      modoMarcar={false}
      pinoPendente={null}
      aoClicarMapa={() => undefined}
      aoAcaoParada={() => undefined}
      aoSelecionar={(chave) => {
        if (chave === proxima?.chave) abrirParada(chave);
      }}
      selecionada={proxima?.chave ?? null}
      seguir={seguir}
      aoArrastar={() => setSeguir(false)}
      paddingDoEnquadramento={paddingMapa}
      recentralizarNonce={recentrarNonce}
      focoDeRua={focoDeRua}
      maxZoomDoEnquadramento={14}
      semLegenda
    />
  );

  const tituloDoPainel = montando
    ? t("Carga pronta")
    : todasComDesfecho
      ? t("Tudo entregue")
      : proxima
        ? `${t("Próxima parada")} · ${ordemDaProxima} ${t("de")} ${totalParadas}`
        : t("Próxima parada");

  /** Barra compacta do estado expandido: só o essencial continua à mão. */
  const painelCompacto = (
    <div className="space-y-1 pb-0.5" data-testid="painel-compacto">
      {montando ? (
        <>
          <p
            className="truncate text-[18px] leading-tight font-bold"
            title={`${totalParadas} ${totalParadas === 1 ? t("parada") : t("paradas")}${
              cidadesDaCarga(rotaAtual.paradas) ? ` · ${cidadesDaCarga(rotaAtual.paradas)}` : ""
            }`}
          >
            {totalParadas} {totalParadas === 1 ? t("parada") : t("paradas")}
            {cidadesDaCarga(rotaAtual.paradas) ? ` · ${cidadesDaCarga(rotaAtual.paradas)}` : ""}
          </p>
          {podeOperar ? (
            <>
              <button
                type="button"
                className={BOTAO_PRIMARIO}
                style={{ background: "var(--driver-primary)", color: "var(--driver-primary-fg)" }}
                onClick={() => setConfirmarIniciar(true)}
              >
                <Truck size={20} aria-hidden /> {t("Iniciar rota")}
              </button>
              <button
                type="button"
                className={cn(BOTAO_SECUNDARIO, "w-full")}
                style={{
                  borderColor: "var(--driver-accent-ink)",
                  color: "var(--driver-accent-ink)",
                }}
                onClick={() => setRoteiroAberto(true)}
              >
                <List size={18} aria-hidden /> {t("Ver roteiro")}
              </button>
            </>
          ) : null}
        </>
      ) : todasComDesfecho ? (
        <>
          <p
            className="truncate text-[18px] leading-tight font-bold"
            title={`${totalParadas} ${t("de")} ${totalParadas} ${t("paradas")}`}
          >
            {totalParadas} {t("de")} {totalParadas} {t("paradas")} · {totalPedidos}{" "}
            {totalPedidos === 1 ? t("pedido") : t("pedidos")}
          </p>
          {podeOperar && emRota ? (
            <>
              <button
                type="button"
                className={BOTAO_PRIMARIO}
                style={{ background: "var(--driver-primary)", color: "var(--driver-primary-fg)" }}
                onClick={() => setConfirmarFinalizar(true)}
              >
                <CheckCircle size={20} aria-hidden /> {t("Finalizar rota")}
              </button>
              <button
                type="button"
                className={cn(BOTAO_SECUNDARIO, "w-full")}
                style={{
                  borderColor: "var(--driver-accent-ink)",
                  color: "var(--driver-accent-ink)",
                }}
                onClick={() => setRoteiroAberto(true)}
              >
                <List size={18} aria-hidden /> {t("Ver roteiro")}
              </button>
            </>
          ) : null}
        </>
      ) : proxima ? (
        <>
          <p className="truncate text-[18px] leading-tight font-bold" title={proxima.cliente}>
            {proxima.cliente}
          </p>
          {podeOperar && !podeRegistrarDesfecho(proxima) ? (
            <button
              type="button"
              className={BOTAO_PRIMARIO}
              style={{ background: "var(--driver-warn)", color: "#181925" }}
              onClick={() => abrirCorrecaoEndereco(proxima)}
            >
              <MapPin size={20} aria-hidden /> {t("Corrigir endereço")}
            </button>
          ) : podeOperar ? (
            <button
              type="button"
              className={BOTAO_PRIMARIO}
              style={{ background: "var(--driver-primary)", color: "var(--driver-primary-fg)" }}
              onClick={() => abrirParada(proxima.chave)}
            >
              <Check size={20} aria-hidden /> {t("Entregar")}
            </button>
          ) : null}

          <div className="flex flex-wrap gap-2">
            {proxima.latitude != null && proxima.longitude != null ? (
              <button
                type="button"
                className={cn(BOTAO_SECUNDARIO, "min-w-[8.5rem] flex-1")}
                style={{
                  borderColor: "var(--driver-accent-ink)",
                  color: "var(--driver-accent-ink)",
                }}
                disabled={calculandoRota}
                onClick={() => void navegar(proxima)}
              >
                <NavigationArrow size={18} aria-hidden />
                {calculandoRota
                  ? t("Calculando…")
                  : navegacao
                    ? t("Recalcular")
                    : t("Navegar")}
              </button>
            ) : null}
            {podeOperar && !todosNoLocal ? (
              <button
                type="button"
                className={cn(BOTAO_SECUNDARIO, "min-w-[8.5rem] flex-1")}
                style={{
                  borderColor: "var(--driver-border-strong)",
                  color: "var(--driver-text)",
                }}
                disabled={chegando}
                onClick={() => void marcarCheguei(proxima)}
              >
                <MapPin size={18} aria-hidden /> {chegando ? t("Registrando…") : t("Cheguei")}
              </button>
            ) : null}
            {proxima.latitude == null || proxima.longitude == null ? (
              proxima.endereco ? (
                <a
                  href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(proxima.endereco)}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={cn(BOTAO_SECUNDARIO, "min-w-[8.5rem] flex-1")}
                  style={{
                    borderColor: "var(--driver-border-strong)",
                    color: "var(--driver-accent-ink)",
                  }}
                >
                  <MapPin size={18} aria-hidden /> {t("Abrir no Maps")}
                </a>
              ) : null
            ) : null}
          </div>
        </>
      ) : null}
    </div>
  );

  /** T1/T2 cartão de repouso (sem rolagem interna). */
  const cartaoDeRepouso = (
    <div
      ref={refCartao}
      id="painel-parada"
      data-testid="cartao-proxima"
      aria-label={tituloDoPainel}
      className="relative rounded-t-[24px] border-t px-3 shadow-[0_-18px_50px_rgba(0,0,0,0.28)]"
      style={{
        background: "var(--driver-surface)",
        color: "var(--driver-text)",
        borderColor: "var(--driver-border)",
        paddingBottom: "max(0.125rem, env(safe-area-inset-bottom))",
      }}
    >
      <div className="relative flex min-h-12 items-center justify-between gap-2">
        {mapaExpandido ? (
          <div className="flex min-w-0 flex-1 items-center gap-2">
            <span
              aria-hidden
              className="h-1 w-8 shrink-0 rounded-full"
              style={{ background: "var(--driver-border-strong)" }}
            />
            <span
              className="min-w-0 truncate text-[13px] font-semibold"
              style={{ color: "var(--driver-accent-ink)" }}
              title={tituloDoPainel}
            >
              {tituloDoPainel}
            </span>
          </div>
        ) : (
          <span
            aria-hidden
            className="absolute left-1/2 h-1 w-10 -translate-x-1/2 rounded-full"
            style={{ background: "var(--driver-border-strong)" }}
          />
        )}
        <button
          type="button"
          onClick={alternarMapa}
          aria-expanded={mapaExpandido}
          aria-controls="painel-parada"
          aria-label={
            mapaExpandido
              ? t("Recolher mapa e mostrar o painel da parada")
              : t("Ampliar mapa e recolher o painel da parada")
          }
          title={mapaExpandido ? t("Recolher mapa") : t("Ampliar mapa")}
          data-testid="alternar-mapa"
          className={cn(
            "inline-flex h-12 min-h-12 shrink-0 items-center justify-center gap-1.5 rounded-full border px-3 text-[13px] font-semibold shadow-sm backdrop-blur transition-colors focus-visible:outline-2 focus-visible:outline-offset-2",
            !mapaExpandido && "ml-auto",
          )}
          style={{
            background: "color-mix(in srgb, var(--driver-surface) 92%, transparent)",
            borderColor: "var(--driver-border)",
            color: "var(--driver-text)",
            outlineColor: "var(--driver-accent-ink)",
          }}
        >
          {mapaExpandido ? (
            <CaretDown size={18} aria-hidden />
          ) : (
            <ArrowsOutSimple size={18} aria-hidden />
          )}
          {mapaExpandido ? t("Recolher mapa") : t("Ampliar mapa")}
        </button>
      </div>

      {mapaExpandido ? painelCompacto : (<>
      {montando ? (
        <div className="space-y-2 pb-1">
          <p
            className="text-xs font-semibold tracking-[0.12em] uppercase"
            style={{ color: "var(--driver-accent-ink)" }}
          >
            {t("Carga pronta · ainda não iniciada")}
          </p>
          <h2 className="line-clamp-2 text-[23px] leading-[1.14] font-bold">
            {totalParadas} {totalParadas === 1 ? t("parada") : t("paradas")}
            {cidadesDaCarga(rotaAtual.paradas) ? ` · ${cidadesDaCarga(rotaAtual.paradas)}` : ""}
          </h2>
          <p className="text-[14px] leading-snug" style={{ color: "var(--driver-muted)" }}>
            {[rotaAtual.carga.placa, rotaAtual.carga.veiculo_tipo, rotaAtual.carga.motorista_nome]
              .filter(Boolean)
              .join(" · ") || t("Sem veículo ou motorista definido")}
          </p>
          {rotaAtual.carga.origem_endereco ? (
            <p className="text-[14px] leading-snug" style={{ color: "var(--driver-muted)" }}>
              {t("Saída")}: {rotaAtual.carga.origem_endereco}
            </p>
          ) : null}
          <div className="flex flex-wrap gap-2">
            <span
              className="inline-flex min-h-8 items-center gap-1.5 rounded-full px-3 text-[13px] font-semibold"
              style={{ background: "var(--driver-ok-bg)", color: "var(--driver-ok-text)" }}
            >
              <Check size={15} aria-hidden /> {t("Tudo conferido")}
            </span>
            <span
              className="inline-flex min-h-8 items-center rounded-full px-3 text-[13px] font-semibold"
              style={{ background: "var(--driver-surface-elevated)", color: "var(--driver-muted)" }}
            >
              {totalPedidos} {totalPedidos === 1 ? t("pedido") : t("pedidos")}
            </span>
          </div>
          {podeOperar ? (
            <div className="space-y-2 pt-1">
              <button
                type="button"
                className={BOTAO_PRIMARIO}
                style={{ background: "var(--driver-primary)", color: "var(--driver-primary-fg)" }}
                onClick={() => setConfirmarIniciar(true)}
              >
                <Truck size={20} aria-hidden /> {t("Iniciar rota")}
              </button>
              <button
                type="button"
                className={BOTAO_SECUNDARIO}
                style={{
                  borderColor: "var(--driver-accent-ink)",
                  color: "var(--driver-accent-ink)",
                }}
                onClick={() => setRoteiroAberto(true)}
              >
                <List size={18} aria-hidden /> {t("Ver roteiro")}
              </button>
            </div>
          ) : null}
        </div>
      ) : todasComDesfecho ? (
        <div className="space-y-2 pb-1">
          <p
            className="text-xs font-semibold tracking-[0.12em] uppercase"
            style={{ color: "var(--driver-ok-text)" }}
          >
            {t("Tudo entregue")}
          </p>
          <h2 className="text-[23px] leading-tight font-bold">
            {totalParadas} {t("de")} {totalParadas} {t("paradas")}
          </h2>
          <p className="text-[14px]" style={{ color: "var(--driver-muted)" }}>
            {totalPedidos} {totalPedidos === 1 ? t("pedido") : t("pedidos")} ·{" "}
            {pedidosDevolvidos} {t("devoluções")}
          </p>
          {podeOperar && emRota ? (
            <div className="space-y-2 pt-1">
              <button
                type="button"
                className={BOTAO_PRIMARIO}
                style={{ background: "var(--driver-primary)", color: "var(--driver-primary-fg)" }}
                onClick={() => setConfirmarFinalizar(true)}
              >
                <CheckCircle size={20} aria-hidden /> {t("Finalizar rota")}
              </button>
              <button
                type="button"
                className={BOTAO_SECUNDARIO}
                style={{
                  borderColor: "var(--driver-accent-ink)",
                  color: "var(--driver-accent-ink)",
                }}
                onClick={() => setRoteiroAberto(true)}
              >
                <List size={18} aria-hidden /> {t("Ver roteiro")}
              </button>
            </div>
          ) : null}
        </div>
      ) : proxima ? (
        <div className="space-y-2 pb-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <p
              className="text-xs font-semibold tracking-[0.12em] uppercase"
              style={{ color: "var(--driver-accent-ink)" }}
            >
              {t("Próxima parada")} · {ordemDaProxima} {t("de")} {totalParadas}
            </p>
            {proxima.pedidos.length > 1 ? (
              <span
                className="inline-flex min-h-7 items-center rounded-full px-2 text-xs font-semibold"
                style={{ background: "var(--driver-surface-elevated)", color: "var(--driver-text)" }}
              >
                {proxima.pedidos.length} {t("pedidos")}
              </span>
            ) : null}
            {proxima.pedidos.length > 1 && pedidosParciais > 0 ? (
              <span
                className="inline-flex min-h-7 items-center rounded-full px-2 text-xs font-semibold"
                style={{ background: "var(--driver-warn-bg)", color: "var(--driver-warn-fg)" }}
              >
                {pedidosParciais} {t("de")} {proxima.pedidos.length} {t("pedidos entregues")}
              </span>
            ) : null}
          </div>

          <h2 className="line-clamp-2 text-[22px] leading-[1.14] font-bold">
            {proxima.cliente}
          </h2>

          {proxima.endereco ? (
            <p
              className="flex items-start gap-1.5 text-[16px] leading-[1.32] font-medium"
              style={{ color: "var(--driver-muted)" }}
            >
              <MapPin size={18} aria-hidden className="mt-0.5 shrink-0" />
              <span className="line-clamp-2">{proxima.endereco}</span>
            </p>
          ) : (
            <div
              role="alert"
              className="rounded-[14px] px-3 py-2"
              style={{ background: "var(--driver-warn-bg)", color: "var(--driver-warn-fg)" }}
            >
              <p className="text-[15px] font-semibold">{t("Endereço incompleto")}</p>
              <p className="text-[14px] leading-snug">
                {t("Esta parada está sem endereço. Corrija para liberar a entrega.")}
              </p>
            </div>
          )}

          {proxima.endereco ? (
            <div className="flex flex-wrap items-center gap-1.5">
              {!pinoEhDaPorta(proxima) &&
              situacaoDoNumero(proxima.numero, proxima.logradouro ?? proxima.endereco) ===
                "sem_numero" ? (
                <span
                  className="inline-flex min-h-8 items-center gap-1.5 rounded-full px-2.5 text-[13px] font-semibold"
                  style={{ background: "var(--driver-warn-bg)", color: "var(--driver-warn-fg)" }}
                >
                  <Warning size={15} aria-hidden /> {t("Sem número · pino aproximado")}
                </span>
              ) : null}
              {situacaoDoNumero(proxima.numero, proxima.logradouro ?? proxima.endereco) === "km" ? (
                <span
                  className="inline-flex min-h-8 items-center gap-1.5 rounded-full px-2.5 text-[13px] font-semibold"
                  style={{ background: "var(--driver-surface-elevated)", color: "var(--driver-text)" }}
                >
                  <MapPin size={15} aria-hidden /> {t("Marco de km")}
                </span>
              ) : null}
              {proxima.entrada?.referencia ? (
                <span
                  className="inline-flex min-h-8 items-center gap-1.5 rounded-full px-2.5 text-[13px] font-semibold"
                  style={{ background: "var(--driver-ok-bg)", color: "var(--driver-ok-text)" }}
                >
                  <MapPin size={15} aria-hidden /> {t("Entrada")}: {proxima.entrada.referencia}
                  {proxima.entrada.confirmacoes > 0
                    ? ` · ${proxima.entrada.confirmacoes} ${
                        proxima.entrada.confirmacoes === 1 ? t("confirmação") : t("confirmações")
                      }`
                    : ""}
                </span>
              ) : null}
              {todosNoLocal ? (
                <span
                  className="inline-flex min-h-8 items-center gap-1.5 rounded-full px-2.5 text-[13px] font-semibold"
                  style={{ background: "var(--driver-ok-bg)", color: "var(--driver-ok-text)" }}
                >
                  <Check size={15} aria-hidden /> {t("No local")}
                </span>
              ) : null}
            </div>
          ) : null}

          {podeOperar && !podeRegistrarDesfecho(proxima) ? (
            <button
              type="button"
              className={BOTAO_PRIMARIO}
              style={{ background: "var(--driver-warn)", color: "#181925" }}
              onClick={() => abrirCorrecaoEndereco(proxima)}
            >
              <MapPin size={20} aria-hidden /> {t("Corrigir endereço")}
            </button>
          ) : podeOperar ? (
            <button
              type="button"
              className={BOTAO_PRIMARIO}
              style={{ background: "var(--driver-primary)", color: "var(--driver-primary-fg)" }}
              onClick={() => abrirParada(proxima.chave)}
            >
              <Check size={20} aria-hidden /> {t("Entregar")}
            </button>
          ) : null}

          {proxima.endereco && podeRegistrarDesfecho(proxima) ? (
            <div className="flex items-center justify-between gap-2">
              <span className="text-[14px] font-medium" style={{ color: "var(--driver-muted)" }}>
                {distanciaProximaM != null
                  ? `${formatarDistancia(distanciaProximaM)} ${t("em linha reta")}`
                  : ""}
              </span>
              {proxima.fone ? (
                <a
                  href={`tel:${proxima.fone.replace(/[^\d+]/g, "")}`}
                  className={cn(ALVO_48, "gap-1.5 rounded-full border px-3 text-[14px] font-semibold")}
                  style={{
                    borderColor: "var(--driver-border-strong)",
                    color: "var(--driver-accent-ink)",
                  }}
                  aria-label={`${t("Ligar")}: ${proxima.fone}`}
                >
                  <Phone size={18} aria-hidden /> {t("Ligar")}
                </a>
              ) : null}
            </div>
          ) : null}

          <div className="flex gap-2">
            {proxima.latitude != null && proxima.longitude != null ? (
              <button
                type="button"
                className={cn(BOTAO_SECUNDARIO, "flex-1")}
                style={{
                  borderColor: "var(--driver-accent-ink)",
                  color: "var(--driver-accent-ink)",
                }}
                disabled={calculandoRota}
                onClick={() => void navegar(proxima)}
              >
                <NavigationArrow size={18} aria-hidden />
                {calculandoRota
                  ? t("Calculando…")
                  : navegacao
                    ? t("Recalcular")
                    : t("Navegar")}
              </button>
            ) : null}
            {podeOperar && !todosNoLocal ? (
              <button
                type="button"
                className={cn(BOTAO_SECUNDARIO, "flex-1")}
                style={{
                  borderColor: "var(--driver-border-strong)",
                  color: "var(--driver-text)",
                }}
                disabled={chegando}
                onClick={() => void marcarCheguei(proxima)}
              >
                <MapPin size={18} aria-hidden /> {chegando ? t("Registrando…") : t("Cheguei")}
              </button>
            ) : null}
            {proxima.latitude == null || proxima.longitude == null ? (
              proxima.endereco ? (
                <a
                  href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(proxima.endereco)}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={cn(BOTAO_SECUNDARIO, "flex-1")}
                  style={{
                    borderColor: "var(--driver-border-strong)",
                    color: "var(--driver-accent-ink)",
                  }}
                >
                  <MapPin size={18} aria-hidden /> {t("Abrir no Maps")}
                </a>
              ) : null
            ) : null}
          </div>

          {fila.length > 0 ? (
            <div
              data-testid="estado-sync"
              role="status"
              aria-live="polite"
              className="flex items-center gap-2 rounded-[14px] px-3 py-1.5"
              style={{ background: "var(--driver-warn-bg)", color: "var(--driver-warn-fg)" }}
            >
              <Clock size={16} aria-hidden className="shrink-0" />
              <p className="min-w-0 flex-1 text-[13px] leading-snug font-medium">
                {fila.length === 1
                  ? t("1 entrega salva no aparelho — enviamos quando o sinal voltar")
                  : `${fila.length} ${t("entregas salvas no aparelho — enviamos quando o sinal voltar")}`}
              </p>
              <button
                type="button"
                className="inline-flex h-11 min-h-11 shrink-0 items-center rounded-full border px-3 text-[13px] font-semibold"
                style={{
                  borderColor: "var(--driver-warn)",
                  color: "var(--driver-warn-fg)",
                }}
                onClick={() => {
                  setErroSync(null);
                  setSyncSheetAberto(true);
                }}
              >
                {t("Ver")}
              </button>
            </div>
          ) : null}
        </div>
      ) : null}

      {!mapaExpandido ? (
        <div className="flex items-center justify-end pt-0.5">
          <a
            href="https://www.openstreetmap.org/copyright"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex h-11 min-h-11 items-center text-xs"
            style={{ color: "var(--driver-subtle)" }}
          >
            © OpenStreetMap contributors
          </a>
        </div>
      ) : null}
      </>)}
    </div>
  );

  const topo = (
    <div
      ref={refTopo}
      className="pointer-events-none absolute inset-x-0 top-0 z-30 flex flex-col gap-1.5 px-3 pt-2"
      style={{ paddingTop: "max(0.5rem, env(safe-area-inset-top))" }}
      data-testid="topo-cabine"
    >
      {mapaExpandido ? (
        <>
          <div className="pointer-events-auto flex items-center gap-2">
            <div
              data-testid="progresso-cabine"
              className="flex min-h-12 min-w-0 flex-1 items-center rounded-full border px-3 text-[13px] font-bold backdrop-blur"
              style={{
                background: "color-mix(in srgb, var(--driver-surface) 92%, transparent)",
                borderColor: "var(--driver-border)",
                color: "var(--driver-text)",
              }}
            >
              <span className="truncate">
                {t("Carga")} {String(rotaAtual.carga.numero).padStart(3, "0")} ·{" "}
                {montando
                  ? t("Pronta para sair")
                  : `${paradasComDesfecho} ${t("de")} ${totalParadas}`}
              </span>
            </div>
            <button
              type="button"
              className="grid h-12 w-12 shrink-0 place-items-center rounded-full border backdrop-blur focus-visible:outline-2 focus-visible:outline-offset-2"
              style={{
                background: "color-mix(in srgb, var(--driver-surface) 92%, transparent)",
                borderColor: "var(--driver-border)",
                color: "var(--driver-text)",
                outlineColor: "var(--driver-accent-ink)",
              }}
              aria-label={t("Abrir roteiro")}
              title={t("Abrir roteiro")}
              onClick={() => setRoteiroAberto(true)}
            >
              <List size={20} aria-hidden />
            </button>
          </div>

          {navegacao ? (
            <div className="pointer-events-auto flex items-center gap-2">
              <div
                className="flex min-h-12 flex-1 items-center gap-2 rounded-full px-3 text-[13px] font-semibold"
                style={{ background: "var(--driver-accent)", color: "var(--driver-accent-fg)" }}
              >
                <NavigationArrow size={16} aria-hidden className="shrink-0" />
                <span className="tabular-nums">{formatarDistancia(navegacao.distancia_m)}</span>
                <span className="tabular-nums opacity-80">{formatarDuracao(navegacao.duracao_s)}</span>
                <button
                  type="button"
                  className="ml-auto inline-flex h-12 min-h-12 items-center rounded-full px-2 text-[13px] font-bold underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-offset-2"
                  style={{ outlineColor: "var(--driver-accent-fg)" }}
                  onClick={() => {
                    setNavegacao(null);
                    setSeguir(false);
                    setRecentrarNumero();
                  }}
                >
                  {t("Encerrar")}
                </button>
              </div>
            </div>
          ) : null}

          {!online || fila.length > 0 ? (
            <div className="pointer-events-auto flex items-center gap-2">
              <button
                type="button"
                aria-live="polite"
                className="inline-flex h-12 min-h-12 min-w-0 flex-1 items-center gap-1.5 rounded-full px-3 text-[13px] font-semibold"
                style={{ background: "var(--driver-warn-bg)", color: "var(--driver-warn-fg)" }}
                onClick={() => {
                  setErroSync(null);
                  setSyncSheetAberto(true);
                }}
              >
                <Warning size={16} aria-hidden className="shrink-0" />
                <span className="truncate">
                  {fila.length > 0
                    ? `${t("Sem sinal")} · ${fila.length} ${t("para enviar")}`
                    : t("Sem sinal")}
                </span>
              </button>
            </div>
          ) : null}
        </>
      ) : (
        <>
          <div className="pointer-events-auto flex items-center gap-2">
            <div
              data-testid="progresso-cabine"
              className="flex min-h-12 flex-1 flex-col justify-center gap-1 rounded-[16px] border px-3 py-1.5 backdrop-blur"
              style={{
                background: "color-mix(in srgb, var(--driver-surface) 92%, transparent)",
                borderColor: "var(--driver-border)",
                color: "var(--driver-text)",
              }}
            >
              <div className="flex items-baseline justify-between gap-2">
                <span className="text-[13px] font-bold">
                  {t("Carga")} {String(rotaAtual.carga.numero).padStart(3, "0")}
                </span>
                <span className="text-[13px] font-semibold tabular-nums">
                  {montando
                    ? t("Pronta para sair")
                    : `${paradasComDesfecho} ${t("de")} ${totalParadas} ${t("paradas")}`}
                </span>
              </div>
              <span
                aria-hidden
                className="block h-[5px] overflow-hidden rounded-full"
                style={{ background: "var(--driver-border)" }}
              >
                <span
                  className="block h-full rounded-full transition-[width] duration-300"
                  style={{
                    width: `${montando ? 0 : pctFeito}%`,
                    background: "var(--driver-primary)",
                  }}
                />
              </span>
              {!montando && pedidosEntregues > 0 && paradasComDesfecho < totalParadas ? (
                <span className="text-xs" style={{ color: "var(--driver-muted)" }}>
                  {pedidosEntregues === 1
                    ? t("1 pedido entregue")
                    : `${pedidosEntregues} ${t("pedidos entregues")}`}
                </span>
              ) : null}
            </div>
            <button
              type="button"
              className="grid h-12 w-12 shrink-0 place-items-center rounded-full border backdrop-blur"
              style={{
                background: "color-mix(in srgb, var(--driver-surface) 92%, transparent)",
                borderColor: "var(--driver-border)",
                color: "var(--driver-text)",
              }}
              aria-label={t("Mais opções")}
              onClick={() => setMenuAberto(true)}
            >
              <DotsThree size={24} weight="bold" aria-hidden />
            </button>
          </div>

          {navegacao ? (
            <div className="pointer-events-auto flex items-center gap-2">
              <div
                className="flex min-h-12 flex-1 items-center gap-2 rounded-full px-3 text-[13px] font-semibold"
                style={{ background: "var(--driver-accent)", color: "var(--driver-accent-fg)" }}
              >
                <NavigationArrow size={16} aria-hidden className="shrink-0" />
                <span className="tabular-nums">{formatarDistancia(navegacao.distancia_m)}</span>
                <span className="tabular-nums opacity-80">{formatarDuracao(navegacao.duracao_s)}</span>
                <button
                  type="button"
                  className="ml-auto inline-flex h-12 min-h-12 items-center rounded-full px-2 text-[13px] font-bold underline underline-offset-2"
                  onClick={() => {
                    setNavegacao(null);
                    setSeguir(false);
                    setRecentrarNumero();
                  }}
                >
                  {t("Encerrar")}
                </button>
              </div>
              <button
                type="button"
                className="inline-flex h-12 min-h-12 items-center gap-1.5 rounded-full border px-3 text-[13px] font-semibold backdrop-blur"
                style={{
                  background: "color-mix(in srgb, var(--driver-surface) 92%, transparent)",
                  borderColor: "var(--driver-border)",
                  color: "var(--driver-text)",
                }}
                onClick={() => setRoteiroAberto(true)}
              >
                <List size={16} aria-hidden /> {t("Roteiro")}
              </button>
            </div>
          ) : montando ? (
            <div className="flex items-center justify-end">
              <button
                type="button"
                className="pointer-events-auto inline-flex h-12 min-h-12 items-center gap-1.5 rounded-full border px-3 text-[13px] font-semibold backdrop-blur"
                style={{
                  background: "color-mix(in srgb, var(--driver-surface) 92%, transparent)",
                  borderColor: "var(--driver-border)",
                  color: "var(--driver-text)",
                }}
                onClick={() => setRoteiroAberto(true)}
              >
                <List size={16} aria-hidden /> {t("Roteiro")} · {totalParadas}{" "}
                {totalParadas === 1 ? t("parada") : t("paradas")}
              </button>
            </div>
          ) : (
            <div className="pointer-events-auto flex items-center gap-2">
              {!online || fila.length > 0 ? (
                <button
                  type="button"
                  aria-live="polite"
                  className="inline-flex h-12 min-h-12 min-w-0 flex-1 items-center gap-1.5 rounded-full px-3 text-[13px] font-semibold"
                  style={{ background: "var(--driver-warn-bg)", color: "var(--driver-warn-fg)" }}
                  onClick={() => {
                    setErroSync(null);
                    setSyncSheetAberto(true);
                  }}
                >
                  <Warning size={16} aria-hidden className="shrink-0" />
                  <span className="truncate">
                    {fila.length > 0
                      ? `${t("Sem sinal")} · ${fila.length} ${t("para enviar")}`
                      : t("Sem sinal")}
                  </span>
                </button>
              ) : (
                <span className="flex-1" />
              )}
              {emRota ? (
                !online || fila.length > 0 ? (
                  <button
                    type="button"
                    aria-label={rastreando ? t("Rastreio ligado") : t("Rastreio pausado")}
                    className="grid h-12 w-12 shrink-0 place-items-center rounded-full border"
                    style={{
                      background: "var(--driver-surface)",
                      borderColor: rastreando ? "var(--driver-primary)" : "var(--driver-border-strong)",
                      color: rastreando ? "var(--driver-ok-text)" : "var(--driver-muted)",
                    }}
                    onClick={() => {
                      setConfirmandoPausa(false);
                      setRastreioSheetAberto(true);
                    }}
                  >
                    <ShieldCheck size={20} aria-hidden />
                  </button>
                ) : (
                  <button
                    type="button"
                    className="inline-flex h-12 min-h-12 items-center gap-1.5 rounded-full border px-3 text-[13px] font-semibold backdrop-blur"
                    style={{
                      background: rastreando
                        ? "var(--driver-ok-bg)"
                        : "color-mix(in srgb, var(--driver-surface) 92%, transparent)",
                      borderColor: "var(--driver-border)",
                      color: rastreando ? "var(--driver-ok-text)" : "var(--driver-muted)",
                    }}
                    onClick={() => {
                      setConfirmandoPausa(false);
                      setRastreioSheetAberto(true);
                    }}
                  >
                    <ShieldCheck size={16} aria-hidden />
                    {rastreando ? t("Rastreio ligado") : t("Rastreio pausado")}
                  </button>
                )
              ) : null}
              <button
                type="button"
                className="inline-flex h-12 min-h-12 shrink-0 items-center gap-1.5 rounded-full border px-3 text-[13px] font-semibold backdrop-blur"
                style={{
                  background: "color-mix(in srgb, var(--driver-surface) 92%, transparent)",
                  borderColor: "var(--driver-border)",
                  color: "var(--driver-text)",
                }}
                onClick={() => setRoteiroAberto(true)}
              >
                <List size={16} aria-hidden /> {t("Roteiro")}
              </button>
            </div>
          )}
        </>
      )}

      {versaoNova ? (
        <div
          role="alert"
          data-testid="banner-rota-nova"
          className="pointer-events-auto rounded-[16px] border p-3"
          style={{
            background: "var(--driver-accent-soft)",
            borderColor: "var(--driver-accent)",
            color: "var(--driver-text)",
          }}
        >
          <p className="text-[15px] font-bold">{t("Rota atualizada pelo escritório")}</p>
          <p className="mt-0.5 text-[13px] leading-snug" style={{ color: "var(--driver-muted)" }}>
            {t("A ordem das paradas mudou. Atualize antes de seguir.")}
          </p>
          <div className="mt-2 flex gap-2">
            <button
              type="button"
              className="inline-flex h-12 min-h-12 flex-1 items-center justify-center rounded-[14px] px-3 text-[14px] font-semibold"
              style={{ background: "var(--driver-accent)", color: "var(--driver-accent-fg)" }}
              onClick={() => void aplicarVersao()}
            >
              {t("Atualizar rota")}
            </button>
            <button
              type="button"
              className="inline-flex h-12 min-h-12 flex-1 items-center justify-center rounded-[14px] border px-3 text-[14px] font-semibold"
              style={{
                borderColor: "var(--driver-accent-ink)",
                color: "var(--driver-accent-ink)",
              }}
              onClick={() => setVerMudancasAberto(true)}
            >
              {t("Ver mudanças")}
            </button>
          </div>
        </div>
      ) : null}

      {avisoAtualizacao ? (
        <div
          role="status"
          className="pointer-events-auto rounded-[14px] border px-3 py-2 text-[13px] font-medium"
          style={{
            background: "var(--driver-warn-bg)",
            borderColor: "var(--driver-warn)",
            color: "var(--driver-warn-fg)",
          }}
        >
          {avisoAtualizacao}
        </div>
      ) : null}
    </div>
  );

  // ─── T3 · foco da parada — substitui o Dialog central ─────────────────────
  const telaDaParada = paradaFocoAtual ? (
    <section
      aria-label={`${t("Parada")} ${ordemDoFoco} ${t("de")} ${totalParadas}`}
      className="fixed inset-0 z-[60] flex flex-col"
      style={{ background: "var(--driver-bg)", color: "var(--driver-text)" }}
      data-testid="tela-parada"
    >
      <header
        className="flex shrink-0 items-center gap-2 border-b px-3 py-2"
        style={{ borderColor: "var(--driver-border)", paddingTop: "max(0.5rem, env(safe-area-inset-top))" }}
      >
        <button
          type="button"
          onClick={() => setParadaFoco(null)}
          aria-label={t("Voltar")}
          className="grid h-12 w-12 shrink-0 place-items-center rounded-full border"
          style={{ borderColor: "var(--driver-border-strong)", color: "var(--driver-text)" }}
        >
          <CaretLeft size={22} aria-hidden />
        </button>
        <h1 className="min-w-0 flex-1 text-center text-[16px] font-bold">
          {t("Parada")} {ordemDoFoco} {t("de")} {totalParadas}
        </h1>
        {paradaFocoAtual.fone ? (
          <a
            href={`tel:${paradaFocoAtual.fone.replace(/[^\d+]/g, "")}`}
            aria-label={`${t("Ligar")}: ${paradaFocoAtual.fone}`}
            className="grid h-12 w-12 shrink-0 place-items-center rounded-full border"
            style={{
              borderColor: "var(--driver-accent-ink)",
              color: "var(--driver-accent-ink)",
            }}
          >
            <Phone size={20} aria-hidden />
          </a>
        ) : null}
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-4">
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="min-w-0 flex-1 text-[24px] leading-[1.15] font-bold">
              {paradaFocoAtual.cliente}
            </h2>
            {paradaFocoAtual.pedidos.length > 1 ? (
              <span
                className="inline-flex min-h-7 items-center rounded-full px-2.5 text-[13px] font-semibold"
                style={{ background: "var(--driver-surface-elevated)", color: "var(--driver-text)" }}
              >
                {paradaFocoAtual.pedidos.length} {t("pedidos")}
              </span>
            ) : null}
          </div>

          {paradaFocoAtual.endereco ? (
            <p className="flex items-start gap-2 text-[17px] leading-snug font-medium">
              <MapPin size={20} aria-hidden className="mt-0.5 shrink-0" style={{ color: "var(--driver-accent-ink)" }} />
              <span>{paradaFocoAtual.endereco}</span>
            </p>
          ) : (
            <p className="text-[16px]" style={{ color: "var(--driver-warn-fg)" }}>
              {t("Endereço incompleto")}
            </p>
          )}

          <div className="flex flex-wrap gap-1.5">
            {situacaoDoNumero(
              paradaFocoAtual.numero,
              paradaFocoAtual.logradouro ?? paradaFocoAtual.endereco,
            ) === "km" ? (
              <span
                className="inline-flex min-h-8 items-center gap-1.5 rounded-full px-2.5 text-[13px] font-semibold"
                style={{ background: "var(--driver-surface-elevated)", color: "var(--driver-text)" }}
              >
                <MapPin size={15} aria-hidden /> {t("Marco de km")}
              </span>
            ) : null}
            {!pinoEhDaPorta(paradaFocoAtual) &&
            situacaoDoNumero(
              paradaFocoAtual.numero,
              paradaFocoAtual.logradouro ?? paradaFocoAtual.endereco,
            ) === "sem_numero" ? (
              <span
                className="inline-flex min-h-8 items-center gap-1.5 rounded-full px-2.5 text-[13px] font-semibold"
                style={{ background: "var(--driver-warn-bg)", color: "var(--driver-warn-fg)" }}
              >
                <Warning size={15} aria-hidden /> {t("Sem número — o pino pode não ser a porta")}
              </span>
            ) : null}
          </div>

          {paradaFocoAtual.entrada ? (
            <div
              data-testid="caixa-entrada"
              className="rounded-[14px] border p-3"
              style={{
                background: "var(--driver-ok-bg)",
                borderColor: "var(--driver-ok-text)",
                color: "var(--driver-ok-text)",
              }}
            >
              <p className="flex items-center gap-1.5 text-[15px] font-bold">
                <MapPin size={16} aria-hidden />
                {paradaFocoAtual.entrada.referencia
                  ? `${t("Entrada marcada")}: ${paradaFocoAtual.entrada.referencia}`
                  : t("Entrada marcada")}
              </p>
              <p className="mt-0.5 text-[13px] leading-snug">
                {paradaFocoAtual.entrada.confirmada_em
                  ? t("Confirmada nesta entrega.")
                  : paradaFocoAtual.entrada.confirmacoes > 0
                    ? `${paradaFocoAtual.entrada.confirmacoes} ${
                        paradaFocoAtual.entrada.confirmacoes === 1
                          ? t("entrega já confirmou este ponto.")
                          : t("entregas já confirmaram este ponto.")
                      }`
                    : t("Ainda não confirmada por quem entregou.")}
              </p>
              {podeOperar &&
              paradaFocoAtual.destination_id &&
              !paradaFocoAtual.entrada.confirmada_em ? (
                <button
                  type="button"
                  className="mt-2 inline-flex h-11 min-h-11 items-center gap-1.5 rounded-[14px] border px-3 text-[14px] font-semibold"
                  style={{
                    borderColor: "var(--driver-ok-text)",
                    color: "var(--driver-ok-text)",
                  }}
                  disabled={confirmandoEntrada}
                  onClick={() => void confirmarEntrada(paradaFocoAtual)}
                >
                  <MapPin size={16} aria-hidden />
                  {confirmandoEntrada ? t("Confirmando…") : t("É aqui")}
                </button>
              ) : null}
            </div>
          ) : null}

          {(paradaFocoAtual.itens?.length ?? 0) > 0 ? (
            <div>
              <p
                className="mb-1 text-xs font-semibold tracking-[0.1em] uppercase"
                style={{ color: "var(--driver-muted)" }}
              >
                {t("O que levar")}
              </p>
              <ul
                className="divide-y rounded-[14px] border"
                style={{ borderColor: "var(--driver-border)", background: "var(--driver-surface)" }}
              >
                {(paradaFocoAtual.itens ?? []).map((it, idx) => (
                  <li
                    key={`${it.codigo}-${idx}`}
                    className="flex items-baseline gap-2 px-3 py-2 text-[16px] leading-snug"
                    style={{ borderColor: "var(--driver-border)" }}
                  >
                    <span className="shrink-0 font-bold tabular-nums">{it.quantidade}×</span>
                    <span className="min-w-0 flex-1">{it.nome}</span>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          <div>
            <p
              className="mb-1 text-xs font-semibold tracking-[0.1em] uppercase"
              style={{ color: "var(--driver-muted)" }}
            >
              {t("Pedidos desta parada")}
            </p>
            <ul
              className="divide-y rounded-[14px] border"
              style={{ borderColor: "var(--driver-border)", background: "var(--driver-surface)" }}
            >
              {paradaFocoAtual.pedidos.map((pedido) => {
                const status = statusDe(pedido);
                const pendente = estaPendente(status);
                const editavel = podeOperar && paradaFocoAtual.chave === proxima?.chave && emRota;
                const marcado = selecionados.has(pedido.order_id);
                const motivoPedido =
                  motivosLocais[pedido.order_id] ?? (status === "devolvido" ? "outro" : null);
                return (
                  <li key={pedido.order_id} style={{ borderColor: "var(--driver-border)" }}>
                    <label className="relative flex min-h-12 items-center gap-3 px-3 py-2">
                      {pendente && editavel ? (
                        <>
                          <input
                            type="checkbox"
                            className="peer absolute inset-0 h-full w-full cursor-pointer opacity-0"
                            checked={marcado}
                            disabled={registrando}
                            onChange={(e) => {
                              setSelecionados((atual) => {
                                const novo = new Set(atual);
                                if (e.target.checked) novo.add(pedido.order_id);
                                else novo.delete(pedido.order_id);
                                return novo;
                              });
                            }}
                          />
                          <span
                            aria-hidden
                            className="grid h-[26px] w-[26px] shrink-0 place-items-center rounded-md border-2 peer-focus-visible:ring-2 peer-focus-visible:ring-offset-2"
                            style={{
                              borderColor: marcado ? "var(--driver-primary)" : "var(--driver-border-strong)",
                              background: marcado ? "var(--driver-primary)" : "var(--driver-surface)",
                              color: "var(--driver-primary-fg)",
                            }}
                          >
                            {marcado ? <Check size={16} weight="bold" /> : null}
                          </span>
                        </>
                      ) : (
                        <span
                          aria-hidden
                          className="grid h-[26px] w-[26px] shrink-0 place-items-center rounded-full"
                          style={{
                            background:
                              status === "entregue"
                                ? "var(--driver-ok-bg)"
                                : status === "devolvido"
                                  ? "var(--driver-danger-bg)"
                                  : "var(--driver-surface-elevated)",
                            color:
                              status === "entregue"
                                ? "var(--driver-ok-text)"
                                : status === "devolvido"
                                  ? "var(--driver-danger-ink)"
                                  : "var(--driver-muted)",
                          }}
                        >
                          {status === "entregue" ? (
                            <Check size={15} aria-hidden />
                          ) : status === "devolvido" ? (
                            <X size={15} aria-hidden />
                          ) : (
                            <Clock size={14} aria-hidden />
                          )}
                        </span>
                      )}
                      <span className="min-w-0 flex-1">
                        <span className="block text-[15px] font-semibold tabular-nums">
                          {numeroDoPedido(pedido.numero)}
                        </span>
                        <span className="block text-[13px]" style={{ color: "var(--driver-muted)" }}>
                          {statusHumano(status, t, motivoPedido)}
                        </span>
                      </span>
                    </label>
                  </li>
                );
              })}
            </ul>
          </div>

          {erroRegistro ? (
            <div
              role="alert"
              className="rounded-[14px] border px-3 py-2 text-[14px] font-medium"
              style={{
                background: "var(--driver-danger-bg)",
                borderColor: "var(--driver-danger-ink)",
                color: "var(--driver-danger-ink)",
              }}
            >
              {t("Não foi possível registrar")}: {erroRegistro}
            </div>
          ) : null}
        </div>
      </div>

      <footer
        className="shrink-0 space-y-2 border-t px-4 pt-3"
        style={{
          borderColor: "var(--driver-border)",
          background: "var(--driver-surface)",
          paddingBottom: "max(0.75rem, env(safe-area-inset-bottom))",
        }}
      >
        {podeOperar && paradaFocoAtual.chave === proxima?.chave && emRota ? (
          <>
            <button
              type="button"
              className={BOTAO_PRIMARIO}
              style={{ background: "var(--driver-primary)", color: "var(--driver-primary-fg)" }}
              disabled={registrando || selecionados.size === 0}
              aria-busy={registrando}
              onClick={() => {
                const ids = paradaFocoAtual.pedidos
                  .filter((x) => selecionados.has(x.order_id))
                  .map((x) => x.order_id);
                void registrarEntrega(paradaFocoAtual, ids);
              }}
            >
              {registrando ? (
                <>
                  <Spinner /> {t("Registrando…")}
                </>
              ) : (
                <>
                  <Check size={20} aria-hidden />{" "}
                  {selecionados.size > 1
                    ? `${t("Entregar os")} ${selecionados.size} ${t("pedidos")}`
                    : t("Entregar")}
                </>
              )}
            </button>
            <button
              type="button"
              className={cn(BOTAO_SECUNDARIO, "w-full")}
              style={{
                borderColor: "var(--driver-danger-ink)",
                color: "var(--driver-danger-ink)",
              }}
              disabled={registrando}
              onClick={() => {
                setErroDevolucao(null);
                setMotivoAberto(true);
              }}
            >
              {t("Não entreguei")}
            </button>
          </>
        ) : (
          <button
            type="button"
            className={cn(BOTAO_SECUNDARIO, "w-full")}
            style={{
              borderColor: "var(--driver-border-strong)",
              color: "var(--driver-text)",
            }}
            onClick={() => setParadaFoco(null)}
          >
            <CaretLeft size={18} aria-hidden /> {t("Voltar ao roteiro")}
          </button>
        )}
      </footer>
    </section>
  ) : null;

  return (
    <div
      className={cn(
        "relative overflow-hidden",
        // O modo gestor (não-imersivo) vive num `sticky z-10`: isso cria um
        // contexto de empilhamento próprio. A T3 é portal para o `body` para o
        // `fixed z-[60]` ficar acima da sidebar/TopBar da casca (o `z-10` do
        // ancestral não deixaria o filho vencer o `z-30` da Sidebar).
        imersivo
          ? "h-full w-full"
          : "mx-auto h-[80dvh] min-h-[640px] w-full max-w-xl rounded-2xl border lg:sticky lg:top-0 lg:z-10",
      )}
      style={{ background: "var(--driver-bg)", color: "var(--driver-text)" }}
      data-testid="cabine-motorista"
    >
      <p role="status" aria-live="polite" className="sr-only" data-testid="anuncio-mapa">
        {anuncioMapa}
      </p>
      <div aria-hidden={paradaFocoAtual ? true : undefined} className="absolute inset-0">
        <div className="absolute inset-0">{mapa("100%", true)}</div>

        {topo}

        <div
          className="pointer-events-none absolute inset-x-0 z-20 mx-auto flex w-full max-w-xl flex-col gap-2 px-3"
          style={{ bottom: alturaCartao + 12 }}
        >
          <div className="pointer-events-auto flex flex-wrap items-center gap-2">
            <button
              type="button"
              className="inline-flex h-12 min-h-12 items-center gap-1.5 rounded-full border px-3 text-[13px] font-semibold shadow-md backdrop-blur focus-visible:outline-2 focus-visible:outline-offset-2"
              style={{
                background: "color-mix(in srgb, var(--driver-surface) 92%, transparent)",
                borderColor: "var(--driver-border)",
                color: "var(--driver-text)",
                outlineColor: "var(--driver-accent-ink)",
              }}
              onClick={verRotaInteira}
            >
              <MapPin size={16} aria-hidden /> {t("Ver rota inteira")}
            </button>
            <button
              type="button"
              aria-pressed={seguir}
              title={t("Ver ruas: centralizar no motorista ou na próxima parada")}
              className="inline-flex h-12 min-h-12 items-center gap-1.5 rounded-full border px-3 text-[13px] font-semibold shadow-md backdrop-blur focus-visible:outline-2 focus-visible:outline-offset-2"
              style={{
                background: seguir
                  ? "var(--driver-accent)"
                  : "color-mix(in srgb, var(--driver-surface) 92%, transparent)",
                borderColor: seguir ? "var(--driver-accent)" : "var(--driver-border)",
                color: seguir ? "var(--driver-accent-fg)" : "var(--driver-text)",
                outlineColor: "var(--driver-accent-ink)",
              }}
              onClick={verRuas}
            >
              <Crosshair size={16} weight={seguir ? "fill" : "regular"} aria-hidden />{" "}
              {t("Ver ruas")}
            </button>
          </div>
          {mapaExpandido ? (
            <div className="pointer-events-auto self-end">
              <a
                href="https://www.openstreetmap.org/copyright"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex min-h-11 items-center rounded-full border px-3 text-xs font-medium shadow-md backdrop-blur focus-visible:outline-2 focus-visible:outline-offset-2"
                style={{
                  background: "color-mix(in srgb, var(--driver-surface) 92%, transparent)",
                  borderColor: "var(--driver-border)",
                  color: "var(--driver-subtle)",
                  outlineColor: "var(--driver-accent-ink)",
                }}
              >
                © OpenStreetMap contributors
              </a>
            </div>
          ) : null}
        </div>

        <div className="absolute inset-x-0 bottom-0 z-20 mx-auto w-full max-w-xl">
          {cartaoDeRepouso}
        </div>
      </div>

      {telaDaParada && typeof document !== "undefined"
        ? createPortal(telaDaParada, document.body)
        : null}

      <BottomSheet
        aberto={motivoAberto && paradaFocoAtual !== null}
        aoFechar={() => !registrando && setMotivoAberto(false)}
        titulo={t("O que aconteceu?")}
        descricao={
          paradaFocoAtual
            ? `${paradaFocoAtual.pedidos.length} ${
                paradaFocoAtual.pedidos.length === 1 ? t("pedido vai ficar") : t("pedidos vão ficar")
              } ${t("como não entregues.")}`
            : undefined
        }
        testId="sheet-nao-entregue"
        rodape={
          <>
            {erroDevolucao ? (
              <p
                role="alert"
                className="rounded-[14px] border px-3 py-2 text-[14px] font-medium"
                style={{
                  background: "var(--driver-danger-bg)",
                  borderColor: "var(--driver-danger-ink)",
                  color: "var(--driver-danger-ink)",
                }}
              >
                {t("Não foi possível registrar")}: {erroDevolucao}
              </p>
            ) : null}
            <button
              type="button"
              className={BOTAO_PRIMARIO}
              style={{ background: "var(--driver-danger)", color: "var(--driver-danger-fg)" }}
              disabled={registrando}
              aria-busy={registrando}
              onClick={() => {
                if (paradaFocoAtual) void registrarNaoEntregue(paradaFocoAtual);
              }}
            >
              {registrando ? (
                <>
                  <Spinner /> {t("Registrando…")}
                </>
              ) : (
                <>{t("Registrar não entregue")}</>
              )}
            </button>
            <button
              type="button"
              className={cn(BOTAO_SECUNDARIO, "w-full")}
              style={{ borderColor: "transparent", color: "var(--driver-muted)" }}
              disabled={registrando}
              onClick={() => setMotivoAberto(false)}
            >
              {t("Cancelar")}
            </button>
          </>
        }
      >
        <fieldset className="space-y-1.5" disabled={registrando}>
          <legend className="sr-only">{t("Motivo")}</legend>
          {MOTIVOS_DEVOLUCAO.map((m) => {
            const ativo = motivo === m;
            return (
              <label
                key={m}
                className="relative flex min-h-12 cursor-pointer items-center gap-3 rounded-[14px] border px-3 py-2 text-[16px] font-medium"
                style={{
                  borderColor: ativo ? "var(--driver-danger-ink)" : "var(--driver-border)",
                  background: ativo ? "var(--driver-danger-bg)" : "var(--driver-surface)",
                  color: "var(--driver-text)",
                }}
              >
                <input
                  type="radio"
                  name="motivo-nao-entregue"
                  className="peer absolute inset-0 h-full w-full cursor-pointer opacity-0"
                  checked={ativo}
                  onChange={() => setMotivo(m)}
                />
                <span
                  aria-hidden
                  className="grid h-[22px] w-[22px] shrink-0 place-items-center rounded-full border-2 peer-focus-visible:ring-2 peer-focus-visible:ring-offset-2"
                  style={{
                    borderColor: ativo ? "var(--driver-danger-ink)" : "var(--driver-border-strong)",
                  }}
                >
                  {ativo ? (
                    <span
                      className="h-2.5 w-2.5 rounded-full"
                      style={{ background: "var(--driver-danger-ink)" }}
                    />
                  ) : null}
                </span>
                {t(ROTULO_MOTIVO_DEVOLUCAO[m])}
              </label>
            );
          })}
        </fieldset>
      </BottomSheet>

      <BottomSheet
        aberto={roteiroAberto}
        aoFechar={() => setRoteiroAberto(false)}
        titulo={t("Roteiro")}
        descricao={`${totalParadas} ${totalParadas === 1 ? t("parada") : t("paradas")}`}
        larguraAltura="h-[86dvh]"
        testId="sheet-roteiro"
      >
        <div className="flex flex-wrap gap-2 pb-3">
          {(
            [
              ["todas", `${t("Todas")} ${totalParadas}`],
              ["faltam", `${t("Faltam")} ${pendentes.length}`],
              [
                "feitas",
                `${t("Feitas")} ${rotaAtual.paradas.filter((p) => paradaResolvida(p)).length}`,
              ],
            ] as const
          ).map(([chave, rotulo]) => {
            const ativo = filtroRoteiro === chave;
            return (
              <button
                key={chave}
                type="button"
                aria-pressed={ativo}
                onClick={() => setFiltroRoteiro(chave)}
                className="inline-flex h-11 min-h-11 items-center rounded-full border px-3 text-[14px] font-semibold"
                style={{
                  background: ativo ? "var(--driver-accent)" : "var(--driver-surface)",
                  borderColor: ativo ? "var(--driver-accent)" : "var(--driver-border-strong)",
                  color: ativo ? "var(--driver-accent-fg)" : "var(--driver-text)",
                }}
              >
                {rotulo}
              </button>
            );
          })}
        </div>
        <ol className="divide-y" style={{ borderColor: "var(--driver-border)" }}>
          {rotaAtual.paradas
            .map((p, indice) => ({ p, indice }))
            .sort((a, b) => {
              const ra = paradaResolvida(a.p) ? 1 : 0;
              const rb = paradaResolvida(b.p) ? 1 : 0;
              return ra - rb || a.indice - b.indice;
            })
            .filter(({ p }) => {
              if (filtroRoteiro === "faltam") return !paradaResolvida(p);
              if (filtroRoteiro === "feitas") return paradaResolvida(p);
              return true;
            })
            .map(({ p, indice }) => {
              const sts = p.pedidos.map((x) => statusDe(x));
              const resolvida = paradaResolvida(p);
              const comProblema = sts.includes("devolvido");
              const atual = p.chave === proxima?.chave;
              const itensCount = p.itens?.length ?? 0;
              const volumes = (p.itens ?? []).reduce((s, it) => s + (it.quantidade || 0), 0);
              const cidade = cidadeDoEndereco(p.endereco);
              const motivoPedido = p.pedidos.map((x) => motivosLocais[x.order_id]).find(Boolean);
              const rotuloEstado = atual
                ? t("Agora")
                : resolvida
                  ? comProblema
                    ? statusHumano("devolvido", t, motivoPedido ?? null)
                    : t("Entregue")
                  : t("Na fila");
              return (
                <li key={p.chave} style={{ borderColor: "var(--driver-border)" }}>
                  <button
                    type="button"
                    onClick={() => {
                      setRoteiroAberto(false);
                      abrirParada(p.chave);
                    }}
                    className="flex min-h-[72px] w-full items-center gap-3 px-1 py-2 text-left"
                    style={{
                      background: atual ? "var(--driver-accent-soft)" : "transparent",
                      borderLeft: atual ? "4px solid var(--driver-accent)" : "4px solid transparent",
                    }}
                  >
                    <span
                      aria-hidden
                      className="grid h-[34px] w-[34px] shrink-0 place-items-center rounded-full text-[13px] font-bold tabular-nums"
                      style={{
                        background: resolvida
                          ? comProblema
                            ? "var(--driver-danger-bg)"
                            : "var(--driver-ok-bg)"
                          : atual
                            ? "var(--driver-accent)"
                            : "var(--driver-surface-elevated)",
                        color: resolvida
                          ? comProblema
                            ? "var(--driver-danger-ink)"
                            : "var(--driver-ok-text)"
                          : atual
                            ? "var(--driver-accent-fg)"
                            : "var(--driver-text)",
                      }}
                    >
                      {resolvida ? (
                        comProblema ? (
                          "!"
                        ) : (
                          <Check size={17} aria-hidden />
                        )
                      ) : (
                        indice + 1
                      )}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="line-clamp-2 text-[16px] leading-[1.2] font-semibold">
                        {p.cliente}
                      </span>
                      <span
                        className="mt-0.5 block text-[13px]"
                        style={{ color: "var(--driver-muted)" }}
                      >
                        {[cidade, `${itensCount} ${itensCount === 1 ? t("item") : t("itens")}`, `${volumes} ${t("volumes")}`]
                          .filter(Boolean)
                          .join(" · ")}
                      </span>
                    </span>
                    <span
                      className="flex shrink-0 items-center gap-1 text-[12px] font-semibold"
                      style={{
                        color: comProblema
                          ? "var(--driver-danger-ink)"
                          : resolvida
                            ? "var(--driver-ok-text)"
                            : atual
                              ? "var(--driver-accent-ink)"
                              : "var(--driver-muted)",
                      }}
                    >
                      {rotuloEstado}
                      <CaretRight size={14} aria-hidden />
                    </span>
                  </button>
                </li>
              );
            })}
        </ol>
      </BottomSheet>

      <BottomSheet
        aberto={rastreioSheetAberto}
        aoFechar={() => {
          setConfirmandoPausa(false);
          setRastreioSheetAberto(false);
        }}
        titulo={rastreando ? t("Rastreio ligado") : t("Rastreio pausado")}
        testId="sheet-rastreio"
        rodape={
          rastreando ? (
            confirmandoPausa ? (
              <>
                <p className="text-[15px] font-semibold">{t("Pausar o rastreio agora?")}</p>
                <button
                  type="button"
                  className={BOTAO_PRIMARIO}
                  style={{ background: "var(--driver-danger)", color: "var(--driver-danger-fg)" }}
                  onClick={pausarRastreio}
                >
                  {t("Pausar rastreio")}
                </button>
                <button
                  type="button"
                  className={cn(BOTAO_SECUNDARIO, "w-full")}
                  style={{ borderColor: "var(--driver-border-strong)", color: "var(--driver-text)" }}
                  onClick={() => setConfirmandoPausa(false)}
                >
                  {t("Manter ligado")}
                </button>
              </>
            ) : (
              <button
                type="button"
                className={cn(BOTAO_SECUNDARIO, "w-full")}
                style={{ borderColor: "var(--driver-danger-ink)", color: "var(--driver-danger-ink)" }}
                onClick={() => setConfirmandoPausa(true)}
              >
                {t("Pausar rastreio")}
              </button>
            )
          ) : (
            <button
              type="button"
              className={BOTAO_PRIMARIO}
              style={{ background: "var(--driver-primary)", color: "var(--driver-primary-fg)" }}
              onClick={retomarRastreio}
            >
              {t("Retomar rastreio")}
            </button>
          )
        }
      >
        <div className="space-y-2 pb-2 text-[15px] leading-snug" style={{ color: "var(--driver-muted)" }}>
          <p>
            {t("O escritório vê sua localização enquanto a carga está na rua. Você pode pausar.")}
          </p>
          <p className="text-[13px]">
            {t("Publicamos apenas latitude, longitude e precisão durante a rota (a cada 15 s ou meia quadra). Nada em segundo plano.")}
          </p>
        </div>
      </BottomSheet>

      <BottomSheet
        aberto={syncSheetAberto}
        aoFechar={() => setSyncSheetAberto(false)}
        titulo={t("Entregas para enviar")}
        descricao={
          fila.length === 0
            ? t("Tudo enviado.")
            : fila.length === 1
              ? t("1 entrega salva no aparelho.")
              : `${fila.length} ${t("entregas salvas no aparelho.")}`
        }
        testId="sheet-sync"
        rodape={
          <>
            {erroSync ? (
              <p role="alert" className="text-[14px] font-medium" style={{ color: "var(--driver-danger-ink)" }}>
                {erroSync}
              </p>
            ) : null}
            {fila.length > 0 ? (
              <button
                type="button"
                className={BOTAO_PRIMARIO}
                style={{
                  background: "var(--driver-accent)",
                  color: "var(--driver-accent-fg)",
                }}
                disabled={sincronizando}
                aria-busy={sincronizando}
                onClick={() => void sincronizar()}
              >
                {sincronizando ? (
                  <>
                    <Spinner /> {t("Enviando…")}
                  </>
                ) : (
                  <>
                    <ArrowsClockwise size={19} aria-hidden /> {t("Enviar agora")}
                  </>
                )}
              </button>
            ) : (
              <button
                type="button"
                className={cn(BOTAO_SECUNDARIO, "w-full")}
                style={{ borderColor: "var(--driver-border-strong)", color: "var(--driver-text)" }}
                onClick={() => setSyncSheetAberto(false)}
              >
                {t("Fechar")}
              </button>
            )}
          </>
        }
      >
        {fila.length === 0 ? (
          <p className="pb-2 text-[15px]" style={{ color: "var(--driver-muted)" }}>
            {t("Nada pendente — tudo enviado.")}
          </p>
        ) : (
          <ul className="space-y-2 pb-2">
            {fila.map((item) => {
              const parada = rotaAtual.paradas.find((p) => p.pedidos.some((x) => x.order_id === item.orderId));
              const pedido = parada?.pedidos.find((x) => x.order_id === item.orderId);
              return (
                <li
                  key={item.id}
                  className="rounded-[14px] border px-3 py-2"
                  style={{ borderColor: "var(--driver-border)", background: "var(--driver-surface-elevated)" }}
                >
                  <p className="text-[15px] font-semibold">{parada?.cliente ?? item.orderId}</p>
                  <p className="text-[13px]" style={{ color: "var(--driver-muted)" }}>
                    {pedido ? numeroDoPedido(pedido.numero) : item.orderId} ·{" "}
                    {statusHumano(item.status, t, item.motivo)} · {horaDe(item.ocorrido_em, tagDoIdioma) ?? ""}
                  </p>
                </li>
              );
            })}
          </ul>
        )}
      </BottomSheet>

      <BottomSheet
        aberto={menuAberto}
        aoFechar={() => setMenuAberto(false)}
        titulo={t("Mais opções")}
        testId="sheet-menu"
      >
        <div className="space-y-1.5 pb-2">
          <button
            type="button"
            className={cn(BOTAO_SECUNDARIO, "w-full justify-start")}
            style={{ borderColor: "var(--driver-border-strong)", color: "var(--driver-text)" }}
            onClick={() => {
              setMenuAberto(false);
              setCargasLiberadas(null);
              setTrocarAberto(true);
            }}
          >
            <Truck size={19} aria-hidden /> {t("Trocar carga")}
          </button>
          {podeOperar ? (
            <button
              type="button"
              className={cn(BOTAO_SECUNDARIO, "w-full justify-start")}
              style={{ borderColor: "var(--driver-border-strong)", color: "var(--driver-text)" }}
              onClick={() => {
                setMenuAberto(false);
                setProposta(null);
                setReordenarAberto(true);
              }}
            >
              <ArrowsClockwise size={19} aria-hidden /> {t("Reordenar paradas")}
            </button>
          ) : null}
          <button
            type="button"
            className={cn(BOTAO_SECUNDARIO, "w-full justify-start")}
            style={{ borderColor: "var(--driver-border-strong)", color: "var(--driver-text)" }}
            onClick={() => {
              setMenuAberto(false);
              void centralizarEmMim();
            }}
          >
            <Crosshair size={19} aria-hidden /> {t("Centralizar em mim")}
          </button>
          <button
            type="button"
            className={cn(BOTAO_SECUNDARIO, "w-full justify-start")}
            style={{ borderColor: "var(--driver-border-strong)", color: "var(--driver-text)" }}
            onClick={() => {
              setMenuAberto(false);
              setAjudaAberta(true);
            }}
          >
            <Question size={19} aria-hidden /> {t("Ajuda")}
          </button>
          <form action="/api/auth/signout" method="post">
            <button
              type="submit"
              className={cn(BOTAO_SECUNDARIO, "w-full justify-start")}
              style={{ borderColor: "var(--driver-border-strong)", color: "var(--driver-muted)" }}
            >
              <SignOut size={19} aria-hidden /> {t("Sair")}
            </button>
          </form>
        </div>
      </BottomSheet>

      <BottomSheet
        aberto={trocarAberto}
        aoFechar={() => setTrocarAberto(false)}
        titulo={t("Trocar carga")}
        descricao={t("Escolha o romaneio que você está entregando agora.")}
        testId="sheet-trocar-carga"
      >
        {cargasLiberadas === null ? (
          <p className="py-6 text-center text-[15px]" style={{ color: "var(--driver-muted)" }}>
            {t("Carregando cargas…")}
          </p>
        ) : cargasLiberadas.length === 0 ? (
          <p className="py-6 text-center text-[15px]" style={{ color: "var(--driver-muted)" }}>
            {t("Nenhuma outra carga liberada agora.")}
          </p>
        ) : (
          <ul className="space-y-2 pb-2">
            {cargasLiberadas.map((c) => {
              const atual = c.id === cargaId;
              const tripulacao = [c.placa, c.motorista_nome].filter(Boolean).join(" · ");
              return (
                <li key={c.id}>
                  <button
                    type="button"
                    disabled={atual}
                    onClick={() => {
                      setTrocarAberto(false);
                      router.push(`/app/expedicao/${c.id}/motorista`);
                    }}
                    className="flex min-h-12 w-full items-center gap-3 rounded-[14px] border px-3 py-2 text-left"
                    style={{
                      borderColor: atual ? "var(--driver-accent-ink)" : "var(--driver-border)",
                      background: atual ? "var(--driver-accent-soft)" : "var(--driver-surface)",
                    }}
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block text-[15px] font-semibold">
                        {numeroDaCarga(c.numero)}
                      </span>
                      <span className="block text-[13px]" style={{ color: "var(--driver-muted)" }}>
                        {tripulacao || t("Sem veículo ou motorista definido")}
                      </span>
                    </span>
                    <span className="shrink-0 text-[13px] font-semibold" style={{ color: "var(--driver-muted)" }}>
                      {atual ? t("Atual") : c.status === "em_rota" ? t("Na rua") : t("Pronta para sair")}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </BottomSheet>

      <BottomSheet
        aberto={reordenarAberto}
        aoFechar={() => {
          if (organizando) return;
          setProposta(null);
          setReordenarAberto(false);
        }}
        titulo={proposta ? propostaModo === "tsp" ? t("Ordenar pelas ruas?") : t("Ordenar por distância?") : t("Reordenar paradas")}
        descricao={
          proposta
            ? `${proposta.ordem.length} ${t("paradas")} · ${formatarDistancia(proposta.distancia_m)} · ${formatarDuracao(proposta.duracao_total_s)}${proposta.ruas ? "" : ` — ${t("aproximada: o serviço de ruas está fora do ar")}`}`
            : t("A nova ordem aparece para você conferir antes de valer.")
        }
        testId="sheet-reordenar"
        rodape={
          proposta ? (
            <>
              <button
                type="button"
                className={BOTAO_PRIMARIO}
                style={{ background: "var(--driver-accent)", color: "var(--driver-accent-fg)" }}
                disabled={organizando !== null}
                onClick={() => void aplicarProposta()}
              >
                {organizando ? (
                  <>
                    <Spinner /> {t("Aplicando…")}
                  </>
                ) : (
                  <>{t("Aplicar")}</>
                )}
              </button>
              <button
                type="button"
                className={cn(BOTAO_SECUNDARIO, "w-full")}
                style={{ borderColor: "var(--driver-border-strong)", color: "var(--driver-text)" }}
                disabled={organizando !== null}
                onClick={() => setProposta(null)}
              >
                {t("Cancelar")}
              </button>
            </>
          ) : undefined
        }
      >
        {!proposta ? (
          <div className="space-y-2 pb-2">
            <button
              type="button"
              className={cn(BOTAO_SECUNDARIO, "w-full")}
              style={{ borderColor: "var(--driver-border-strong)", color: "var(--driver-text)" }}
              disabled={organizando !== null}
              onClick={() => void pedirProposta("distancia")}
            >
              {organizando === "distancia" ? t("Calculando…") : t("Por distância")}
            </button>
            <button
              type="button"
              className={cn(BOTAO_SECUNDARIO, "w-full")}
              style={{ borderColor: "var(--driver-border-strong)", color: "var(--driver-text)" }}
              disabled={organizando !== null}
              onClick={() => void pedirProposta("tsp")}
            >
              {organizando === "tsp" ? t("Calculando…") : t("Por ruas")}
            </button>
          </div>
        ) : (
          <ol className="space-y-1 pb-2 text-[14px]">
            {ordemCompleta(proposta.ordem, proposta.nao_roteirizaveis).map((chave, i) => {
              const p = rotaAtual.paradas.find((x) => x.chave === chave);
              return (
                <li key={chave} className="flex items-center gap-2">
                  <span className="w-6 shrink-0 text-right font-bold tabular-nums">{i + 1}.</span>
                  <span className="min-w-0 flex-1">{p?.cliente ?? chave}</span>
                </li>
              );
            })}
          </ol>
        )}
      </BottomSheet>

      <BottomSheet
        aberto={ajudaAberta}
        aoFechar={() => setAjudaAberta(false)}
        titulo={t("Ajuda")}
        testId="sheet-ajuda"
        rodape={
          <button
            type="button"
            className={cn(BOTAO_SECUNDARIO, "w-full")}
            style={{ borderColor: "var(--driver-border-strong)", color: "var(--driver-text)" }}
            onClick={() => setAjudaAberta(false)}
          >
            {t("Fechar")}
          </button>
        }
      >
        <ul className="list-disc space-y-2 pb-2 pl-5 text-[15px] leading-snug" style={{ color: "var(--driver-muted)" }}>
          <li>{t("Toque em Entregar para abrir a parada e registrar os pedidos.")}</li>
          <li>{t("Navegar calcula a rota até a próxima parada; se falhar, você pode abrir no Google Maps ou Waze.")}</li>
          <li>{t("Se o sinal cair, as entregas ficam salvas no aparelho e enviam sozinhas quando a internet voltar.")}</li>
          <li>{t("O rastreio publica sua localização só durante a rota e pode ser pausado a qualquer momento.")}</li>
        </ul>
      </BottomSheet>

      <BottomSheet
        aberto={verMudancasAberto}
        aoFechar={() => setVerMudancasAberto(false)}
        titulo={t("Mudanças na rota")}
        descricao={t("A ordem das paradas mudou. Atualize antes de seguir.")}
        testId="sheet-ver-mudancas"
        rodape={
          <>
            <button
              type="button"
              className={BOTAO_PRIMARIO}
              style={{ background: "var(--driver-accent)", color: "var(--driver-accent-fg)" }}
              onClick={() => void aplicarVersao()}
            >
              {t("Atualizar rota")}
            </button>
            <button
              type="button"
              className={cn(BOTAO_SECUNDARIO, "w-full")}
              style={{ borderColor: "transparent", color: "var(--driver-muted)" }}
              onClick={() => {
                setVersaoVista(rotaAtual.carga.rota_versao);
                setVerMudancasAberto(false);
              }}
            >
              {t("Manter rota atual")}
            </button>
          </>
        }
      >
        <ol className="space-y-1 pb-2 text-[14px]">
          {rotaAtual.paradas.map((p, i) => (
            <li key={p.chave} className="flex items-center gap-2">
              <span className="w-6 shrink-0 text-right font-bold tabular-nums">{i + 1}.</span>
              <span className="min-w-0 flex-1">{p.cliente}</span>
            </li>
          ))}
        </ol>
      </BottomSheet>

      <BottomSheet
        aberto={confirmarIniciar}
        aoFechar={() => !iniciando && setConfirmarIniciar(false)}
        titulo={t("Iniciar a rota?")}
        descricao={`${t("Carga")} ${String(rotaAtual.carga.numero).padStart(3, "0")} · ${totalParadas} ${t("paradas")} · ${totalPedidos} ${t("pedidos")}`}
        testId="sheet-confirmar-iniciar"
        rodape={
          <>
            <button
              type="button"
              className={BOTAO_PRIMARIO}
              style={{ background: "var(--driver-primary)", color: "var(--driver-primary-fg)" }}
              disabled={iniciando}
              aria-busy={iniciando}
              onClick={() => void transicao("iniciar")}
            >
              {iniciando ? (
                <>
                  <Spinner /> {t("Iniciando…")}
                </>
              ) : (
                <>{t("Iniciar rota")}</>
              )}
            </button>
            <button
              type="button"
              className={cn(BOTAO_SECUNDARIO, "w-full")}
              style={{ borderColor: "transparent", color: "var(--driver-muted)" }}
              disabled={iniciando}
              onClick={() => setConfirmarIniciar(false)}
            >
              {t("Cancelar")}
            </button>
          </>
        }
      >
        <p className="pb-2 text-[15px] leading-snug" style={{ color: "var(--driver-muted)" }}>
          {t("Os clientes serão avisados de que a carga saiu.")}
        </p>
      </BottomSheet>

      <BottomSheet
        aberto={confirmarFinalizar}
        aoFechar={() => !finalizando && setConfirmarFinalizar(false)}
        titulo={`${t("Finalizar a carga")} ${String(rotaAtual.carga.numero).padStart(3, "0")}?`}
        descricao={`${totalParadas} ${t("de")} ${totalParadas} ${t("paradas")} · ${pedidosEntregues} ${t("pedidos entregues")} · ${pedidosDevolvidos} ${t("devoluções")}`}
        testId="sheet-confirmar-finalizar"
        rodape={
          <>
            <button
              type="button"
              className={BOTAO_PRIMARIO}
              style={{ background: "var(--driver-primary)", color: "var(--driver-primary-fg)" }}
              disabled={finalizando}
              aria-busy={finalizando}
              onClick={() => void transicao("finalizar")}
            >
              {finalizando ? (
                <>
                  <Spinner /> {t("Finalizando…")}
                </>
              ) : (
                <>{t("Finalizar rota")}</>
              )}
            </button>
            <button
              type="button"
              className={cn(BOTAO_SECUNDARIO, "w-full")}
              style={{ borderColor: "transparent", color: "var(--driver-muted)" }}
              disabled={finalizando}
              onClick={() => setConfirmarFinalizar(false)}
            >
              {t("Cancelar")}
            </button>
          </>
        }
      >
        <p className="pb-2 text-[15px] leading-snug" style={{ color: "var(--driver-muted)" }}>
          {t("Depois de finalizar, a carga fica concluída e não aceita novos registros.")}
        </p>
      </BottomSheet>

      <BottomSheet
        aberto={rotaFalhou}
        aoFechar={() => setRotaFalhou(false)}
        titulo={t("Não consegui traçar a rota")}
        descricao={t("O serviço de rotas não respondeu. Abra no seu app de navegação ou tente de novo.")}
        testId="sheet-rota-falhou"
        rodape={
          <>
            <button
              type="button"
              className={BOTAO_PRIMARIO}
              style={{ background: "var(--driver-accent)", color: "var(--driver-accent-fg)" }}
              disabled={calculandoRota}
              onClick={() => void navegar(proxima)}
            >
              {calculandoRota ? (
                <>
                  <Spinner /> {t("Calculando…")}
                </>
              ) : (
                <>{t("Tentar de novo")}</>
              )}
            </button>
            <button
              type="button"
              className={cn(BOTAO_SECUNDARIO, "w-full")}
              style={{ borderColor: "var(--driver-border-strong)", color: "var(--driver-text)" }}
              onClick={() => setRotaFalhou(false)}
            >
              {t("Fechar")}
            </button>
          </>
        }
      >
        {linksDaProxima ? (
          <div className="space-y-2 pb-2">
            <a
              href={linksDaProxima.google}
              target="_blank"
              rel="noopener noreferrer"
              className={cn(BOTAO_SECUNDARIO, "w-full")}
              style={{ borderColor: "var(--driver-accent-ink)", color: "var(--driver-accent-ink)" }}
            >
              <NavigationArrow size={18} aria-hidden /> {t("Abrir no Google Maps")}
            </a>
            <a
              href={linksDaProxima.waze}
              target="_blank"
              rel="noopener noreferrer"
              className={cn(BOTAO_SECUNDARIO, "w-full")}
              style={{ borderColor: "var(--driver-accent-ink)", color: "var(--driver-accent-ink)" }}
            >
              <NavigationArrow size={18} aria-hidden /> {t("Abrir no Waze")}
            </a>
          </div>
        ) : null}
      </BottomSheet>

      <BottomSheet
        aberto={corrigindoEndereco !== null}
        aoFechar={() => !salvandoEndereco && setCorrigindoEndereco(null)}
        titulo={t("Corrigir endereço da entrega")}
        descricao={t("Inclua número ou referência: é o que fica no comprovante.")}
        testId="sheet-corrigir-endereco"
        rodape={
          <>
            {erroEndereco ? (
              <p role="alert" className="text-[14px] font-medium" style={{ color: "var(--driver-danger-ink)" }}>
                {erroEndereco}
              </p>
            ) : null}
            <button
              type="button"
              className={BOTAO_PRIMARIO}
              style={{ background: "var(--driver-primary)", color: "var(--driver-primary-fg)" }}
              disabled={!enderecoCorrigido.trim() || salvandoEndereco}
              aria-busy={salvandoEndereco}
              onClick={() => void salvarEnderecoCorrigido()}
            >
              {salvandoEndereco ? (
                <>
                  <Spinner /> {t("Salvando…")}
                </>
              ) : (
                <>{t("Salvar e liberar entrega")}</>
              )}
            </button>
            <button
              type="button"
              className={cn(BOTAO_SECUNDARIO, "w-full")}
              style={{ borderColor: "transparent", color: "var(--driver-muted)" }}
              disabled={salvandoEndereco}
              onClick={() => setCorrigindoEndereco(null)}
            >
              {t("Cancelar")}
            </button>
          </>
        }
      >
        <label htmlFor="endereco-de-entrega" className="mb-1 block text-[14px] font-semibold">
          {t("Endereço de entrega")}
        </label>
        <textarea
          id="endereco-de-entrega"
          value={enderecoCorrigido}
          onChange={(evento) => setEnderecoCorrigido(evento.target.value)}
          rows={3}
          className="min-h-20 w-full rounded-[14px] border p-3 text-[16px] leading-snug outline-hidden focus-visible:ring-2"
          style={{
            background: "var(--driver-surface-elevated)",
            borderColor: "var(--driver-border-strong)",
            color: "var(--driver-text)",
          }}
          placeholder={t("Rua, número, bairro, cidade")}
        />
        <p className="mt-1 pb-2 text-[13px] leading-snug" style={{ color: "var(--driver-muted)" }}>
          {t("Inclua número ou referência: é o que fica no comprovante.")}
        </p>
      </BottomSheet>

      {snackbar ? (
        <SnackbarMotorista
          key={snackbar.id}
          texto={snackbar.texto}
          tom={snackbar.tom}
          bottom={alturaCartao + (mapaExpandido ? 120 : 68)}
        />
      ) : null}
    </div>
  );
}

function versaoNovaSafe(rota: RotaCarregada | null, versaoVista: number | null): boolean {
  return Boolean(rota && versaoVista != null && rota.carga.rota_versao > versaoVista);
}

function TelaCarregando({ t }: { t: (s: string) => string }) {
  return (
    <div
      className="flex h-full min-h-[70dvh] w-full flex-col"
      style={{ background: "var(--driver-bg)", color: "var(--driver-text)" }}
      data-testid="tela-carregando"
      aria-busy="true"
    >
      <div className="flex items-center gap-2 px-3 pt-3" style={{ paddingTop: "max(0.75rem, env(safe-area-inset-top))" }}>
        <div
          className="h-12 flex-1 animate-pulse rounded-[16px]"
          style={{ background: "var(--driver-surface-elevated)" }}
        />
        <div
          className="h-12 w-12 animate-pulse rounded-full"
          style={{ background: "var(--driver-surface-elevated)" }}
        />
      </div>
      <div className="mt-3 flex-1 animate-pulse" style={{ background: "var(--driver-surface-elevated)" }} />
      <div
        className="space-y-3 rounded-t-[24px] border-t p-4"
        style={{
          background: "var(--driver-surface)",
          borderColor: "var(--driver-border)",
          paddingBottom: "max(1rem, env(safe-area-inset-bottom))",
        }}
      >
        <div className="h-3 w-32 animate-pulse rounded-full" style={{ background: "var(--driver-border)" }} />
        <div className="h-6 w-3/4 animate-pulse rounded-lg" style={{ background: "var(--driver-border)" }} />
        <div className="h-4 w-full animate-pulse rounded-lg" style={{ background: "var(--driver-border)" }} />
        <div className="h-14 w-full animate-pulse rounded-[16px]" style={{ background: "var(--driver-border)" }} />
        <p className="text-center text-[16px] font-medium">{t("Preparando sua rota…")}</p>
      </div>
    </div>
  );
}

function TelaErroCarga({
  tipo,
  cargaId,
  tentando,
  aoTentar,
  t,
}: {
  tipo: TipoErroCarga;
  cargaId: string;
  tentando: boolean;
  aoTentar: () => void;
  t: (s: string) => string;
}) {
  const titulo =
    tipo === "sessao"
      ? t("Sua sessão expirou")
      : tipo === "acesso"
        ? t("Você não tem acesso a esta carga")
        : tipo === "nao_encontrada"
          ? t("Esta carga não está mais disponível")
          : t("Não deu para carregar sua rota");
  const corpo =
    tipo === "offline"
      ? t("Você está sem sinal e este aparelho ainda não tem uma rota salva. Vá para um lugar com sinal e tente de novo.")
      : tipo === "servidor" || tipo === "rede"
        ? t("O servidor não respondeu. Tente de novo em instantes.")
        : tipo === "sessao"
          ? t("Entre de novo para continuar a rota.")
          : tipo === "acesso"
            ? t("Fale com a expedição se você deveria ter acesso a esta carga.")
            : t("Volte para minhas cargas para escolher outra carga.");
  const botaoPrimario =
    tipo === "sessao"
      ? t("Entrar de novo")
      : tipo === "acesso" || tipo === "nao_encontrada"
        ? t("Voltar para minhas cargas")
        : tentando
          ? t("Tentando…")
          : t("Tentar de novo");
  return (
    <div
      className="flex h-full min-h-[70dvh] w-full flex-col items-center justify-center px-6 text-center"
      style={{ background: "var(--driver-bg)", color: "var(--driver-text)" }}
      data-testid="tela-erro"
    >
      <div
        className="grid h-24 w-24 place-items-center rounded-[24px]"
        style={{ background: "var(--driver-warn-bg)", color: "var(--driver-warn-fg)" }}
      >
        <Warning size={48} aria-hidden />
      </div>
      <h1 className="mt-5 text-[26px] leading-tight font-bold">{titulo}</h1>
      <p className="mt-2 max-w-sm text-[16px] leading-snug" style={{ color: "var(--driver-muted)" }}>
        {corpo}
      </p>
      <div className="mt-6 w-full max-w-sm space-y-2">
        {tipo === "sessao" ? (
          <a
            href={`/login?next=${encodeURIComponent(`/app/expedicao/${cargaId}/motorista`)}`}
            className={BOTAO_PRIMARIO}
            style={{ background: "var(--driver-accent)", color: "var(--driver-accent-fg)" }}
          >
            {botaoPrimario}
          </a>
        ) : tipo === "acesso" || tipo === "nao_encontrada" ? (
          <Link
            href="/app/expedicao"
            className={BOTAO_PRIMARIO}
            style={{ background: "var(--driver-accent)", color: "var(--driver-accent-fg)" }}
          >
            {botaoPrimario}
          </Link>
        ) : (
          <button
            type="button"
            className={BOTAO_PRIMARIO}
            style={{ background: "var(--driver-accent)", color: "var(--driver-accent-fg)" }}
            disabled={tentando}
            aria-busy={tentando}
            onClick={aoTentar}
          >
            {tentando ? <Spinner /> : <ArrowsClockwise size={19} aria-hidden />} {botaoPrimario}
          </button>
        )}
        {tipo !== "sessao" ? (
          <form action="/api/auth/signout" method="post">
            <button
              type="submit"
              className={cn(BOTAO_SECUNDARIO, "w-full")}
              style={{ borderColor: "var(--driver-border-strong)", color: "var(--driver-text)" }}
            >
              {t("Sair")}
            </button>
          </form>
        ) : null}
      </div>
    </div>
  );
}

function TelaSemParadas({ t }: { t: (s: string) => string }) {
  return (
    <div
      className="flex h-full min-h-[70dvh] w-full flex-col items-center justify-center px-6 text-center"
      style={{ background: "var(--driver-bg)", color: "var(--driver-text)" }}
      data-testid="tela-sem-paradas"
    >
      <div
        className="grid h-24 w-24 place-items-center rounded-[24px]"
        style={{ background: "var(--driver-surface-elevated)", color: "var(--driver-muted)" }}
      >
        <Truck size={48} aria-hidden />
      </div>
      <h1 className="mt-5 text-[24px] leading-tight font-bold">{t("Esta carga não tem paradas")}</h1>
      <p className="mt-2 max-w-sm text-[16px] leading-snug" style={{ color: "var(--driver-muted)" }}>
        {t("Fale com a expedição para incluir paradas antes de sair.")}
      </p>
      <Link
        href="/app/expedicao"
        className={cn(BOTAO_PRIMARIO, "mt-6 max-w-sm")}
        style={{ background: "var(--driver-accent)", color: "var(--driver-accent-fg)" }}
      >
        {t("Voltar para minhas cargas")}
      </Link>
    </div>
  );
}

function TelaConcluida({
  numero,
  totalParadas,
  pedidosEntregues,
  pedidosDevolvidos,
  paradas,
  motivosLocais,
  aoAbrirRoteiro,
  t,
}: {
  numero: number;
  totalParadas: number;
  pedidosEntregues: number;
  pedidosDevolvidos: number;
  paradas: ParadaRotaApi[];
  motivosLocais: Record<string, MotivoDevolucao>;
  aoAbrirRoteiro: () => void;
  t: (s: string) => string;
}) {
  const [roteiroAberto, setRoteiroAberto] = React.useState(false);
  return (
    <div
      className="flex h-full min-h-[70dvh] w-full flex-col items-center justify-center overflow-y-auto px-6 py-8 text-center"
      style={{ background: "var(--driver-bg)", color: "var(--driver-text)" }}
      data-testid="tela-concluida"
    >
      <span
        className="inline-flex min-h-8 items-center gap-1.5 rounded-full px-3 text-[13px] font-semibold"
        style={{ background: "var(--driver-ok-bg)", color: "var(--driver-ok-text)" }}
      >
        <Check size={15} aria-hidden /> {t("Carga concluída")}
      </span>
      <p className="mt-2 text-[16px] font-semibold" style={{ color: "var(--driver-muted)" }}>
        {t("Carga")} {String(numero).padStart(3, "0")}
      </p>
      <div
        className="mt-4 grid h-[104px] w-[104px] place-items-center rounded-full"
        style={{ background: "var(--driver-ok-bg)", color: "var(--driver-ok-text)" }}
      >
        <CheckCircle size={60} aria-hidden />
      </div>
      <h1 className="mt-4 text-[28px] leading-tight font-bold">{t("Carga concluída")}</h1>
      <p className="mt-1 text-[16px] font-medium">
        {totalParadas} {t("de")} {totalParadas} {t("paradas com desfecho")}
      </p>
      <p className="mt-1 text-[14px]" style={{ color: "var(--driver-muted)" }}>
        {pedidosEntregues} {t("entregues")} · {pedidosDevolvidos} {t("devoluções")}
      </p>
      <div className="mt-6 w-full max-w-sm space-y-2">
        <Link
          href="/app/expedicao"
          className={BOTAO_PRIMARIO}
          style={{ background: "var(--driver-accent)", color: "var(--driver-accent-fg)" }}
        >
          {t("Voltar para minhas cargas")}
        </Link>
        <button
          type="button"
          className={cn(BOTAO_SECUNDARIO, "w-full")}
          style={{ borderColor: "var(--driver-border-strong)", color: "var(--driver-text)" }}
          onClick={() => setRoteiroAberto(true)}
        >
          <List size={18} aria-hidden /> {t("Ver roteiro")}
        </button>
      </div>
      <BottomSheet
        aberto={roteiroAberto}
        aoFechar={() => setRoteiroAberto(false)}
        titulo={t("Roteiro")}
        descricao={`${paradas.length} ${paradas.length === 1 ? t("parada") : t("paradas")}`}
        testId="sheet-roteiro-concluida"
      >
        <ol className="divide-y pb-2" style={{ borderColor: "var(--driver-border)" }}>
          {paradas.map((p, i) => {
            const motivo = p.pedidos.map((x) => motivosLocais[x.order_id]).find(Boolean);
            const devolvido = p.pedidos.some((x) => x.status === "devolvido");
            return (
              <li key={p.chave} className="flex items-center gap-3 py-2.5" style={{ borderColor: "var(--driver-border)" }}>
                <span
                  className="grid h-[34px] w-[34px] shrink-0 place-items-center rounded-full text-[13px] font-bold tabular-nums"
                  style={{
                    background: devolvido ? "var(--driver-danger-bg)" : "var(--driver-ok-bg)",
                    color: devolvido ? "var(--driver-danger-ink)" : "var(--driver-ok-text)",
                  }}
                >
                  {devolvido ? "!" : <Check size={17} aria-hidden />}
                </span>
                <span className="min-w-0 flex-1 text-left">
                  <span className="block text-[16px] leading-tight font-semibold">{p.cliente}</span>
                  <span className="block text-[13px]" style={{ color: "var(--driver-muted)" }}>
                    {t("Parada")} {i + 1} ·{" "}
                    {devolvido
                      ? statusHumano("devolvido", t, motivo ?? null)
                      : statusHumano("entregue", t)}
                  </span>
                </span>
              </li>
            );
          })}
        </ol>
      </BottomSheet>
    </div>
  );
}
