"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";

import { showApiError, showApiErrorSemToast } from "@/components/feedback/ApiErrorToast";
import { NexusErrorState } from "@/components/nexus-ui/feedback/NexusErrorState";
import { nexusToast as toast } from "@/components/nexus-ui/feedback/nexus-toast";
import { useConfirmar } from "@/components/nexus-ui/forms/ConfirmacaoProvider";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Card } from "@/components/ui/card";
import { PainelDePedidosDisponiveis } from "./_painel-pedidos";
import { separarCargaInteira } from "./_separar-todos";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { useT } from "@/hooks/i18n/useT";
import { apiClient } from "@/lib/api/client";
import { comoMoeda, numeroDoPedido } from "@/lib/format/moeda";
import {
  MOTIVOS_DEVOLUCAO,
  numeroDaCarga,
  ROTULO_DA_CARGA,
  ROTULO_MOTIVO_DEVOLUCAO,
  ROTULO_NA_CARGA,
  type MotivoDevolucao,
  type PedidoNaCarga,
  type StatusDaCarga,
  type StatusNaCarga,
} from "@/lib/schemas/expedicao";
import { chaveDoDia } from "@/lib/tempo/dia";
import {
  ArrowRight,
  DotsThree,
  CaretDown,
  CaretLeft,
  CheckCircle,
  FileText,
  MapPin,
  PencilSimple,
  Plus,
  Receipt,
  Trash,
  Truck,
  UploadSimple,
  Warning,
  X,
} from "@/lib/ui/icons";
import { cn } from "@/lib/utils";
import { mascaraPlaca, placaEhValida } from "@/lib/expedicao/placa";
import { NumeroDoPedido, rotuloNumeroDoPedido } from "@/components/pedidos/numero-do-pedido";

import { FechamentoCarga } from "./_fechamento";
import { ModoMotorista } from "./_motorista";
import { Roteirizador } from "./_roteirizador";

import { rolarPara } from "@/lib/ui/movimento";
import { pendenciasDaEquipe, ROTULO_DA_PENDENCIA } from "@/lib/rotas/publicacao";
interface Textos {
  voltar: string;
  /** Rótulo curto da subtela — o título longo vive dentro dela. */
  rota: string;
  romaneio: string;
  imprimirPedidos: string;
  totalMercadorias: string;
  aCobrar: string;
  paradasConcluidas: string;
  sairRota: string;
  concluir: string;
  entregue: string;
  devolvido: string;
  semEndereco: string;
  verComprovante: string;
  excluirCarga: string;
  confirmarExcluir: string;
  tirarDaCarga: string;
  modoMotorista: string;
  cheguei: string;
  motivo: string;
  confirmar: string;
  cancelar: string;
}

interface Detalhe {
  carga: {
    id: string;
    numero: number;
    placa: string | null;
    veiculo_tipo: string | null;
    motorista_nome: string | null;
    status: StatusDaCarga;
    created_at?: string;
  };
  itens: (PedidoNaCarga & { tem_comprovante: boolean; pago_cents: number })[];
}

type BadgeVariant = NonNullable<React.ComponentProps<typeof Badge>["variant"]>;

const VARIANTE_NA_CARGA: Record<StatusNaCarga, BadgeVariant> = {
  na_carga: "neutral",
  em_rota: "info",
  em_atendimento: "warning",
  entregue: "success",
  devolvido: "error",
};

const VARIANTE_DA_CARGA: Record<StatusDaCarga, BadgeVariant> = {
  montando: "warning",
  em_rota: "info",
  concluida: "success",
  cancelada: "error",
};

/** `2026-10-26` → `26/10/2026`; string torta → `—`. */
function dataCurta(iso: string | undefined): string {
  if (!iso) return "—";
  const chave = chaveDoDia(new Date(iso));
  if (!chave) return "—";
  return `${chave.slice(8, 10)}/${chave.slice(5, 7)}/${chave.slice(0, 4)}`;
}

function linkDoMapa(endereco: string | null): string | null {
  if (!endereco) return null;
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(endereco)}`;
}

/**
 * A FICHA DA CARGA — quatro telas, um cabeçalho.
 *
 * Empilhar paradas, rota e fechamento na mesma página deixava as três
 * espremidas; esconder atrás de abas deixava duas invisíveis. A saída é a do
 * trabalho real: cada tarefa tem ENDEREÇO PRÓPRIO (`/paradas`, `/rota`,
 * `/fechamento`, `/motorista`) e o cabeçalho — número, status, veículo e as
 * ações de ciclo — acompanha todas.
 *
 *   - paradas: a faixa de instrumentos e o próximo passo em uma frase; as
 *     paradas são um acordeão, uma em foco por vez, com "Entregue" ali dentro;
 *   - rota: mapa e ordem de entrega, sem a lista de paradas em volta;
 *   - fechamento: a conferência do caixa, sozinha na folha;
 *   - motorista: a cabine, imersiva, porque lá o operador não é o usuário.
 *
 * Links antigos (`?aba=rota`, `?aba=fechamento`, `?aba=motorista`) são
 * redirecionados no servidor; `#rota` e `#fechamento` caem aqui e são
 * redirecionados no cliente, antes de a pessoa rolar uma tela que não existe.
 */
/** Mesmo piso de 44 px da lista; ver `app/app/expedicao/_client.tsx`. */
const ALVOS_DE_TOQUE =
  "[&_a]:min-h-11 [&_button]:min-h-11 [&_a]:min-w-11 [&_button]:min-w-11 [&_input]:min-h-11";

/**
 * A ação do banner pode ser um link (outra página/alvo) ou um gesto que já
 * existe nesta tela (rolar até a parada, fechar a carga). Quem escolhe é a
 * matriz de `acaoDaPagina`; aqui só se pinta o botão.
 */
type AcaoDaPagina =
  | { rotulo: string; href: string; variante?: "outline" | "default" }
  | { rotulo: string; aoClicar: () => void; variante?: "outline" | "default" };

function BotaoDaAcao({ acao }: { acao: AcaoDaPagina }) {
  return "href" in acao ? (
    <Button className="w-full" size="sm" variant={acao.variante ?? "default"} asChild>
      <Link href={acao.href}>{acao.rotulo}</Link>
    </Button>
  ) : (
    <Button
      className="w-full"
      size="sm"
      variant={acao.variante ?? "default"}
      onClick={acao.aoClicar}
    >
      {acao.rotulo}
    </Button>
  );
}

export function CargaClient({
  cargaId,
  secao,
  cargaInicial,
  motorista = false,
  podeOperar,
  podeExcluir,
  podeEditarEquipe,
  podeFechar,
  veiculosRecentes = [],
  geocodificarAoAbrir = false,
  textos,
}: {
  cargaId: string;
  /** O que a moldura (número, status, abas) precisa ANTES do `detalhe` chegar. */
  cargaInicial: {
    id: string;
    numero: number;
    placa: string | null;
    veiculo_tipo: string | null;
    motorista_nome: string | null;
    status: StatusDaCarga;
    created_at?: string;
  };
  /** Qual das quatro telas da carga esta rota renderiza. */
  secao: "paradas" | "resumo" | "rota" | "fechamento" | "motorista";
  /** Login de entregador (0292): a cabine ocupa a tela, sem cabeçalho da ficha. */
  motorista?: boolean;
  podeOperar: boolean;
  podeExcluir: boolean;
  /** Editar equipe de carga concluída: `manager`+ (mesmo guard do PATCH). */
  podeEditarEquipe: boolean;
  /** Fechar caixa é mexer em dinheiro: o mesmo nível do PUT, `manager`+. */
  podeFechar: boolean;
  veiculosRecentes?: Array<{ placa: string; motorista: string }>;
  /** `?geocodificar=1`: o "Resolver" do despacho abre a rota já em lote (P0-2). */
  geocodificarAoAbrir?: boolean;
  textos: Textos;
}) {
  const t = useT();
  const confirmar = useConfirmar();
  const router = useRouter();
  const [detalhe, setDetalhe] = React.useState<Detalhe | null>(null);
  const [falhou, setFalhou] = React.useState(false);
  const [motivoPara, setMotivoPara] = React.useState<string | null>(null);
  const [motivo, setMotivo] = React.useState<MotivoDevolucao>("cliente_ausente");

  /** `null` = foco automático na próxima pendente; `""` = todas fechadas. */
  const [abertaId, setAbertaId] = React.useState<string | null>(null);
  const [concluidasAbertas, setConcluidasAbertas] = React.useState(false);
  const [separandoTodos, setSeparandoTodos] = React.useState(false);
  /** Trava síncrona: dois cliques no mesmo tique não viram dois PATCH. */
  const separandoTodosRef = React.useRef(false);

  const recarregar = React.useCallback(async () => {
    setFalhou(false);
    try {
      const corpo = await apiClient.get<{ data: Detalhe }>(`/api/v1/shipments/${cargaId}`);
      const d = corpo?.data;
      if (d && Array.isArray(d.itens)) {
        setDetalhe({ ...d, itens: d.itens });
      } else {
        setDetalhe(null);
        // A tela já pinta o erro (`NexusErrorState`): toast aqui duplicaria a
        // mensagem e ainda cobriria o conteúdo por 4 s.
        setFalhou(true);
        showApiErrorSemToast(new Error(t("Resposta inesperada do servidor.")));
      }
    } catch (e) {
      setFalhou(true);
      showApiErrorSemToast(e);
    }
  }, [cargaId, t]);

  // Carregar o detalhe ao montar é sincronização com o servidor (fetch),
  // não estado derivado — o caso de uso que a regra manda para useEffect.
  React.useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void recarregar();
  }, [recarregar]);

  // Hash antigo (`/expedicao/<id>#rota`): não há seção para rolar, então o
  // link vira navegação para a subtela. O `replace` evita deixar o hash morto
  // no histórico.
  React.useEffect(() => {
    if (secao !== "paradas") return;
    const alvo = window.location.hash.replace("#", "");
    if (alvo === "rota" || alvo === "fechamento") {
      router.replace(`/app/expedicao/${cargaId}/${alvo}`);
    }
  }, [secao, cargaId, router]);

  /**
   * `#parada-<id>` — O ALVO DO LINK ENTRE PÁGINAS.
   *
   * A ação do cabeçalho em `/rota` e `/fechamento` manda para a parada que
   * precisa de conferência ou desfecho. O `id` só existe depois que os itens
   * chegam, então o salto é feito aqui, uma vez por hash — o ref impede que o
   * `recarregar` de um clique repita o pulo.
   */
  const hashDaParadaFeito = React.useRef<string | null>(null);
  React.useEffect(() => {
    if (secao !== "paradas" || !detalhe) return;
    const alvo = window.location.hash.startsWith("#parada-")
      ? decodeURIComponent(window.location.hash.slice("#parada-".length))
      : "";
    if (!alvo || hashDaParadaFeito.current === alvo) return;
    if (!detalhe.itens.some((i) => i.id === alvo)) return;
    hashDaParadaFeito.current = alvo;
    const quadro = window.requestAnimationFrame(() => focarParada(alvo));
    return () => window.cancelAnimationFrame(quadro);
  }, [secao, detalhe]);

  /**
   * FECHAR A CARGA — o único status que ainda muda por este arquivo.
   *
   * A PUBLICAÇÃO SAIU DAQUI. Antes, a ficha iniciava a rota por conta própria
   * (status `em_rota` → POST na rota de início), sem gravar a ordem que o
   * operador acabou de ajustar em `/rota`: o entregador recebia a sequência
   * anterior e o cliente era avisado de uma rota que não era a da tela.
   * Publicar tem UM caminho — `publicarRota`, em `_roteirizador.tsx`, que
   * salva a ordem e só então inicia. O banner "Pronta para sair" leva para lá.
   */
  async function mudarStatus(status: string) {
    // Publicar (`em_rota`) NÃO passa por aqui — ver o comentário acima.
    if (status !== "concluida") return;
    try {
      // Concluir passa pela rota (carimba o fim).
      await apiClient.post(`/api/v1/shipments/${cargaId}/rota/finalizar`, {});
      await recarregar();
    } catch (e) {
      showApiError(e);
    }
  }

  async function desfecho(
    orderId: string,
    status: "em_atendimento" | "entregue" | "devolvido",
    motivoDev?: MotivoDevolucao,
  ) {
    if (status === "entregue") {
      // Entregue é terminal: avança o pedido e não volta pelo botão.
      const ok = await confirmar({
        title: t("Marcar esta entrega como entregue? O pedido avança para 'entregue'."),
        confirmLabel: t("Entregar"),
        cancelLabel: t("Cancelar"),
      });
      if (!ok) return;
    }
    try {
      // Na entrega, carimba onde o aparelho está (best-effort: sem GPS, vale igual).
      let geo: { latitude?: number; longitude?: number } = {};
      if (status === "entregue" && "geolocation" in navigator) {
        try {
          const pos = await new Promise<GeolocationPosition>((ok, falha) =>
            navigator.geolocation.getCurrentPosition(ok, falha, { timeout: 8000 }),
          );
          geo = { latitude: pos.coords.latitude, longitude: pos.coords.longitude };
        } catch {
          // Sem GPS, a entrega vale igual — só sem coordenada.
        }
      }
      await apiClient.patch(`/api/v1/shipments/${cargaId}/orders/${orderId}`, {
        status,
        ...(status === "devolvido" ? { motivo: motivoDev ?? motivo } : {}),
        ...geo,
      });
      setMotivoPara(null);
      // Parada com desfecho sai do foco: o próximo passo passa a ser a próxima.
      if (status !== "em_atendimento") setAbertaId(null);
      await recarregar();
    } catch (e) {
      showApiError(e);
    }
  }

  async function tirarDaCarga(orderId: string) {
    // Tira o pedido da carga e o devolve à fila — ação que muda o que o
    // motorista leva. O clique errado não pode ser silencioso.
    const ok = await confirmar({
      title: t("Tirar este pedido da carga? Ele volta para a fila de embarque."),
      confirmLabel: t("Tirar da carga"),
      cancelLabel: t("Cancelar"),
    });
    if (!ok) return;
    try {
      await apiClient.delete(`/api/v1/shipments/${cargaId}/orders/${orderId}`);
      toast.success(t("Pedido de volta na fila de embarque."));
      await recarregar();
    } catch (e) {
      showApiError(e);
    }
  }

  // Separação e conferência (0240): marca por item, só com a carga montando.
  async function separar(orderId: string, marcar: boolean) {
    try {
      await apiClient.patch(`/api/v1/shipments/${cargaId}/orders/${orderId}`, {
        separado: marcar,
      });
      await recarregar();
    } catch (e) {
      showApiError(e);
    }
  }

  /**
   * A CARGA INTEIRA DE UMA VEZ — o gesto da doca.
   *
   * A rota marca só os pendentes e devolve quantos separou. O botão fica
   * desabilitado durante a chamada: um segundo clique não pode virar um
   * segundo PATCH. A recarga traz contadores e badges já atualizados.
   */
  async function separarTodos() {
    if (separandoTodosRef.current) return;
    separandoTodosRef.current = true;
    setSeparandoTodos(true);
    try {
      const resultado = await separarCargaInteira(cargaId);
      if (resultado.separados > 0) {
        toast.success(
          resultado.separados === 1
            ? t("1 pedido separado.")
            : `${resultado.separados} ${t("pedidos separados.")}`,
        );
      } else {
        toast.info(t("Nenhum pedido pendente de separação."));
      }
      await recarregar();
    } catch (e) {
      showApiError(e);
    } finally {
      separandoTodosRef.current = false;
      setSeparandoTodos(false);
    }
  }

  /** 0297: alguém conferiu o que mudou no Mercos depois do embarque. */
  async function reconferir(orderId: string) {
    try {
      await apiClient.patch(`/api/v1/shipments/${cargaId}/orders/${orderId}`, {
        reconferido: true,
      });
      toast.success(t("Reconferência registrada."));
      await recarregar();
    } catch (e) {
      showApiError(e);
    }
  }

  async function excluirCarga() {
    const ok = await confirmar({
      title: textos.confirmarExcluir,
      confirmLabel: textos.confirmar,
      cancelLabel: textos.cancelar,
    });
    if (!ok) return;
    try {
      const res = await apiClient.delete<{ data: { id: string; pedidos_devolvidos?: number } }>(
        `/api/v1/shipments/${cargaId}`,
      );
      const devolvidos = res?.data?.pedidos_devolvidos ?? 0;
      // O texto do confirm diz que os pedidos voltam; dizer QUANTOS voltaram é
      // o que prova que voltaram.
      toast.success(
        devolvidos > 0
          ? `${devolvidos} ${
              devolvidos === 1
                ? t("pedido de volta na fila de embarque.")
                : t("pedidos de volta na fila de embarque.")
            }`
          : t("Romaneio excluído."),
      );
      router.push("/app/expedicao");
    } catch (e) {
      showApiError(e);
    }
  }

  // ── Editar a carga em montagem ─────────────────────────────────────────
  // Placa/veículo/motorista e "mais um pedido na doca" são a mesma pergunta:
  // "a carga ainda pode mudar?". A resposta é o status `montando` — depois que
  // o caminhão saiu, a lista de paradas é a que o motorista já recebeu.
  const [veiculoAberto, setVeiculoAberto] = React.useState(false);
  const [placa, setPlaca] = React.useState("");
  const [veiculoTipo, setVeiculoTipo] = React.useState("");
  const [motoristaNome, setMotoristaNome] = React.useState("");
  const [salvandoVeiculo, setSalvandoVeiculo] = React.useState(false);

  function abrirVeiculo() {
    setPlaca(carga.placa ?? "");
    setVeiculoTipo(carga.veiculo_tipo ?? "");
    setMotoristaNome(carga.motorista_nome ?? "");
    setVeiculoAberto(true);
  }

  async function salvarVeiculo() {
    setSalvandoVeiculo(true);
    try {
      await apiClient.patch(`/api/v1/shipments/${cargaId}`, {
        placa: placa.trim().toUpperCase() || null,
        veiculo_tipo: veiculoTipo.trim() || null,
        motorista_nome: motoristaNome.trim() || null,
      });
      toast.success(t("Veículo e motorista atualizados."));
      setVeiculoAberto(false);
      await recarregar();
    } catch (e) {
      showApiError(e);
    } finally {
      setSalvandoVeiculo(false);
    }
  }

  async function anexarFoto(orderId: string, arquivo: File | undefined) {
    // Política explícita (P1-24): foto NÃO entra no outbox — só o desfecho
    // (JSON pequeno) sobrevive offline. Sem rede, avisar em vez de tentar e
    // fingir que o comprovante foi enviado.
    if (typeof navigator !== "undefined" && !navigator.onLine) {
      toast.error(t("Comprovante exige conexão — anexe quando o sinal voltar. O desfecho já está registrado."));
      return;
    }
    if (!arquivo) {
      toast.error(t("Escolha a foto primeiro."));
      return;
    }
    try {
      const form = new FormData();
      form.append("file", arquivo);
      const res = await fetch(`/api/v1/shipments/${cargaId}/orders/${orderId}/proof`, {
        method: "POST",
        body: form,
      });
      if (!res.ok) {
        const corpo = (await res.json().catch(() => null)) as {
          error?: { message?: string };
        } | null;
        toast.error(corpo?.error?.message ?? t("Não consegui enviar a foto."));
        return;
      }
      toast.success(t("Comprovante anexado"));
      await recarregar();
    } catch {
      toast.error(t("Não consegui enviar a foto."));
    }
  }

  /**
   * ROLA ATÉ A PARADA E LEVA O FOCO JUNTO.
   *
   * `scrollIntoView` sozinho deixa o foco onde estava — no botão do cabeçalho,
   * às vezes em outra página. Quem usa teclado ou leitor de tela continuava no
   * lugar antigo: o Design UX pediu foco, não só rolagem (27/11/2026).
   */
  function focarParada(id: string) {
    setAbertaId(id);
    const elemento = document.getElementById(`parada-${id}`);
    rolarPara(elemento, { block: "center" });
    // `preventScroll`: a rolagem é a do `rolarPara`, que respeita reduce-motion.
    window.requestAnimationFrame(() => elemento?.focus({ preventScroll: true }));
  }

  /*
   * A MOLDURA ANTES DO DADO — e o esqueleto com a FORMA do conteúdo.
   *
   * Medido em 19/11/2026: as três subtelas abriam com três retângulos cinza,
   * sem número, sem abas e sem dizer o que carregava (o `<h1>` da cabine é
   * `sr-only`, então nem título pintava). Quem chega de um link de rota vê uma
   * tela quebrada por 1–3 s.
   *
   * O que já é conhecido no servidor pinta de primeira: voltar, número, status
   * e as abas. O que falta é dito em texto (`Carregando a carga…`), anunciado
   * (`aria-busy`) e esboçado na forma da seção — faixa, lista, mapa.
   */
  if (!detalhe) {
    const cargaDaMoldura = cargaInicial;
    return (
      <div aria-busy="true" aria-live="polite">
        <div className={cn("border-b bg-background px-4 pt-3 pb-0 sm:px-6", ALVOS_DE_TOQUE)}>
          <Link
            href="/app/expedicao"
            className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-text"
          >
            <CaretLeft className="h-3.5 w-3.5" aria-hidden />
            {textos.voltar}
          </Link>

          <div className="mt-1 flex flex-wrap items-center gap-2.5">
            <h1 className="text-2xl font-medium tracking-tight text-text">
              {numeroDaCarga(cargaDaMoldura.numero)}
            </h1>
            <Badge variant={VARIANTE_DA_CARGA[cargaDaMoldura.status] ?? "neutral"}>
              {ROTULO_DA_CARGA[cargaDaMoldura.status] ?? cargaDaMoldura.status}
            </Badge>
            <span className="text-sm text-muted-foreground">{t("Carregando a carga…")}</span>
          </div>

          <div className="mt-2 flex min-h-11 items-center gap-2 overflow-x-auto border-t border-border text-xs text-muted-foreground">
            <span>1 {t("Pedidos")}</span>
            <span aria-hidden>·</span>
            <span>2 {t("Mapa")}</span>
            <span aria-hidden>·</span>
            <span>3 {t("Publicar")}</span>
            <span aria-hidden>·</span>
            <span>4 {t("Fechamento")}</span>
          </div>
        </div>

        <div className="space-y-4 p-4 sm:p-6">
          {falhou ? (
            <NexusErrorState
              description={t("Não foi possível carregar esta carga.")}
              onRetry={() => void recarregar()}
            />
          ) : secao === "rota" ? (
            <>
              <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                {[0, 1, 2, 3].map((i) => (
                  <Skeleton key={i} className="h-24 rounded-2xl" />
                ))}
              </div>
              <Skeleton className="h-[320px] rounded-2xl" />
            </>
          ) : (
            <>
              <Skeleton className="h-28 rounded-2xl" />
              <div className="space-y-3">
                {[0, 1, 2].map((i) => (
                  <Skeleton key={i} className="h-24 rounded-2xl" />
                ))}
              </div>
            </>
          )}
        </div>
      </div>
    );
  }

  const { carga, itens } = detalhe;
  // em_atendimento é pendência: chegou ≠ entregue.
  const pendentes = itens.filter((i) =>
    ["na_carga", "em_rota", "em_atendimento"].includes(i.status),
  );
  const concluidas = itens.filter((i) => ["entregue", "devolvido"].includes(i.status));
  // Conferência §49: quantos itens na carga ainda não foram separados.
  const naoSeparados = itens.filter((i) => i.status === "na_carga" && i.separado_em == null);
  // Parada sem endereço é parada que não vira pino no mapa nem rota: o
  // operador precisa saber disso ANTES de montar a rota, não depois.
  const semEndereco = pendentes.filter((i) => !i.pedido.endereco_entrega);
  const separados = itens.filter((i) => i.separado_em != null);
  const totalMercadorias = itens.reduce((s, i) => s + (i.pedido.total_cents || 0), 0);
  const totalPago = itens.reduce((s, i) => s + (i.pago_cents || 0), 0);
  const aCobrar = itens
    .filter((i) => i.status !== "devolvido")
    .reduce((s, i) => s + Math.max(0, (i.pedido.total_cents || 0) - (i.pago_cents || 0)), 0);
  const proxima = pendentes[0] ?? null;
  const proximaNaoSeparada = naoSeparados[0] ?? null;
  const mostrarConcluidas = concluidasAbertas || (pendentes.length === 0 && concluidas.length > 0);

  const veiculoETripulacao = [carga.placa, carga.veiculo_tipo, carga.motorista_nome]
    .filter(Boolean)
    .join(" · ");
  // O e2e contrata "Montando · ABC1D23": status e placa no MESMO texto, e só
  // aqui. Repetir esta linha em outro bloco criaria dois matches do getByText.
  const linhaDaCarga = [ROTULO_DA_CARGA[carga.status] ?? carga.status, veiculoETripulacao]
    .filter(Boolean)
    .join(" · ");

  /**
   * DOIS MODOS, decididos pelo status — a mesma tela para "montar" e para
   * "rodar" era o que deixava o dono confuso (auditoria 71, P0).
   */
  const modo: "montagem" | "operacao" = carga.status === "montando" ? "montagem" : "operacao";
  /**
   * "Editar" substitui o antigo "Veículo": mesmos três campos (placa, tipo,
   * motorista) e as mesmas permissões de antes — agent+ em montagem/em rota;
   * carga concluída só manager+ (mesmo guard do PATCH).
   */
  const podeEditarCarga =
    (podeOperar && (carga.status === "montando" || carga.status === "em_rota")) ||
    (carga.status === "concluida" && podeEditarEquipe);
  const aberta = abertaId === "" ? null : (abertaId ?? proxima?.id ?? null);
  const pctConcluido = itens.length > 0 ? Math.round((concluidas.length / itens.length) * 100) : 0;

  const passo = (() => {
    if (carga.status === "cancelada") {
      return {
        tom: "neutro" as const,
        titulo: t("Carga cancelada"),
        detalhe: t("Os pedidos voltaram para a fila de embarque."),
      };
    }
    if (carga.status === "concluida") {
      return {
        tom: "sucesso" as const,
        titulo: t("Carga concluída"),
        detalhe:
          concluidas.length === 1
            ? t("1 parada com desfecho. O romaneio e o fechamento ficam registrados.")
            : `${concluidas.length} ${t("paradas com desfecho. O romaneio e o fechamento ficam registrados.")}`,
      };
    }
    if (carga.status === "em_rota") {
      if (pendentes.length === 0) {
        return {
          tom: "sucesso" as const,
          titulo: t("Pronta para concluir"),
          detalhe: t("Todas as paradas têm desfecho. Falta fechar a carga."),
        };
      }
      return {
        tom: "info" as const,
        titulo:
          pendentes.length === 1
            ? t("1 parada em aberto")
            : `${pendentes.length} ${t("paradas em aberto")}`,
        detalhe: proxima
          ? `${t("Próxima")}: ${proxima.pedido.cliente_nome}. ${t("A carga só conclui com todas entregues ou devolvidas.")}`
          : t("A carga só conclui com todas entregues ou devolvidas."),
      };
    }
    // montando
    if (itens.length === 0) {
      return {
        tom: "aviso" as const,
        titulo: t("Carga sem pedidos"),
        detalhe: t("Inclua pedidos para liberar a saída desta carga."),
      };
    }
    if (naoSeparados.length > 0) {
      return {
        tom: "aviso" as const,
        // O número no TÍTULO, não só no detalhe: é a régua que trava a saída
        // e o texto que a operação procura na tela.
        titulo:
          naoSeparados.length === 1
            ? t("Faltam separar 1 pedido")
            : `${naoSeparados.length} ${t("pedidos faltam separar")}`,
        detalhe: t("A rota só sai com tudo conferido."),
      };
    }
    const pendenciasEquipe = pendenciasDaEquipe({
      motorista: carga.motorista_nome,
    });
    if (pendenciasEquipe.length > 0) {
      return {
        tom: "aviso" as const,
        titulo: pendenciasEquipe.map((p) => t(ROTULO_DA_PENDENCIA[p])).join(" · "),
        detalhe: t("Informe o motorista para liberar a carga."),
      };
    }
    return {
      tom: "sucesso" as const,
      titulo: t("Pronta para sair"),
      detalhe: t("Tudo conferido. A rota pode começar."),
    };
  })();

  /**
   * A AÇÃO PERTENCE À PÁGINA.
   *
   * O banner é o MESMO nas quatro páginas, mas a ação que ele promete só existe
   * onde o alvo existe: `focarParada` rola até `#parada-<id>`, e esse id só é
   * renderizado em "Pedidos e paradas". Em `/rota` e `/fechamento` o clique
   * resultava em 0 scroll, 0 diálogo, 0 navegação (auditoria 27/11/2026, P0).
   *
   * A matriz é por estado × página, e cada linha usa um caminho que JÁ existe:
   *
   * | Estado                  | Pedidos e paradas        | Mapa e ordem                | Fechamento                  | Resumo                       |
   * |-------------------------|--------------------------|-----------------------------|-----------------------------|------------------------------|
   * | Separação pendente      | rola até a parada        | vai para a parada           | vai para a parada           | vai para a parada            |
   * | Pronta para sair        | vai para /rota           | (a página publica)          | vai para /rota              | vai para /rota               |
   * | Em rota, com pendência  | rola até o desfecho      | vai para a parada           | vai para a parada           | vai para a parada            |
   * | Em rota, tudo fechado   | fecha a carga            | vai para o fechamento       | (a página grava o caixa)    | vai para o fechamento        |
   *
   * "A página publica" e "a página grava o caixa" não são botão morto: são a
   * ação que já está na página, uma por tela. Duplicá-la no banner recriaria o
   * par de CTAs que a auditoria pediu para desfazer.
   */
  const acaoDaPagina: AcaoDaPagina | null = (() => {
    if (carga.status === "cancelada" || carga.status === "concluida") return null;

    const emMontagem = carga.status === "montando";
    const conferir = emMontagem && naoSeparados.length > 0;
    const publicar = emMontagem && !conferir && itens.length > 0;
    const desfecho = !emMontagem && pendentes.length > 0;
    const fechar = !emMontagem && pendentes.length === 0;
    const alvo = conferir ? proximaNaoSeparada?.id : desfecho ? proxima?.id : null;
    const rotuloDoAlvo = conferir ? t("Conferir separação") : t("Registrar desfecho");

    if (secao === "paradas") {
      if (alvo && (conferir || podeOperar)) {
        return { rotulo: rotuloDoAlvo, aoClicar: () => focarParada(alvo), variante: "outline" };
      }
      if (publicar && podeOperar) {
        return { rotulo: t("Revisar e publicar"), href: `/app/expedicao/${cargaId}/rota` };
      }
      if (fechar && podeOperar) {
        return {
          rotulo: t("Fechar a carga"),
          aoClicar: () => void mudarStatus("concluida"),
        };
      }
      return null;
    }

    if (secao === "rota") {
      if (alvo && (conferir || podeOperar)) {
        return {
          rotulo: rotuloDoAlvo,
          href: `/app/expedicao/${cargaId}#parada-${alvo}`,
          variante: "outline",
        };
      }
      if (fechar) {
        return { rotulo: t("Ir para o fechamento"), href: `/app/expedicao/${cargaId}/fechamento` };
      }
      return null;
    }

    if (secao === "fechamento") {
      if (alvo && (conferir || podeOperar)) {
        return {
          rotulo: rotuloDoAlvo,
          href: `/app/expedicao/${cargaId}#parada-${alvo}`,
          variante: "outline",
        };
      }
      if (publicar) {
        return { rotulo: t("Revisar e publicar"), href: `/app/expedicao/${cargaId}/rota` };
      }
      return null;
    }

    // Resumo: informa o caminho, não executa a transição.
    if (alvo) {
      return {
        rotulo: rotuloDoAlvo,
        href: `/app/expedicao/${cargaId}#parada-${alvo}`,
        variante: "outline",
      };
    }
    if (publicar) {
      return { rotulo: t("Revisar e publicar"), href: `/app/expedicao/${cargaId}/rota` };
    }
    if (fechar) {
      return { rotulo: t("Ir para o fechamento"), href: `/app/expedicao/${cargaId}/fechamento` };
    }
    return null;
  })();

  if (secao === "motorista" && motorista) {
    // Tela cheia: o mapa é o aplicativo. Sem "Painel da carga" (o entregador não
    // tem painel) e sem padding — a casca já entrega a altura toda.
    return (
      <div className={cn("h-full", ALVOS_DE_TOQUE)}>
        {/*
          O NÍVEL 1 QUE FALTAVA. As três subtelas de expedição devolvem ANTES do
          cabeçalho do painel (que é quem tem o `<h1>`), então a cabine do
          motorista abria sem título nenhum — medido em 18/11/2026 na captura
          das subtelas: `h1: []` nas duas larguras. `sr-only` porque o mapa
          ocupa a tela: existe na árvore de acessibilidade e não ocupa pixel.
        */}
        <h1 className="sr-only">
          {t("Modo motorista")} · {numeroDaCarga(carga.numero)}
        </h1>
        <ModoMotorista
          cargaId={cargaId}
          podeOperar={podeOperar}
          imersivo
          aoMudar={() => void recarregar()}
        />
      </div>
    );
  }

  if (secao === "motorista") {
    return (
      <div className={cn("-mx-6 -mt-6 min-h-full", ALVOS_DE_TOQUE)}>
        <h1 className="sr-only">
          {t("Modo motorista")} · {numeroDaCarga(carga.numero)}
        </h1>
        <div className="border-b border-border bg-surface px-4 py-2.5 sm:px-6">
          <div className="mx-auto max-w-2xl">
            <Link
              href={`/app/expedicao/${cargaId}`}
              className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-text"
            >
              <CaretLeft className="h-3.5 w-3.5" aria-hidden />
              {t("Painel da carga")}
            </Link>
            <div className="mt-0.5 flex min-w-0 flex-wrap items-baseline gap-x-2">
              <p className="text-sm font-medium text-text">{numeroDaCarga(carga.numero)}</p>
              <p className="min-w-0 truncate text-[11px] text-muted-foreground">{linhaDaCarga}</p>
            </div>
          </div>
        </div>
        <div className="px-4 py-4 sm:px-6">
          <ModoMotorista
            cargaId={cargaId}
            podeOperar={podeOperar}
            aoMudar={() => void recarregar()}
          />
        </div>
      </div>
    );
  }

  if (secao === "resumo") {
    const semEndereco = pendentes.filter((i) => !i.pedido.endereco_entrega).length;
    const semMotorista = !carga.motorista_nome?.trim();
    const pendencias = [
      semEndereco > 0 ? `${semEndereco} ${t("sem endereço")}` : null,
      naoSeparados.length > 0 ? `${naoSeparados.length} ${t("sem separar")}` : null,
      semMotorista ? t("sem motorista") : null,
    ].filter(Boolean);
    return (
      <div className={cn("space-y-5 pb-24", ALVOS_DE_TOQUE)}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h1 className="text-2xl font-medium tracking-tight text-text">
            {t("Resumo da carga")} · {numeroDaCarga(carga.numero)}
          </h1>
          <Badge variant={VARIANTE_DA_CARGA[carga.status] ?? "neutral"}>
            {ROTULO_DA_CARGA[carga.status] ?? carga.status}
          </Badge>
        </div>
        <div className="grid gap-3 sm:grid-cols-3">
          <Card className="p-4">
            <p className="text-xs text-muted-foreground">{t("Progresso")}</p>
            <p className="text-2xl font-semibold tabular-nums text-text">
              {concluidas.length}/{itens.length}
            </p>
            <p className="text-xs text-muted-foreground">{t("paradas com desfecho")}</p>
          </Card>
          <Card className="p-4">
            <p className="text-xs text-muted-foreground">{t("Pendências")}</p>
            <p className="mt-1 text-sm text-text">
              {pendencias.length > 0 ? pendencias.join(" · ") : t("nenhuma pendência")}
            </p>
          </Card>
          <Card className="p-4">
            <p className="text-xs text-muted-foreground">{t("Próxima ação")}</p>
            <p className="mt-1 text-sm text-text">{passo.titulo}</p>
          </Card>
        </div>
        {/* Um lugar só para a ação: o cabeçalho compartilhado não está
            nesta página, então ela fica aqui, uma vez. */}
        {acaoDaPagina && <div className="max-w-sm"><BotaoDaAcao acao={acaoDaPagina} /></div>}
        <nav aria-label={t("Páginas da expedição")} className="flex flex-wrap items-center gap-2">
          <span aria-current="page" className="min-h-11 rounded-full bg-accent px-3 py-2 text-sm font-medium text-accent-foreground">
            {t("Resumo")}
          </span>
          {[
            [`/app/expedicao/${cargaId}`, t("Pedidos e paradas")],
            [`/app/expedicao/${cargaId}/rota`, t("Mapa e ordem")],
            [`/app/expedicao/${cargaId}/fechamento`, t("Fechamento")],
          ].map(([href, rotulo]) => (
            <Link key={href} href={href!} className="min-h-11 rounded-full border border-border px-3 py-2 text-sm text-accent-ink hover:bg-accent-soft">
              {rotulo}
            </Link>
          ))}
        </nav>
      </div>
    );
  }

  return (
    <div className={cn("space-y-5 pb-24", ALVOS_DE_TOQUE)}>
      {/* Cabeçalho fixo: na ficha longa, número e ações acompanham a rolagem
        em vez de sumirem para cima.
        A ficha NÃO declara padding próprio: quem inseta é o `main` do AppShell
        (`p-6`, `pb-24` no mobile). Antes havia um `p-6` aqui também e a tela
        perdia 48px de largura dos dois lados — o suficiente para a tabela do
        fechamento não caber.
        `sticky -top-6` (NÃO `top-14`): o scroll é do `main` (AppShell), e a
        TopBar é irmã dele, fora da área rolável — então `top-14` flutuava o
        banner 80px abaixo do topo visível, por cima da lista (medido em
        14/10/2026). O `-top-6` compensa o `p-6` do `main` e encosta o banner
        flush logo abaixo da TopBar; `-mx-6 -mt-6` levam o banner de ponta a
        ponta da área rolável. Fundo SÓLIDO (`bg-background`, sem /95):
        translúcido deixava as linhas da lista vazarem por trás ao rolar. */}
      <div
        data-carga-header
        className="sticky -top-6 z-10 -mx-6 -mt-6 border-b bg-background"
      >
        <div className="px-4 pt-3 pb-2 sm:px-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Link
              href="/app/expedicao"
              className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-text"
            >
              <CaretLeft className="h-3.5 w-3.5" aria-hidden />
              {textos.voltar}
            </Link>
            <p className="text-xs text-text-subtle">
              {t("Criada em")} {dataCurta(carga.created_at)}
            </p>
          </div>

          <div className="mt-1 flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2.5">
                <h1 className="text-2xl font-medium tracking-tight text-text">
                  {numeroDaCarga(carga.numero)}
                </h1>
                <Badge variant={VARIANTE_DA_CARGA[carga.status] ?? "neutral"}>
                  {ROTULO_DA_CARGA[carga.status] ?? carga.status}
                </Badge>
              </div>
              <p className="text-sm text-muted-foreground">{linhaDaCarga}</p>
              <p className="mt-0.5 text-xs text-muted-foreground">
                {[
                  carga.motorista_nome ?? t("Sem motorista"),
                  carga.placa ?? t("Sem veículo"),
                  `${itens.length} ${t("pedidos")}`,
                  `${concluidas.length} ${t("com desfecho")}`,
                  `${pendentes.length} ${t("pendentes")}`,
                ].join(" · ")}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {/* O ATALHO DO MOTORISTA, NA FILEIRA DE AÇÕES NO CELULAR.
                  Dentro da barra de páginas ele media 52px (ícone) e não
                  cabia ao lado dos quatro rótulos em 390 — a barra passava
                  de 366px e escondia justamente este link. Aqui ele divide a
                  linha dos 44px com o menu "…": continua visível e alcançável,
                  sem empurrar a barra para uma segunda linha (o que aumentava
                  o cabeçalho fixo e cobria o primeiro item das listas). A
                  partir de `sm` o atalho volta para a barra, com o rótulo. */}
              <Button
                variant="outline"
                size="sm"
                className="min-h-11 px-3 sm:hidden"
                asChild
                data-testid="modo-motorista-390"
              >
                <Link href={`/app/expedicao/${cargaId}/motorista`} aria-label={textos.modoMotorista}>
                  <Truck size={16} aria-hidden />
                </Link>
              </Button>
              {podeEditarCarga ? (
                <Button
                  variant="outline"
                  size="sm"
                  className="min-h-11 min-w-11 px-3 sm:min-w-0 sm:px-4"
                  onClick={abrirVeiculo}
                  aria-label={t("Editar")}
                  data-testid="editar-carga"
                >
                  <PencilSimple size={16} aria-hidden />
                  <span className="ml-1.5 hidden sm:inline">{t("Editar")}</span>
                </Button>
              ) : null}
              {/* UMA ação em destaque: a do próximo passo, promovida do
                  cartão para o cabeçalho. Veículo e demais ações ficam no
                  menu — nada compete com a próxima ação. */}
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="outline" size="sm" aria-label={t("Mais ações")} className="min-h-11">
                    <DotsThree size={16} aria-hidden />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem asChild>
                    <Link href={`/api/v1/shipments/${carga.id}/romaneio`} target="_blank" rel="noopener noreferrer">
                      <FileText size={14} aria-hidden /> {textos.romaneio}
                    </Link>
                  </DropdownMenuItem>
                  <DropdownMenuItem asChild>
                    <Link href={`/app/pedidos/imprimir?carga=${carga.id}`}>
                      <Receipt size={14} aria-hidden /> {textos.imprimirPedidos}
                    </Link>
                  </DropdownMenuItem>
                  {podeExcluir && (carga.status === "montando" || carga.status === "em_rota") && (
                    <DropdownMenuItem
                      onSelect={() => void excluirCarga()}
                      className="text-error-fg focus:text-error-fg"
                    >
                      <Trash size={14} aria-hidden /> {textos.excluirCarga}
                    </DropdownMenuItem>
                  )}
                  <DropdownMenuItem asChild>
                    <Link href={`/app/expedicao/${cargaId}/motorista`}>
                      <Truck size={14} aria-hidden /> {textos.modoMotorista}
                    </Link>
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          </div>
        </div>

        {/* PRÓXIMA AÇÃO — só existe quando há ação para oferecer.
            A faixa prometia "Próxima ação" e, em /fechamento com tudo fechado,
            mostrava a frase sem botão nenhum (Design UX, 27/11/2026). Sem
            ação, a faixa não aparece: o estado continua no selo e no cartão
            "Próximo passo" abaixo. Concluir a carga a partir do fechamento é
            lacuna de produto, não algo para inventar aqui. */}
        {acaoDaPagina && (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-border px-4 py-2 sm:px-6" data-testid="proxima-acao">
            {/* A faixa continua em uma linha só. Empilhar o aviso e a ação
                resolvia a leitura, mas somava 32px ao cabeçalho fixo — o
                suficiente para o primeiro item das listas abertas cair sob
                ele. O e2e mede a interseção entre os dois retângulos (zero) e
                que o texto não corta: é a régua do aceite, sem mudar a
                altura. */}
            <p className="min-w-0 flex-1 text-xs text-text" role="status">
              <span className="font-semibold">{t("Próxima ação")}:</span>{" "}
              {passo.titulo}. {passo.detalhe}
            </p>
            <div className="shrink-0 [&_a]:w-auto [&_a]:min-h-11 [&_button]:w-auto [&_button]:min-h-11">
              <BotaoDaAcao acao={acaoDaPagina} />
            </div>
          </div>
        )}

        {/* TRÊS PÁGINAS DE VERDADE: link do Next, não âncora nem aba. O
            cabeçalho é o mesmo; a página atual é marcada para leitor de tela
            e para quem olha (aria-current + borda). */}
        <nav aria-label={t("Páginas da expedição")} className="flex flex-wrap items-center gap-0.5 border-t border-border px-3 sm:px-5">
          {/* QUATRO RÓTULOS, UMA LINHA EM 390. O atalho do motorista sai da
              barra no celular (vai para as ações do cabeçalho) e o padding
              lateral aperta 4px por aba: 358px de conteúdo para 366px de
              caixa. Sem `overflow-x-auto`: nada é cortado nem escondido, e a
              barra não ganha uma segunda linha que aumentaria o cabeçalho
              fixo sobre as listas. */}
          {[
            { href: `/app/expedicao/${cargaId}/resumo`, chave: "resumo", rotulo: t("Resumo") },
            { href: `/app/expedicao/${cargaId}`, chave: "paradas", rotulo: t("Pedidos e paradas") },
            { href: `/app/expedicao/${cargaId}/rota`, chave: "rota", rotulo: t("Mapa e ordem") },
            { href: `/app/expedicao/${cargaId}/fechamento`, chave: "fechamento", rotulo: t("Fechamento") },
          ].map((pagina) => {
            const atual = secao === pagina.chave;
            return (
              <Link
                key={pagina.href}
                href={pagina.href}
                aria-current={atual ? "page" : undefined}
                className={cn(
                  "-mb-px inline-flex min-h-11 shrink-0 items-center border-b-2 px-2 text-xs font-medium whitespace-nowrap sm:px-2.5 sm:text-sm",
                  atual
                    ? "border-accent text-text"
                    : "border-transparent text-muted-foreground hover:border-accent/40 hover:text-text",
                )}
              >
                {pagina.rotulo}
              </Link>
            );
          })}
          <Link
            href={`/app/expedicao/${cargaId}/motorista`}
            aria-label={textos.modoMotorista}
            className="ml-auto hidden shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1.5 text-xs font-medium text-accent-ink transition-colors hover:bg-accent-soft sm:inline-flex"
          >
            <Truck size={14} aria-hidden />
            {/* No celular este atalho mora nas ações do cabeçalho: na barra
                ele não cabia ao lado dos quatro rótulos. Aqui, de `sm` para
                cima, ele volta com o rótulo inteiro. */}
            <span className="hidden sm:inline">{textos.modoMotorista}</span>
            <ArrowRight size={12} aria-hidden />
          </Link>
        </nav>
      </div>

      {secao === "paradas" && (
        <>
      {/* ETAPA 1 — pedidos disponíveis e paradas da carga. */}
      {/* `pb-24` no fim do workbench dá folga para a barra inferior do
          navegador no celular e para os selos do rodapé da sidebar no
          desktop: sem isso o último controle da lista podia ficar debaixo
          de um overlay (medido em 1440: "Escolher foto" em y=797 e os selos
          em y=799/836, na mesma faixa horizontal da área de conteúdo). */}
      <section id={modo === "montagem" ? "bloco-carga" : "bloco-proxima"} aria-labelledby="titulo-bloco-principal" className="scroll-mt-44 space-y-3">
        <div>
          <h2 id="titulo-bloco-principal" className="text-base font-medium text-text">
            {modo === "montagem" ? t("O que já está na carga") : t("Próxima parada")}
          </h2>
        </div>
        <>
          {/* O que a carga significa em trabalho e em dinheiro — uma faixa de
          instrumentos, não quatro cartões iguais. */}
          <div className={cn("grid grid-cols-2 overflow-hidden rounded-2xl border border-border bg-surface shadow-xs", modo === "montagem" ? "sm:grid-cols-2" : "2xl:grid-cols-4")}>
            <div className="border-r border-b border-border px-3.5 py-3 sm:border-b-0">
              <p className="min-h-7 text-[10px] leading-tight font-semibold tracking-[0.12em] text-muted-foreground uppercase">
                {textos.paradasConcluidas}
              </p>
              <div className="mt-0.5 flex min-w-0 items-baseline gap-2">
                <span className="shrink-0 text-lg font-semibold whitespace-nowrap text-text tabular-nums sm:text-2xl">
                  {concluidas.length}/{itens.length}
                </span>
                <span className="truncate text-[11px] text-muted-foreground">
                  {pendentes.length} {pendentes.length === 1 ? t("em aberto") : t("em aberto")}
                </span>
              </div>
              <span aria-hidden className="mt-2 flex h-1.5 overflow-hidden rounded-full bg-muted">
                <span className="h-full bg-success" style={{ width: `${pctConcluido}%` }} />
              </span>
            </div>

            <div className="border-b border-border px-3.5 py-3 sm:border-r sm:border-b-0">
              <p className="min-h-7 text-[10px] leading-tight font-semibold tracking-[0.12em] text-muted-foreground uppercase">
                {t("A separar")}
              </p>
              <div className="mt-0.5 flex min-w-0 items-baseline gap-2">
                <span
                  className={cn(
                    "shrink-0 text-lg font-semibold whitespace-nowrap tabular-nums sm:text-2xl",
                    naoSeparados.length > 0 ? "text-warning-fg" : "text-text",
                  )}
                >
                  {naoSeparados.length}
                </span>
                <span className="truncate text-[11px] text-muted-foreground">
                  {separados.length} de {itens.length} {t("conferidos")}
                </span>
              </div>
              <p className="mt-2 text-[11px] text-text-subtle">
                {naoSeparados.length > 0
                  ? t("a rota só sai com tudo conferido")
                  : t("tudo conferido")}
              </p>
              {carga.status === "montando" && naoSeparados.length > 0 ? (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="mt-2 min-h-11"
                  onClick={() => void separarTodos()}
                  disabled={separandoTodos}
                  data-testid="separar-todos"
                >
                  {separandoTodos ? t("Separando…") : t("Separar todos")}
                </Button>
              ) : null}
            </div>

            {modo === "operacao" && (
              <>
            <div className="border-r border-border px-3.5 py-3">
              <p className="min-h-7 text-[10px] leading-tight font-semibold tracking-[0.12em] text-muted-foreground uppercase">
                {textos.aCobrar}
              </p>
              <p className="mt-0.5 text-lg font-semibold whitespace-nowrap text-text tabular-nums sm:text-2xl">
                {comoMoeda(aCobrar, "BRL")}
              </p>
              <p className="mt-2 text-[11px] text-text-subtle">
                {totalPago > 0
                  ? `${t("já recebido")} ${comoMoeda(totalPago, "BRL")}`
                  : carga.status === "concluida"
                    ? t("cobrança pendente")
                    : t("nada recebido ainda")}
              </p>
            </div>

            <div className="px-3.5 py-3">
              <p className="min-h-7 text-[10px] leading-tight font-semibold tracking-[0.12em] text-muted-foreground uppercase">
                {textos.totalMercadorias}
              </p>
              <p className="mt-0.5 text-lg font-semibold whitespace-nowrap text-text tabular-nums sm:text-2xl">
                {comoMoeda(totalMercadorias, "BRL")}
              </p>
              <p className="mt-2 text-[11px] text-text-subtle">
                {itens.length}{" "}
                {itens.length === 1 ? t("pedido embarcado") : t("pedidos embarcados")}
              </p>
            </div>
              </>
            )}
          </div>
        </>

        {modo === "montagem" ? (
          /* BLOCO 2 — o painel fica DEPOIS do que já está na carga e começa
             recolhido: a primeira pergunta é "o que já tenho?", não o que falta
             buscar (auditoria 71, P0-3). */
          <details id="bloco-adicionar" className="scroll-mt-44 rounded-2xl border border-border bg-surface">
            <summary className="flex min-h-11 cursor-pointer items-center gap-2 px-3.5 py-2.5 text-sm font-medium text-text">
              <Plus className="h-4 w-4" aria-hidden />
              {t("Adicionar pedidos")}
            </summary>
            <div className="px-3.5 pb-3.5">
              {podeOperar && (
                <PainelDePedidosDisponiveis
                  cargaId={cargaId}
                  podeOperar={podeOperar}
                  aoAdicionar={() => void recarregar()}
                />
              )}
            </div>
          </details>
        ) : null}

        <div className="min-w-0 space-y-3">
          {/* O próximo passo em uma faixa, não em um cartão ao lado: é a
              primeira frase que a operação precisa ler, e não um painel. */}
          <div
            className={cn(
              "flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border px-3.5 py-2.5",
              passo.tom === "aviso" && "border-warning/40 bg-warning-bg",
              passo.tom === "sucesso" && "border-success/40 bg-success-bg",
              passo.tom === "info" && "border-info/40 bg-info-bg",
              passo.tom === "neutro" && "border-border bg-surface",
            )}
          >
            {passo.tom === "sucesso" ? (
              <CheckCircle size={16} className="shrink-0 text-success-fg" aria-hidden />
            ) : passo.tom === "aviso" ? (
              <Warning size={16} className="shrink-0 text-warning-fg" aria-hidden />
            ) : passo.tom === "info" ? (
              <MapPin size={16} className="shrink-0 text-info-fg" aria-hidden />
            ) : (
              <Receipt size={16} className="shrink-0 text-muted-foreground" aria-hidden />
            )}
            <div className="min-w-0 flex-1">
              <p className="text-[10px] font-semibold tracking-[0.14em] text-muted-foreground uppercase">
                <span className="text-text">{t("Próximo passo")}</span>
              </p>
              <p className="text-sm font-semibold text-text">{passo.titulo}</p>
              <p className="text-xs leading-relaxed text-text">{passo.detalhe}</p>
            </div>

          </div>

          {/* ── O trabalho: paradas, rota e caixa ───────────────────────────── */}
          <section id="paradas" className="scroll-mt-44 space-y-3" aria-labelledby="titulo-paradas">
            <div className="flex flex-wrap items-end justify-between gap-2">
              <div>
                <h2 id="titulo-paradas" className="text-base font-medium text-text">
                  {t("Paradas")}{" "}
                  <span className="text-sm font-normal text-muted-foreground tabular-nums">
                    ({itens.length})
                  </span>
                </h2>
                <p className="text-xs text-muted-foreground">
                  {t("Cheguei marca a presença; Entregue dá baixa na parada.")}
                </p>
              </div>
              {semEndereco.length > 0 && (
                <Badge variant="warning">
                  {semEndereco.length}{" "}
                  {semEndereco.length === 1 ? t("sem endereço") : t("sem endereço")}
                </Badge>
              )}
              <Badge variant={pendentes.length > 0 ? "info" : "success"}>
                {pendentes.length > 0
                  ? `${pendentes.length} ${pendentes.length === 1 ? t("em aberto") : t("em aberto")}`
                  : t("tudo com desfecho")}
              </Badge>
            </div>

            {itens.length === 0 ? (
              <Card className="p-8 text-center text-sm text-muted-foreground">
                {t("Nenhum pedido embarcado.")}
              </Card>
            ) : (
              <div className="space-y-4">
                {pendentes.length > 0 && (
                  <ul className="space-y-2">
                    {pendentes.map((i) => {
                      const ehProxima = proxima?.id === i.id;
                      const estaAberta = aberta === i.id;
                      const separado = i.separado_em != null;
                      const mapa = linkDoMapa(i.pedido.endereco_entrega);
                      return (
                        <li
                          key={i.id}
                          id={`parada-${i.id}`}
                          tabIndex={-1}
                          className={cn(
                            "scroll-mt-44 overflow-hidden rounded-xl border border-border bg-surface transition-colors",
                            ehProxima && "border-accent/40",
                            estaAberta && "ring-1 ring-accent/20",
                          )}
                        >
                          <button
                            type="button"
                            onClick={() => setAbertaId(estaAberta ? "" : i.id)}
                            aria-expanded={estaAberta}
                            className="flex w-full items-start gap-3 p-3 text-left"
                          >
                            <span
                              className={cn(
                                "mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-semibold tabular-nums",
                                ehProxima
                                  ? "bg-accent text-accent-foreground"
                                  : "bg-muted text-muted-foreground",
                              )}
                              aria-label={`${t("Parada")} ${i.sequencia}`}
                            >
                              {i.sequencia}
                            </span>
                            <span className="min-w-0 flex-1">
                              <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                                <span className="min-w-0 truncate text-sm font-medium text-text">
                                  {i.pedido.cliente_nome}
                                </span>
                                <Badge variant={VARIANTE_NA_CARGA[i.status as StatusNaCarga]}>
                                  {ROTULO_NA_CARGA[i.status as StatusNaCarga] ?? i.status}
                                </Badge>
                                {ehProxima && <Badge variant="info">{t("Próxima")}</Badge>}
                                {!separado && carga.status === "montando" && (
                                  <Badge variant="warning">{t("A separar")}</Badge>
                                )}
                                {/* 0297: o pedido mudou no Mercos depois de
                                    embarcar. Fica no topo da parada, que é
                                    onde quem está no pátio olha. */}
                                {i.reconferir_em && (
                                  <Badge variant="warning">{t("Mudou no Mercos")}</Badge>
                                )}
                              </span>
                              <span className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                                <span className="font-medium tabular-nums">
                                  <NumeroDoPedido numero={i.pedido.numero} numeroMercos={i.pedido.numero_mercos} />
                                </span>
                                <span className="font-medium text-text tabular-nums">
                                  {comoMoeda(i.pedido.total_cents, "BRL")}
                                </span>
                                {/* O endereço aparece UMA vez. Antes, a parada
                                    sem endereço dizia "Endereço não informado"
                                    aqui e de novo no bloco com o pino — duas
                                    frases iguais a 20 px de distância. A linha
                                    de baixo é a que tem o alerta e a ação. */}
                                {i.pedido.endereco_entrega && (
                                  <span
                                    className="min-w-0 truncate"
                                    title={i.pedido.endereco_entrega}
                                  >
                                    {i.pedido.endereco_entrega}
                                  </span>
                                )}
                              </span>
                            </span>
                            <CaretDown
                              size={16}
                              aria-hidden
                              className={cn(
                                "mt-1 shrink-0 text-text-subtle transition-transform",
                                estaAberta && "rotate-180",
                              )}
                            />
                          </button>

                          {estaAberta && (
                            <div className="space-y-3 border-t border-border px-3 pt-2.5 pb-3">
                              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
                                {mapa ? (
                                  <a
                                    href={mapa}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="inline-flex items-center gap-1 font-medium text-accent-ink underline underline-offset-4"
                                  >
                                    <MapPin size={13} aria-hidden />
                                    {t("Abrir no mapa")}
                                  </a>
                                ) : (
                                  <Link
                                    href={`/app/pedidos/${i.order_id}`}
                                    className="inline-flex items-center gap-1 font-medium text-accent-ink underline underline-offset-4"
                                  >
                                    <MapPin size={13} aria-hidden />
                                    {textos.semEndereco} · {t("Corrigir endereço")}
                                  </Link>
                                )}
                                {i.pago_cents > 0 && (
                                  <span className="text-muted-foreground">
                                    {t("Pago")}: {comoMoeda(i.pago_cents, "BRL")}
                                  </span>
                                )}
                                {i.pedido.endereco_entrega && (
                                  <span className="min-w-0 truncate text-muted-foreground">
                                    {i.pedido.endereco_entrega}
                                  </span>
                                )}
                              </div>

                              {/* 0297: o dado do pedido mudou depois de ele
                                  entrar na carga. Diz o que aconteceu e que
                                  nada saiu do romaneio sozinho — a decisão de
                                  remanejar é de quem opera. */}
                              {i.reconferir_em && (
                                <div className="flex flex-wrap items-center gap-2 rounded-lg border border-warning bg-warning-bg px-2 py-1.5 text-xs text-warning-fg">
                                  <span>
                                    {i.reconferir_motivo ??
                                      t(
                                        "Este pedido mudou no Mercos depois de entrar na carga.",
                                      )}{" "}
                                    <span className="text-muted-foreground">
                                      {t("Confira a mercadoria e o destino antes da entrega.")}
                                    </span>
                                  </span>
                                  {podeOperar && (
                                    <Button
                                      size="sm"
                                      variant="outline"
                                      className="ml-auto"
                                      onClick={() => void reconferir(i.order_id)}
                                    >
                                      {t("Reconferido")}
                                    </Button>
                                  )}
                                </div>
                              )}

                              {podeOperar &&
                                carga.status === "montando" &&
                                i.status === "na_carga" && (
                                  <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-border bg-stage-2 px-2 py-1 text-xs text-muted-foreground">
                                    <input
                                      type="checkbox"
                                      className="h-4 w-4 accent-accent"
                                      checked={separado}
                                      onChange={(e) => void separar(i.order_id, e.target.checked)}
                                      aria-label={`${t("Separado")}: ${rotuloNumeroDoPedido(i.pedido.numero, i.pedido.numero_mercos)}`}
                                    />
                                    {t("Separado")}
                                  </label>
                                )}

                              {podeOperar && (
                                <div className="flex flex-wrap items-center gap-2 border-t border-border pt-2.5">
                                  <Button
                                    size="sm"
                                    variant="outline"
                                    onClick={() => void desfecho(i.order_id, "em_atendimento")}
                                  >
                                    {textos.cheguei}
                                  </Button>
                                  <Button
                                    size="sm"
                                    onClick={() => void desfecho(i.order_id, "entregue")}
                                  >
                                    {textos.entregue}
                                  </Button>
                                  {motivoPara === i.order_id ? (
                                    <>
                                      <select
                                        className="h-8 rounded-lg border border-input bg-surface px-2 text-sm"
                                        value={motivo}
                                        onChange={(e) =>
                                          setMotivo(e.target.value as MotivoDevolucao)
                                        }
                                        aria-label={textos.motivo}
                                      >
                                        {MOTIVOS_DEVOLUCAO.map((m) => (
                                          <option key={m} value={m}>
                                            {ROTULO_MOTIVO_DEVOLUCAO[m]}
                                          </option>
                                        ))}
                                      </select>
                                      <Button
                                        size="sm"
                                        variant="destructive"
                                        onClick={() => void desfecho(i.order_id, "devolvido")}
                                      >
                                        {textos.confirmar}
                                      </Button>
                                      <Button
                                        size="sm"
                                        variant="ghost"
                                        onClick={() => setMotivoPara(null)}
                                      >
                                        {textos.cancelar}
                                      </Button>
                                    </>
                                  ) : (
                                    <Button
                                      size="sm"
                                      variant="outline"
                                      onClick={() => setMotivoPara(i.order_id)}
                                    >
                                      {textos.devolvido}
                                    </Button>
                                  )}
                                  <Button
                                    size="sm"
                                    variant="ghost"
                                    className="ml-auto text-muted-foreground"
                                    onClick={() => void tirarDaCarga(i.order_id)}
                                  >
                                    <X size={14} aria-hidden />
                                    {textos.tirarDaCarga}
                                  </Button>
                                </div>
                              )}
                            </div>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                )}

                {concluidas.length > 0 && (
                  <section aria-labelledby="titulo-concluidas">
                    <button
                      type="button"
                      onClick={() => setConcluidasAbertas((v) => !v)}
                      aria-expanded={mostrarConcluidas}
                      className="flex w-full items-center gap-2 py-1 text-left text-xs font-medium text-muted-foreground hover:text-text"
                    >
                      <CaretDown
                        size={14}
                        aria-hidden
                        className={cn("transition-transform", !mostrarConcluidas && "-rotate-90")}
                      />
                      {t("Concluídas")} <span className="tabular-nums">({concluidas.length})</span>
                      <span className="font-normal text-text-subtle">
                        {t("comprovante e valor pago ficam no histórico da parada")}
                      </span>
                    </button>

                    {mostrarConcluidas && (
                      <ul className="mt-1 space-y-2">
                        {concluidas.map((i) => (
                          <li
                            key={i.id}
                            id={`parada-${i.id}`}
                            tabIndex={-1}
                            className="scroll-mt-44 overflow-hidden rounded-xl border border-border bg-surface"
                          >
                            <div className="flex items-start gap-3 p-3">
                              <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-muted text-xs font-semibold text-muted-foreground tabular-nums">
                                {i.sequencia}
                              </span>
                              <div className="min-w-0 flex-1">
                                <div className="flex flex-wrap items-center gap-2">
                                  <p className="min-w-0 truncate text-sm font-medium text-text">
                                    {i.pedido.cliente_nome}
                                  </p>
                                  <Badge variant={VARIANTE_NA_CARGA[i.status as StatusNaCarga]}>
                                    {ROTULO_NA_CARGA[i.status as StatusNaCarga] ?? i.status}
                                  </Badge>
                                </div>
                                <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                                  <span className="font-medium tabular-nums">
                                    <NumeroDoPedido numero={i.pedido.numero} numeroMercos={i.pedido.numero_mercos} />
                                  </span>
                                  <span className="font-medium text-text tabular-nums">
                                    {comoMoeda(i.pedido.total_cents, "BRL")}
                                  </span>
                                  {i.pago_cents > 0 && (
                                    <span>
                                      {t("Pago")}: {comoMoeda(i.pago_cents, "BRL")}
                                    </span>
                                  )}
                                  <span className="min-w-0 truncate">
                                    {i.pedido.endereco_entrega ?? textos.semEndereco}
                                  </span>
                                </div>
                              </div>
                            </div>

                            {i.status === "entregue" && (
                              <div className="flex flex-wrap items-center gap-2 border-t border-border px-3 py-2">
                                {i.tem_comprovante ? (
                                  <Link
                                    href={`/api/v1/shipments/${carga.id}/orders/${i.order_id}/proof`}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="inline-flex items-center gap-1.5 text-xs font-medium text-accent-ink underline underline-offset-4"
                                  >
                                    <FileText className="h-3.5 w-3.5" aria-hidden />
                                    {textos.verComprovante}
                                  </Link>
                                ) : podeOperar ? (
                                  <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-border bg-surface px-2.5 py-1.5 text-xs font-medium text-text hover:bg-muted">
                                    <UploadSimple className="h-3.5 w-3.5" aria-hidden />
                                    {t("Anexar comprovante (opcional)")}
                                    <input
                                      type="file"
                                      accept="image/jpeg,image/png,image/webp"
                                      className="sr-only"
                                      aria-label={t("Anexar comprovante (opcional)")}
                                      onChange={(e) =>
                                        void anexarFoto(i.order_id, e.target.files?.[0])
                                      }
                                    />
                                  </label>
                                ) : null}
                              </div>
                            )}
                          </li>
                        ))}
                      </ul>
                    )}
                  </section>
                )}
              </div>
            )}
          </section>
        </div>
      </section>
        </>
      )}

      {/* OPERAÇÃO — mapa e ordem no mesmo bloco; montagem —Publicar fica no Roteirizador. */}
      {secao === "rota" && (
      <div id="bloco-mapa" className="scroll-mt-44">
        <Roteirizador
          cargaId={cargaId}
          podeOperar={podeOperar}
          geocodificarAoAbrir={geocodificarAoAbrir}
          aoMudar={() => void recarregar()}
          aoTrocarVeiculo={abrirVeiculo}
        />
        {/* FOLGA DO DOCK — o `pb-24` do `main` vale 96px; o dock mede 57px e
            cresce com `env(safe-area-inset-bottom)` (até ~91px no iPhone com
            home indicator), sobrando menos de 8px entre o último bloco e o
            dock. Este respiro é da seção, que é quem tem conteúdo longo: com
            ele o rodapé do planejamento nunca fica atrás do dock em 390. */}
        <div aria-hidden data-testid="folga-dock-rota" className="h-6 md:hidden" />
      </div>
      )}

      {/* FECHAMENTO — só na operação. */}
      {secao === "fechamento" && (
      <div id="bloco-fechamento" className="scroll-mt-44 pb-24">
        <FechamentoCarga cargaId={cargaId} podeFechar={podeFechar} />
      </div>
      )}

      {/* VEÍCULO E MOTORISTA — o cabeçalho mostra "Placa · tipo · nome" e até
          aqui não havia onde corrigir: a carga nascia com o que foi digitado na
          montagem, e trocar o motorista exigia recriar a carga. */}
      <Dialog open={veiculoAberto} onOpenChange={setVeiculoAberto}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{t("Veículo e motorista")}</DialogTitle>
            <DialogDescription>
              {t("Vale para o cabeçalho, o romaneio e o modo motorista.")}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1.5">
              <Label htmlFor="carga-placa">{t("Placa")}</Label>
              <Input
                id="carga-placa"
                maxLength={10}
                value={placa}
                onChange={(e) => setPlaca(mascaraPlaca(e.target.value))}
                placeholder="ABC1D23"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="carga-veiculo">{t("Veículo")}</Label>
              <Input
                id="carga-veiculo"
                maxLength={60}
                value={veiculoTipo}
                onChange={(e) => setVeiculoTipo(e.target.value)}
                placeholder={t("Ex.: Fiorino branca")}
              />
            </div>
            {veiculosRecentes.length > 0 && (
              <div className="space-y-1.5">
                <Label htmlFor="carga-recente">{t("Usar combinação recente")}</Label>
                <select
                  id="carga-recente"
                  className="min-h-11 w-full rounded-lg border border-border bg-surface px-3 text-sm"
                  defaultValue=""
                  onChange={(e) => {
                    const escolhida = veiculosRecentes[Number(e.target.value)];
                    if (!escolhida) return;
                    setPlaca(mascaraPlaca(escolhida.placa));
                    setMotoristaNome(escolhida.motorista);
                  }}
                >
                  <option value="">{t("Escolher…")}</option>
                  {veiculosRecentes.map((v, i) => (
                    <option key={`${v.placa}-${v.motorista}`} value={i}>
                      {[v.placa, v.motorista].filter(Boolean).join(" · ")}
                    </option>
                  ))}
                </select>
              </div>
            )}
            <div className="space-y-1.5">
              <Label htmlFor="carga-motorista">{t("Motorista")}</Label>
              <Input
                id="carga-motorista"
                maxLength={120}
                value={motoristaNome}
                onChange={(e) => setMotoristaNome(e.target.value)}
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setVeiculoAberto(false)}>
              {t("Cancelar")}
            </Button>
            {placa.trim() !== "" && !placaEhValida(placa) && (
              <p role="alert" className="text-xs text-error-fg">
                {t("Placa inválida. Use ABC1D23 (Mercos) ou ABC1234 (antiga).")}
              </p>
            )}
            <Button
              onClick={() => void salvarVeiculo()}
              disabled={salvandoVeiculo || (placa.trim() !== "" && !placaEhValida(placa))}
            >
              {salvandoVeiculo ? t("Salvando…") : t("Salvar")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
